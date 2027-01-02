/**
 * Label sync and write-back for forge issues. Every 10 minutes the poller lists each enabled
 * project's issues with its sync label and imports the open, unlinked ones; linked tickets get the
 * issue's state and labels, and say so when its text is another one. What is left of a round looks at
 * the issues of tasks the label does not cover. Progress on linked tickets (a PR, a merge, Done) is written back as
 * issue comments, each at most once.
 */
import {
  type ForgeIssue,
  type ForgePullRequest,
  IssueSyncSettings,
  type IssueSyncStatus,
  type Run,
  type Ticket,
  type TicketStatus,
} from '@emberline/protocol';
import { and, desc, eq, inArray, isNotNull, ne } from 'drizzle-orm';
import type { Db } from '../db/index.js';
import { archivedProjects } from '../project-archive.js';
import { readIssueSync } from '../db/project-settings.js';
import { projects, projectSettings, runEvents, runs, tickets } from '../db/schema.js';
import { conflict, HttpError, notFound } from '../errors.js';
import { mainWorkspaceBranch } from '../factory/merge.js';
import { KeyedMutex } from '../keyed-mutex.js';
import type { RunService } from '../runs/service.js';
import type { TicketService } from '../tickets/service.js';
import { withComments } from './issue-comments.js';
import { type LinkedRow, linkedRow, targetFor } from './issue-target.js';
import { type ForgeTarget, RateLimitError } from './issues.js';
import type { ForgeService } from './service.js';

export const ISSUE_SYNC_INTERVAL_MS = 10 * 60_000;
/** Run notes of work merged into the main workspace: by the pipeline, or by a person (sync-worktree). */
const MERGE_NOTES = ['merged_to_main', 'merged_by_person'];
/** Pages read per project and tick, sorted by last update; the next tick goes on after them. */
export const SYNC_PAGES = 4;
export const SYNC_PAGE_SIZE = 100;
/** Forge requests one tick may make across all projects. */
export const SYNC_TICK_REQUEST_CAP = 20;
/** How often the issue of a task is looked at that no label sync covers. */
export const LINK_CHECK_MS = 60 * 60_000;
/** How long stop() waits for a running tick and write-backs. */
export const STOP_TIMEOUT_MS = 5_000;

/**
 * One write-back per ticket at a time, process-wide: the check for an earlier record and the
 * comment it guards never interleave, also not between two service instances.
 */
const writeBackLock = new KeyedMutex();

interface ProjectSyncState {
  lastSyncAt: number | null;
  lastError: string | null;
  /** The ETag of the first list page, valid only for the same repo and label (`key`). */
  etag: { key: string; value: string } | null;
  /** The page to go on with, when the last pass did not reach the end of the list. */
  resume: { key: string; page: number } | null;
}

export interface IssueSyncOptions {
  now?: () => number;
  log?: (message: string, err?: unknown) => void;
  /** See {@link STOP_TIMEOUT_MS}. */
  stopTimeoutMs?: number;
}

const messageOf = (err: unknown): string => (err instanceof Error ? err.message : String(err)).slice(0, 500);

/** A short commit sha from a merge note, when it looks like one. */
function shaOf(payload: unknown): string | null {
  const sha = (payload as { commitSha?: unknown } | null)?.commitSha;
  return typeof sha === 'string' && /^[0-9a-f]{4,64}$/i.test(sha) ? sha : null;
}

/** A branch name for a comment: one line, no backticks (it sits inside a code span). */
function branchOf(payload: unknown): string | null {
  const branch = (payload as { branch?: unknown } | null)?.branch;
  if (typeof branch !== 'string') return null;
  const clean = branch.replace(/[`\s\p{Cc}]+/gu, '').slice(0, 200);
  return clean || null;
}

export class IssueSyncService {
  private readonly now: () => number;
  private readonly log: (message: string, err?: unknown) => void;
  private readonly stopTimeoutMs: number;
  private timer: ReturnType<typeof setInterval> | undefined;
  /** The running tick, if any. */
  private ticking: Promise<void> | null = null;
  /** Each project's running sync pass (a tick's or a "Sync now"); a second caller joins it. */
  private readonly inflight = new Map<string, Promise<boolean>>();
  /** All forge sync waits until then (epoch ms); in memory, logged once per pause. */
  private pausedUntil: number | null = null;
  /** The project the next tick starts with, after a tick stopped early (cap or pause). */
  private cursor: string | null = null;
  private readonly states = new Map<string, ProjectSyncState>();
  private readonly pending = new Set<Promise<void>>();
  /** When the issue of a task was last asked for, whatever came of it. */
  private readonly asked = new Map<string, number>();

  constructor(
    private readonly db: Db,
    private readonly tickets: TicketService,
    private readonly runs: RunService,
    private readonly forge: ForgeService,
    options: IssueSyncOptions = {},
  ) {
    this.now = options.now ?? Date.now;
    this.log = options.log ?? (() => undefined);
    this.stopTimeoutMs = options.stopTimeoutMs ?? STOP_TIMEOUT_MS;
  }

  start(intervalMs = ISSUE_SYNC_INTERVAL_MS): void {
    if (this.timer) return;
    this.runs.on('note', this.onNote);
    this.forge.on('pullRequest', this.onPullRequest);
    this.tickets.on('moved', this.onMoved);
    this.timer = setInterval(() => {
      void this.tick();
    }, intervalMs);
    this.timer.unref();
  }

  /** Stops the poller and the listeners, then waits (bounded) for a running tick and write-backs. */
  async stop(): Promise<void> {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = undefined;
      this.runs.off('note', this.onNote);
      this.forge.off('pullRequest', this.onPullRequest);
      this.tickets.off('moved', this.onMoved);
    }
    const running = [...(this.ticking ? [this.ticking] : []), ...this.inflight.values(), ...this.pending];
    if (running.length === 0) return;
    let timeout: ReturnType<typeof setTimeout> | undefined;
    await Promise.race([
      Promise.allSettled(running),
      new Promise<void>((resolve) => {
        timeout = setTimeout(resolve, this.stopTimeoutMs);
        timeout.unref();
      }),
    ]);
    clearTimeout(timeout);
  }

  /** Resolves when every write-back started so far has finished. */
  async settled(): Promise<void> {
    while (this.pending.size > 0) await Promise.all([...this.pending]);
  }

  status(projectId: string): IssueSyncStatus {
    const state = this.states.get(projectId);
    const paused = this.pausedUntil !== null && this.now() < this.pausedUntil ? this.pausedUntil : null;
    return {
      lastSyncAt: state?.lastSyncAt != null ? new Date(state.lastSyncAt).toISOString() : null,
      lastError: state?.lastError ?? null,
      pausedUntil: paused !== null ? new Date(paused).toISOString() : null,
    };
  }

  // --- Label sync ---------------------------------------------------------------------------

  /** One poll over the enabled projects. Never throws; a call during a running tick joins it. */
  tick(): Promise<void> {
    if (this.ticking) return this.ticking;
    const run = (async () => {
      try {
        await this.runTick();
      } catch (err) {
        this.log('issue sync failed', err);
      } finally {
        this.ticking = null;
      }
    })();
    this.ticking = run;
    return run;
  }

  /**
   * "Sync now": one pass for this project (at most {@link SYNC_PAGES} requests, within the tick
   * cap). Joins a pass already running for it. 409 when sync is off or the forge sync is paused
   * (the body names `pausedUntil`).
   */
  async syncNow(projectId: string): Promise<IssueSyncStatus> {
    if (!this.db.select({ id: projects.id }).from(projects).where(eq(projects.id, projectId)).get()) {
      throw notFound('no such project');
    }
    const settings = readIssueSync(this.db, projectId);
    if (!settings.enabled || !settings.label) throw conflict('issue sync is not enabled for this project');
    if (this.isPaused()) {
      const pausedUntil = new Date(this.pausedUntil!).toISOString();
      throw new HttpError(409, 'sync_paused', `forge sync is paused until ${pausedUntil}`, { pausedUntil });
    }
    await this.syncProject(projectId, settings, { left: SYNC_TICK_REQUEST_CAP });
    return this.status(projectId);
  }

  private async runTick(): Promise<void> {
    if (this.isPaused()) return;
    const enabled = this.enabledProjects();
    const from =
      this.cursor === null
        ? 0
        : Math.max(
            0,
            enabled.findIndex((p) => p.projectId >= this.cursor!),
          );
    const order = [...enabled.slice(from), ...enabled.slice(0, from)];
    this.cursor = null;
    const budget = { left: SYNC_TICK_REQUEST_CAP };
    for (const [i, project] of order.entries()) {
      if (budget.left <= 0) {
        this.cursor = project.projectId;
        return;
      }
      const paused = await this.syncProject(project.projectId, project.settings, budget);
      if (paused) {
        this.cursor = order[i + 1]?.projectId ?? null;
        return;
      }
    }
    await this.checkLinks(budget);
  }

  /** Looks at the issues of open tasks that were not read for a while, the longest first. */
  private async checkLinks(budget: { left: number }): Promise<void> {
    const archived = archivedProjects(this.db);
    const last = (row: LinkedRow) =>
      Math.max(row.externalSyncedAt?.getTime() ?? 0, this.asked.get(row.id) ?? 0);
    const due = this.db
      .select({ id: tickets.id })
      .from(tickets)
      .where(and(isNotNull(tickets.externalId), ne(tickets.status, 'done')))
      .all()
      .flatMap(({ id }) => linkedRow(this.db, id) ?? [])
      .filter((row) => !archived.has(row.projectId) && last(row) <= this.now() - LINK_CHECK_MS)
      .sort((a, b) => last(a) - last(b));
    const unreachable = new Set<string>();
    for (const row of due) {
      if (budget.left <= 0 || this.isPaused()) return;
      if (unreachable.has(row.projectId)) continue;
      this.asked.set(row.id, this.now());
      try {
        const target = await targetFor(this.forge, row);
        budget.left--;
        const issue = await this.forge.issues.get(target, row.externalNumber);
        if (issue.externalId === row.externalId)
          this.tickets.syncIssueLinks(row.projectId, row.externalSource, [issue], new Date(this.now()));
      } catch (err) {
        this.noteRateLimit(err);
        // One that was deleted there says nothing about the others.
        if (!(err instanceof HttpError && err.statusCode === 404)) unreachable.add(row.projectId);
      }
    }
  }

  private isPaused(): boolean {
    if (this.pausedUntil === null) return false;
    if (this.now() < this.pausedUntil) return true;
    this.pausedUntil = null;
    this.log('forge sync resumed');
    return false;
  }

  /** Stops all forge sync until `until`; only the start of a pause is logged. */
  private pause(until: number, reason: string): void {
    const active = this.pausedUntil !== null && this.now() < this.pausedUntil;
    if (active && this.pausedUntil! >= until) return;
    this.pausedUntil = until;
    if (!active) this.log(`forge sync paused until ${new Date(until).toISOString()}: ${reason}`);
  }

  private noteRateLimit(err: unknown): void {
    if (err instanceof RateLimitError) this.pause(err.resetAt, err.message);
  }

  private enabledProjects(): { projectId: string; settings: IssueSyncSettings }[] {
    const out: { projectId: string; settings: IssueSyncSettings }[] = [];
    const archived = archivedProjects(this.db);
    for (const row of this.db.select().from(projectSettings).all()) {
      if (archived.has(row.projectId)) continue;
      const parsed = IssueSyncSettings.safeParse(
        (row.settings as { issueSync?: unknown } | null)?.issueSync ?? {},
      );
      if (parsed.success && parsed.data.enabled && parsed.data.label)
        out.push({ projectId: row.projectId, settings: parsed.data });
    }
    return out.sort((a, b) => (a.projectId < b.projectId ? -1 : a.projectId > b.projectId ? 1 : 0));
  }

  private stateOf(projectId: string): ProjectSyncState {
    let state = this.states.get(projectId);
    if (!state) {
      state = { lastSyncAt: null, lastError: null, etag: null, resume: null };
      this.states.set(projectId, state);
    }
    return state;
  }

  /** Syncs one project within the budget, or joins its running pass; true when the forge asked to pause. */
  private syncProject(
    projectId: string,
    settings: IssueSyncSettings,
    budget: { left: number },
  ): Promise<boolean> {
    const running = this.inflight.get(projectId);
    if (running) return running;
    const pass = this.syncProjectPass(projectId, settings, budget).finally(() =>
      this.inflight.delete(projectId),
    );
    this.inflight.set(projectId, pass);
    return pass;
  }

  private async syncProjectPass(
    projectId: string,
    settings: IssueSyncSettings,
    budget: { left: number },
  ): Promise<boolean> {
    const state = this.stateOf(projectId);
    try {
      const target = await this.forge.projectRemote(projectId);
      const source = target.remote.provider;
      this.checkPinned(settings, target);
      const key = `${source}|${target.remote.apiBaseUrl}|${target.remote.repoPath}|${settings.label}`;
      const known = state.etag?.key === key ? state.etag.value : null;
      const items: ForgeIssue[] = [];
      let etag: string | null = null;
      let complete = false;
      let low: { remaining: number | null; resetAt: number | null } | null = null;
      // What changed is on the first page, so each pass reads that one, then where the last one ended.
      let resume = state.resume?.key === key ? state.resume.page : 2;
      let page = 1;
      for (let read = 0; read < SYNC_PAGES && budget.left > 0; read++) {
        budget.left--;
        // All states: a linked issue that was closed must show up too. Only open ones are imported.
        const res = await this.forge.issues.list(target, {
          state: 'all',
          labels: settings.label,
          page,
          perPage: SYNC_PAGE_SIZE,
          etag: page === 1 ? known : null,
        });
        if (res.rateLimit.low) low = res.rateLimit;
        if (page === 1 && res.notModified) {
          etag = known;
          complete = true;
          break;
        }
        if (page === 1) etag = res.etag;
        items.push(...res.items);
        if (res.nextPage === null) {
          complete = true;
          break;
        }
        page = page === 1 ? resume : page + 1;
        resume = page;
        if (low) break;
      }
      await this.apply(projectId, target, settings, items);
      state.lastSyncAt = this.now();
      state.lastError = null;
      state.resume = complete ? null : { key, page: resume };
      // A page 1 that was read without what follows it must be read again next time.
      state.etag = complete && etag ? { key, value: etag } : null;
      if (low) {
        this.pause(
          low.resetAt ?? this.now() + ISSUE_SYNC_INTERVAL_MS,
          `${low.remaining ?? 'few'} forge requests left`,
        );
        return true;
      }
      return false;
    } catch (err) {
      state.lastError = messageOf(err);
      if (err instanceof RateLimitError) {
        this.noteRateLimit(err);
        return true;
      }
      return false;
    }
  }

  /**
   * Label sync works on the repository a person enabled it for: an origin that names another one
   * (an agent can rewrite it) is refused, and so is a project without a pin. A sync never pins.
   */
  private checkPinned(settings: IssueSyncSettings, target: ForgeTarget): void {
    const { provider, repoPath } = target.remote;
    const pinned = settings.repo;
    if (!pinned)
      throw conflict('issue sync has no repository pinned; turn issue sync off and on again to pin origin');
    if (pinned.provider !== provider || pinned.repoPath.toLowerCase() !== repoPath.toLowerCase()) {
      throw conflict(
        `origin now names ${provider} ${repoPath}, but issue sync was enabled for ${pinned.provider} ${pinned.repoPath}; turn issue sync off and on again to sync the new repository`,
      );
    }
  }

  /**
   * Imports the open, unlinked issues: into the configured status only when a trusted author opened
   * them (anyone can open an issue with an auto-applied label), into Backlog and marked for triage
   * otherwise, so no automatic dispatch starts them before a person has looked. Linked
   * tickets get the issue's state and labels and are never moved.
   */
  private async apply(
    projectId: string,
    target: ForgeTarget,
    settings: IssueSyncSettings,
    items: ForgeIssue[],
  ): Promise<void> {
    if (items.length === 0) return;
    const source = target.remote.provider;
    const linked = this.tickets.linkedTickets(
      projectId,
      source,
      items.map((i) => i.externalId),
    );
    const trusted = new Set(settings.trustedAuthors.map((a) => a.toLowerCase()));
    const mayAsk = (author: string | null) => author !== null && trusted.has(author.toLowerCase());
    const isTrusted = (issue: ForgeIssue) => mayAsk(issue.author);
    // A person deleted the ticket of a tombstoned issue: only a manual import brings it back.
    const dismissed = this.tickets.tombstonedIssues(
      projectId,
      source,
      items.map((i) => i.externalId),
    );
    const fresh = items.filter(
      (i) => i.state === 'open' && !linked.has(i.externalId) && !dismissed.has(i.externalId),
    );
    // One at a time: when the forge asks to wait, those before it are in.
    for (const issue of fresh) {
      const sure = isTrusted(issue);
      // A task that may start unread takes only what trusted people wrote below its issue.
      const full = await withComments(this.forge.issues, target, issue, sure ? mayAsk : undefined);
      // The others also need a person's triage before any automatic dispatch (Backlog auto-pickup).
      this.tickets.importIssues(projectId, source, [full], sure ? settings.status : 'backlog', {
        triage: !sure,
      });
    }
    const known = items.filter((i) => linked.has(i.externalId));
    if (known.length > 0) this.tickets.syncIssueLinks(projectId, source, known, new Date(this.now()));
  }

  // --- Write-back ---------------------------------------------------------------------------

  private readonly onNote = (run: Run, type: string, payload: unknown): void => {
    if (MERGE_NOTES.includes(type)) this.track(() => this.commentMerge(run, payload));
  };

  private readonly onPullRequest = (runId: string, pr: ForgePullRequest): void => {
    this.track(() => this.commentPullRequest(runId, pr));
  };

  /** closeOnDone acts on the move into Done only, never on a later change of a Done ticket. */
  private readonly onMoved = (ticket: Ticket, from: TicketStatus): void => {
    if (ticket.status === 'done' && from !== 'done' && ticket.external)
      this.track(() => this.closeDone(ticket.id));
  };

  /** Runs a write-back in the background; it never throws into the caller (the pipeline). */
  private track(fn: () => Promise<void>): void {
    const task = (async () => {
      try {
        await fn();
      } catch (err) {
        this.log('issue write-back failed', err);
      }
    })();
    this.pending.add(task);
    void task.finally(() => this.pending.delete(task));
  }

  /** Whether a run of the ticket has a note of one of `types` with this ref (and kind, if given). */
  private recorded(ticketId: string, types: string[], ref: string, kind?: string): boolean {
    const rows = this.db
      .select({ payload: runEvents.payload })
      .from(runEvents)
      .innerJoin(runs, eq(runEvents.runId, runs.id))
      .where(and(eq(runs.ticketId, ticketId), inArray(runEvents.type, types)))
      .all();
    return rows.some((r) => {
      const p = r.payload as { kind?: unknown; ref?: unknown } | null;
      return p?.ref === ref && (kind === undefined || p.kind === kind);
    });
  }

  private commentedOnRun(runId: string, kind: string): boolean {
    return this.db
      .select({ payload: runEvents.payload })
      .from(runEvents)
      .where(and(eq(runEvents.runId, runId), eq(runEvents.type, 'issue_commented')))
      .all()
      .some((r) => (r.payload as { kind?: unknown } | null)?.kind === kind);
  }

  /** Posts one comment for (ticket, kind, ref), and a merge comment once per run, unless recorded earlier. */
  private async postOnce(
    runId: string,
    row: LinkedRow,
    kind: 'pr' | 'merge',
    ref: string,
    text: string,
  ): Promise<void> {
    await writeBackLock.run(row.id, async () => {
      if (this.recorded(row.id, ['issue_commented'], ref, kind)) return;
      // One merge comment per run: a re-merge (the "already merged" path names main's HEAD) is no news.
      if (kind === 'merge' && this.commentedOnRun(runId, kind)) return;
      const info = { kind, ticketKey: row.key, ref };
      try {
        await this.forge.issues.comment(await targetFor(this.forge, row), row.externalNumber, text);
      } catch (err) {
        this.noteRateLimit(err);
        this.runs.note(runId, 'issue_comment_failed', { ...info, message: messageOf(err) });
        return;
      }
      this.runs.note(runId, 'issue_commented', info);
    });
  }

  private async commentPullRequest(runId: string, pr: ForgePullRequest): Promise<void> {
    const run = this.db.select({ ticketId: runs.ticketId }).from(runs).where(eq(runs.id, runId)).get();
    const row = linkedRow(this.db, run?.ticketId);
    if (!row || !readIssueSync(this.db, row.projectId).commentOnProgress) return;
    await this.postOnce(runId, row, 'pr', pr.url, `Emberline opened ${pr.url} for ${row.key}.`);
  }

  private async commentMerge(run: Run, payload: unknown): Promise<void> {
    const row = linkedRow(this.db, run.ticketId);
    if (!row || !readIssueSync(this.db, row.projectId).commentOnProgress) return;
    const sha = shaOf(payload);
    // The pipeline notes the merge commit; the branch is what the main workspace has checked out.
    const branch = branchOf(payload) ?? (await this.mainBranch(row.projectId));
    const text = `Emberline merged ${row.key} into \`${branch}\` locally${sha ? ` (${sha})` : ''}. It reaches the remote when the branch is pushed.`;
    await this.postOnce(run.id, row, 'merge', sha ?? `run:${run.id}`, text);
  }

  /** What the main workspace has checked out (runs merge into it), else the project's default branch. */
  private async mainBranch(projectId: string): Promise<string> {
    const project = this.db.select().from(projects).where(eq(projects.id, projectId)).get();
    const checkedOut = project ? branchOf({ branch: await mainWorkspaceBranch(project.path) }) : null;
    return checkedOut ?? branchOf({ branch: project?.defaultBranch }) ?? 'main';
  }

  /** The ticket's newest merge into main: the run that noted it and its ref (the sha, else the run). */
  private latestMerge(ticketId: string): { runId: string; ref: string } | null {
    const event = this.db
      .select({ runId: runEvents.runId, payload: runEvents.payload })
      .from(runEvents)
      .innerJoin(runs, eq(runEvents.runId, runs.id))
      .where(and(eq(runs.ticketId, ticketId), inArray(runEvents.type, [...MERGE_NOTES, 'pr_merged'])))
      .orderBy(desc(runEvents.id))
      .limit(1)
      .get();
    return event ? { runId: event.runId, ref: shaOf(event.payload) ?? `run:${event.runId}` } : null;
  }

  /**
   * closeOnDone: a merged ticket that moved into Done closes its issue, with a comment. One attempt
   * per merge: a failure is noted (`issue_close_failed`) and not retried. An issue already closed by
   * then is noted `issue_close_skipped`, so a person who reopens it is not overruled later.
   */
  private async closeDone(ticketId: string): Promise<void> {
    const first = linkedRow(this.db, ticketId);
    if (!first || !readIssueSync(this.db, first.projectId).closeOnDone) return;
    const merge = this.latestMerge(ticketId);
    if (!merge) return;
    await writeBackLock.run(ticketId, async () => {
      const row = linkedRow(this.db, ticketId);
      if (!row || row.status !== 'done') return;
      if (this.recorded(ticketId, ['issue_closed', 'issue_close_failed', 'issue_close_skipped'], merge.ref))
        return;
      const info = { ticketKey: row.key, ref: merge.ref };
      if (row.externalState !== 'open') {
        this.runs.note(merge.runId, 'issue_close_skipped', info);
        return;
      }
      let target: ForgeTarget;
      try {
        target = await targetFor(this.forge, row);
        await this.forge.issues.close(target, row.externalNumber);
      } catch (err) {
        this.noteRateLimit(err);
        this.runs.note(merge.runId, 'issue_close_failed', { ...info, message: messageOf(err) });
        return;
      }
      this.runs.note(merge.runId, 'issue_closed', info);
      this.tickets.syncIssueLinks(
        row.projectId,
        row.externalSource,
        [{ externalId: row.externalId, state: 'closed', labels: row.externalLabels ?? [] }],
        new Date(this.now()),
      );
      try {
        await this.forge.issues.comment(
          target,
          row.externalNumber,
          `Emberline closed this issue because ${row.key} is done.`,
        );
        this.runs.note(merge.runId, 'issue_commented', { kind: 'close', ...info });
      } catch (err) {
        this.noteRateLimit(err);
        this.runs.note(merge.runId, 'issue_comment_failed', {
          kind: 'close',
          ...info,
          message: messageOf(err),
        });
      }
    });
  }
}
