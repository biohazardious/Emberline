/**
 * What a person said yes to on a card of the assistant, followed to its end by fixed rules: the next
 * task starts when its turn comes, what the yes covers is merged and pushed, and the chat hears of a
 * task that needs the person, of a failure, and of the end. No model is asked, and what was told or
 * started is stored with the request, so a restart repeats nothing.
 */
import {
  type AssistantChatId,
  type AssistantPushTarget,
  type AssistantReport,
  type AssistantTask,
  BROWSER_CHECK_TITLE,
  chatOf,
  isBrowserCheck,
  type Run,
  type Ticket,
} from '@emberline/protocol';
import { and, desc, eq, inArray, sql } from 'drizzle-orm';
import type { Db } from '../db/index.js';
import { readRepositorySettings, workingBranchOf } from '../db/project-settings.js';
import { assistantRequests, groupPlans, projects, runEvents, runs } from '../db/schema.js';
import type { DeployService } from '../deploy/service.js';
import { MERGE_NOTES, MERGE_UNDO_NOTES } from '../factory/post-merge.js';
import { speakerOf } from '../i18n.js';
import { remoteUrlForDisplay } from '../repository/git.js';
import { askedPushBranch, type RepositoryService } from '../repository/service.js';
import { routingTag, withoutRouteTag } from '../runs/route.js';
import type { RunService } from '../runs/service.js';
import type { TicketService } from '../tickets/service.js';

export type RequestRow = typeof assistantRequests.$inferSelect;

/** The chat that hears of a request. */
export const requestChat = ({ chatId, chatGroupId }: Pick<RequestRow, 'chatId' | 'chatGroupId'>) =>
  chatOf({ projectId: chatId, groupId: chatGroupId });

/** What the body of a check says before the words of the person or the assistant. */
export const CHECK_HEADING = '## What to try';

/** Events come in bursts: a request is looked at once they are over. */
const SETTLE_MS = 1_000;
/** A question that the person answers at once, where they see it, is not told in the chat as well. */
const GRACE_MS = 15_000;
/** Looks again without an event: a push that waited for the runner, a start that was refused. */
const AGAIN_MS = 60_000;
const RUNNER_MS = 5_000;
/** Key in `told` of a task that could not start. */
const START = 'start';

const holdsTask = (ticketId: string) =>
  sql`EXISTS (SELECT 1 FROM json_each(${assistantRequests.ticketIds}) WHERE value = ${ticketId})`;

/**
 * The person's yes covers the merge of this task's work. In a project that merges by itself
 * (`projectMerges`) every yes does: its card said so.
 */
export const mergeAgreed = (db: Db, ticketId: string, projectMerges = false): boolean =>
  db
    .select({ id: assistantRequests.id })
    .from(assistantRequests)
    .where(
      and(
        eq(assistantRequests.state, 'open'),
        projectMerges ? eq(assistantRequests.hold, false) : eq(assistantRequests.merge, true),
        holdsTask(ticketId),
      ),
    )
    .limit(1)
    .get() !== undefined;

/** The person wants to see this task's work before it is merged, also once nobody follows the request. */
export const mergeWaits = (db: Db, ticketId: string): boolean =>
  db
    .select({ hold: assistantRequests.hold })
    .from(assistantRequests)
    .where(holdsTask(ticketId))
    .orderBy(desc(assistantRequests.id))
    .limit(1)
    .get()?.hold === true;

/** Where a push of this project would go; null without a connected repository. */
export function pushTargetOf(db: Db, projectId: string): AssistantPushTarget | null {
  const project = db.select().from(projects).where(eq(projects.id, projectId)).get();
  if (!project?.repoUrl) return null;
  return {
    url: remoteUrlForDisplay(project.repoUrl).display,
    branch: askedPushBranch(readRepositorySettings(db, projectId), project.defaultBranch),
  };
}

/** A proposal that comes with a report: only the person starts it. */
export type NextProposal = { tasks: AssistantTask[] } | 'deploy';

export interface RequestsDeps {
  db: Db;
  tickets: TicketService;
  runs: RunService;
  repository: Pick<RepositoryService, 'pushMainQuietly'>;
  deploy: Pick<DeployService, 'places'>;
  /** Another agent goes on with this failed run. */
  takingOver: (runId: string) => boolean;
  /** Tasks start and Git runs in the runner. */
  runnerReady: () => boolean;
  /** Writes a report into the request's chat, in the transaction that stores what was told. */
  say: (request: RequestRow, report: AssistantReport, next: NextProposal | null) => void;
  /** What a card of this chat shows has changed. */
  changed: (chat: AssistantChatId) => void;
  log?: (message: string, error: unknown) => void;
  settleMs?: number;
  graceMs?: number;
}

/** What a yes to a request covers. */
type Yes = Pick<RequestRow, 'merge' | 'hold' | 'pushTo' | 'deploy' | 'deployPlace'>;

const refOf = ({ id, projectId, key, title }: Ticket) => ({ id, projectId, key, title });

export const NOTHING: Omit<AssistantReport, 'kind'> = {
  ticket: null,
  runId: null,
  reason: null,
  detail: null,
  findings: [],
  groupId: null,
  tasks: 0,
  merged: false,
  pushedTo: null,
  deploy: null,
};

export class Requests {
  private readonly timers = new Map<number, NodeJS.Timeout>();
  /** One look at a request at a time; `true`: something happened meanwhile. */
  private readonly looking = new Map<number, boolean>();
  /** What the cards showed of each request that is followed. */
  private readonly shown = new Map<number, string>();
  private readonly settleMs: number;
  private readonly graceMs: number;
  private again: NodeJS.Timeout | null = null;
  private stopped = false;

  constructor(private readonly deps: RequestsDeps) {
    this.settleMs = deps.settleMs ?? SETTLE_MS;
    this.graceMs = deps.graceMs ?? GRACE_MS;
  }

  start(): void {
    const { runs: runService, tickets } = this.deps;
    runService.on('run', this.onRun);
    runService.on('note', this.onRun);
    tickets.on('ticket', this.onTicket);
    tickets.on('removed', this.onTicket);
    tickets.on('planAdded', this.onPlanAdded);
    this.again = setInterval(() => this.lookAtAll(), AGAIN_MS);
    this.again.unref();
    this.lookAtAll();
  }

  stop(): void {
    this.stopped = true;
    const { runs: runService, tickets } = this.deps;
    runService.off('run', this.onRun);
    runService.off('note', this.onRun);
    tickets.off('ticket', this.onTicket);
    tickets.off('removed', this.onTicket);
    tickets.off('planAdded', this.onPlanAdded);
    if (this.again) clearInterval(this.again);
    for (const timer of this.timers.values()) clearTimeout(timer);
    this.timers.clear();
  }

  /** The person's yes: stored together with the tasks it made. */
  add(row: Pick<RequestRow, 'chatId' | 'chatGroupId' | 'projectId' | 'ticketIds' | keyof Yes>): RequestRow {
    const request = this.deps.db
      .insert(assistantRequests)
      .values({ ...row, told: {}, createdAt: new Date() })
      .returning()
      .get();
    this.look(request.id);
    return request;
  }

  /** More tasks for a request that is still followed, with the yes that started them. */
  extend(id: number, ticketIds: string[], yes: Yes): RequestRow {
    const request = this.deps.db
      .update(assistantRequests)
      .set({ ...yes, ticketIds: [...new Set([...this.row(id)!.ticketIds, ...ticketIds])] })
      .where(eq(assistantRequests.id, id))
      .returning()
      .get();
    this.look(id);
    return request;
  }

  /** The card already says why the first task did not start. */
  startFailed(id: number, problem: string): void {
    const request = this.row(id);
    if (request) this.save(id, { told: { ...request.told, [START]: problem } });
  }

  /** The person takes the yes back: nothing more starts, is merged or pushed because of it. */
  end(id: number): void {
    if (this.row(id)?.state === 'open') this.save(id, { state: 'stopped' });
  }

  /**
   * The person switched merging in the chat. What they said before about single requests gives way: off
   * takes back each yes to a merge, on no longer keeps work for them.
   */
  mergeSwitched(projectId: string | null, on: boolean): void {
    this.deps.db
      .update(assistantRequests)
      .set(on ? { hold: false } : { merge: false })
      .where(projectId === null ? undefined : eq(assistantRequests.projectId, projectId))
      .run();
  }

  row(id: number): RequestRow | undefined {
    return this.deps.db.select().from(assistantRequests).where(eq(assistantRequests.id, id)).get();
  }

  private open(): RequestRow[] {
    return this.deps.db.select().from(assistantRequests).where(eq(assistantRequests.state, 'open')).all();
  }

  private save(id: number, patch: Partial<RequestRow>): void {
    this.deps.db.update(assistantRequests).set(patch).where(eq(assistantRequests.id, id)).run();
  }

  private readonly onRun = (run: Pick<Run, 'ticketId'>): void => {
    if (run.ticketId) this.touched(run.ticketId);
  };

  private readonly onTicket = (ticket: { id: string }): void => this.touched(ticket.id);

  private readonly onPlanAdded = (planId: string, made: string[]): void => {
    for (const request of this.open())
      if (request.ticketIds.includes(planId)) {
        const { merge, hold, pushTo, deploy, deployPlace } = request;
        this.extend(request.id, made, { merge, hold, pushTo, deploy, deployPlace });
      }
  };

  private touched(ticketId: string): void {
    for (const request of this.open()) if (request.ticketIds.includes(ticketId)) this.look(request.id);
  }

  private lookAtAll(): void {
    for (const { id } of this.open()) this.look(id);
  }

  private look(id: number, inMs = this.settleMs): void {
    if (this.stopped || this.timers.has(id)) return;
    const timer = setTimeout(() => {
      this.timers.delete(id);
      void this.follow(id);
    }, inMs);
    timer.unref();
    this.timers.set(id, timer);
  }

  private async follow(id: number): Promise<void> {
    if (this.looking.has(id)) {
      this.looking.set(id, true);
      return;
    }
    this.looking.set(id, false);
    try {
      const request = this.row(id);
      if (request?.state === 'open' && !this.deps.runnerReady()) this.look(id, RUNNER_MS);
      else if (request?.state === 'open') {
        await this.step(request);
        this.showChange(id);
      }
    } catch (error) {
      if (!this.stopped) this.deps.log?.(`following request ${id} of the assistant failed`, error);
    } finally {
      const more = this.looking.get(id);
      this.looking.delete(id);
      if (more) this.look(id);
    }
  }

  /** The card shows how far each task is: whoever looks at it hears of a change. */
  private showChange(id: number): void {
    const request = this.row(id);
    if (!request) return;
    const state = request.ticketIds.map((ticketId) => {
      const task = this.ticket(ticketId);
      const status = task && this.deps.runs.latestRunForTicket(ticketId)?.status;
      return [task?.status, task?.blockedBy.map((x) => x.key), status?.kind, status?.reason];
    });
    const now = JSON.stringify([request.state, state]);
    if (this.shown.get(id) !== now) this.deps.changed(requestChat(request));
    if (request.state === 'open') this.shown.set(id, now);
    else this.shown.delete(id);
  }

  private async step(request: RequestRow): Promise<void> {
    const tasks = request.ticketIds.flatMap((id) => this.ticket(id) ?? []);
    // The person deleted all of it.
    if (tasks.length === 0) return this.save(request.id, { state: 'stopped' });
    if (tasks.every((task) => task.status === 'done')) return this.finish(request, tasks);
    let wait = Infinity;
    for (const task of tasks) {
      if (task.status === 'done') continue;
      const run = this.deps.runs.latestRunForTicket(task.id);
      if (run) wait = Math.min(wait, this.tell(request.id, task, run));
      else if (request.projectId !== null) await this.startNext(request.id, task);
    }
    if (wait < Infinity) this.look(request.id, wait);
  }

  private ticket(id: string): Ticket | null {
    try {
      return this.deps.tickets.get(id);
    } catch {
      return null;
    }
  }

  /** Starts a task whose turn it is. One that ran before is the person's: they stopped or moved it. */
  private async startNext(id: number, task: Ticket): Promise<void> {
    const request = this.row(id);
    if (request?.state !== 'open' || request.told[task.id] !== undefined) return;
    const problem = await this.deps.tickets.startWhenDue(task.id);
    const now = this.row(id);
    if (!problem || now?.state !== 'open' || now.told[START] === problem) return;
    this.report(now, START, problem, {
      ...NOTHING,
      kind: 'not_started',
      ticket: refOf(task),
      detail: problem,
    });
  }

  /** Tells the chat of a run that only the person can move on, once; how long to wait before it does. */
  private tell(id: number, task: Ticket, run: Run): number {
    const request = this.row(id);
    if (request?.state !== 'open') return Infinity;
    if (request.told[task.id] === undefined) {
      request.told[task.id] = '';
      this.save(id, { told: request.told });
    }
    const { status, attention } = run;
    if ((status.kind !== 'needs_you' && status.kind !== 'ready') || this.deps.takingOver(run.id))
      return Infinity;
    const occurrence = attention?.occurrence ?? `${run.id}:${status.reason}:${status.since}`;
    if (request.told[task.id] === occurrence) return Infinity;
    // The person has looked at the finished work already.
    if (status.kind === 'ready' && status.seen) {
      this.save(id, { told: { ...request.told, [task.id]: occurrence } });
      return Infinity;
    }
    const age = Date.now() - Date.parse(status.since);
    if (age < this.graceMs) return this.graceMs - age;
    const about = {
      ...NOTHING,
      ticket: refOf(task),
      runId: run.id,
      reason: status.reason,
      detail: status.detail,
      groupId: this.groupOf(task.id),
    };
    const found =
      status.reason === 'held' && isBrowserCheck(run) ? this.deps.runs.latestCheckResult(run.id) : null;
    if (found?.outcome === 'problems') {
      const findings = found.findings.length > 0 ? found.findings : [found.summary].filter(Boolean);
      this.report(
        request,
        task.id,
        occurrence,
        { ...about, kind: 'problems', findings },
        this.fix(request, task, findings),
      );
    } else
      this.report(request, task.id, occurrence, {
        ...about,
        kind: status.kind === 'ready' ? 'ready' : 'needs_you',
      });
    return Infinity;
  }

  private groupOf(ticketId: string): string | null {
    return (
      this.deps.db
        .select({ groupId: groupPlans.groupId })
        .from(groupPlans)
        .where(eq(groupPlans.ticketId, ticketId))
        .get()?.groupId ?? null
    );
  }

  /** A task for whoever built it, and the same check once more. */
  private fix(request: RequestRow, check: Ticket, findings: readonly string[]): NextProposal {
    const { say } = speakerOf(this.deps.db);
    const built = request.ticketIds
      .flatMap((id) => this.ticket(id) ?? [])
      .findLast((task) => task.projectId === check.projectId && !isBrowserCheck({ ...task, prompt: '' }));
    /** The agent the person named for a task does this one too. */
    const named = (task: Ticket | undefined) => {
      const tag = task && routingTag(task.body);
      return tag ? { route: { agent: tag.agent, model: tag.model as Run['model'] } } : {};
    };
    const [, toTry = ''] = check.body.split(`${CHECK_HEADING}\n\n`);
    return {
      tasks: [
        {
          id: 'fix',
          kind: 'task',
          title: say('Fix what the browser check found'),
          body: [
            say(
              'A check of the app in the browser found these problems. Find the cause of each and fix it. A line that only says what works is no problem: keep it as it is.',
            ),
            findings.map((finding) => `- ${finding}`).join('\n'),
          ].join('\n\n'),
          persona: built?.persona ?? 'coder',
          after: [],
          ...named(built),
        } as AssistantTask,
        {
          id: 'check',
          kind: 'browser_check',
          title: BROWSER_CHECK_TITLE,
          body: withoutRouteTag(toTry),
          persona: check.persona,
          after: ['fix'],
          ...named(check),
        } as AssistantTask,
      ],
    };
  }

  /** Everything is done: pushes when the yes covers it, and says so. */
  private async finish(request: RequestRow, tasks: readonly Ticket[]): Promise<void> {
    const { projectId, pushTo } = request;
    const merged = this.merged(tasks.map((task) => task.id));
    let pushedTo: AssistantPushTarget | null = null;
    if (
      projectId !== null &&
      pushTo &&
      merged &&
      !readRepositorySettings(this.deps.db, projectId).keepMainPushed
    ) {
      const pushed = await this.push(projectId, pushTo);
      // The runner is away: the next look tries again.
      if (pushed === 'later') return;
      const now = this.row(request.id);
      if (now?.state !== 'open') return;
      if (pushed !== 'pushed') {
        this.report(now, 'end', 'push_failed', {
          ...NOTHING,
          kind: 'push_failed',
          detail: pushed.reason,
          tasks: tasks.length,
          merged,
          pushedTo: pushTo,
        });
        return;
      }
      pushedTo = pushTo;
    }
    const now = this.row(request.id);
    if (now?.state !== 'open') return;
    // The person decided against a plan: there is nothing to tell.
    if (projectId === null && tasks.length === 1 && this.groupOf(tasks[0]!.id) !== null)
      return this.save(request.id, { state: 'done' });
    const plan = projectId === null ? 1 : 0;
    const deploy = projectId !== null && now.deploy && merged ? this.deployNext(projectId) : null;
    this.report(
      now,
      'end',
      'done',
      { ...NOTHING, kind: 'done', tasks: tasks.length - plan, merged, pushedTo, deploy },
      deploy === 'ask' ? 'deploy' : null,
    );
  }

  /** What stands between the merged work and the server: always the person's yes to that commit. */
  private deployNext(projectId: string): NonNullable<AssistantReport['deploy']> {
    const project = this.deps.db.select().from(projects).where(eq(projects.id, projectId)).get();
    if (!project || this.deps.deploy.places(projectId).length === 0) return 'no_target';
    const working = workingBranchOf(readRepositorySettings(this.deps.db, projectId), project.defaultBranch);
    return working === project.defaultBranch ? 'ask' : 'release';
  }

  private merged(ticketIds: string[]): boolean {
    return (
      this.deps.db
        .select({ id: runEvents.id })
        .from(runEvents)
        .innerJoin(runs, eq(runs.id, runEvents.runId))
        .where(and(inArray(runs.ticketId, ticketIds), inArray(runEvents.type, [...MERGE_NOTES])))
        .limit(1)
        .get() !== undefined
    );
  }

  /** The commit of the project's newest merge; null when it was not recorded. */
  private newestMerge(projectId: string): string | null {
    const note = this.deps.db
      .select({ payload: runEvents.payload })
      .from(runEvents)
      .innerJoin(runs, eq(runs.id, runEvents.runId))
      .where(
        and(eq(runs.projectId, projectId), inArray(runEvents.type, [...MERGE_NOTES, ...MERGE_UNDO_NOTES])),
      )
      .orderBy(desc(runEvents.id))
      .limit(1)
      .get();
    const oid = (note?.payload as { commitOid?: unknown } | null | undefined)?.commitOid;
    return typeof oid === 'string' ? oid : null;
  }

  /** Pushes what Emberline merged, to exactly where the person agreed to. Doing it twice changes nothing. */
  private async push(
    projectId: string,
    to: AssistantPushTarget,
  ): Promise<'pushed' | 'later' | { reason: string }> {
    const target = pushTargetOf(this.deps.db, projectId);
    if (target?.url !== to.url || target.branch !== to.branch)
      return { reason: 'The repository or the branch to push to has changed since you agreed to it.' };
    for (let i = 0; i < 3; i += 1) {
      const res = await this.deps.repository.pushMainQuietly(
        projectId,
        this.newestMerge(projectId),
        to.branch,
      );
      if (!res.ok) return res.runnerUnavailable ? 'later' : { reason: res.reason };
      // Another merge landed meanwhile: that one is pushed, with this work in it.
      if (!res.superseded) return 'pushed';
    }
    return 'later';
  }

  /** Stored in one step with the message, so that a crash neither loses nor repeats it. */
  private report(
    request: RequestRow,
    key: string,
    told: string,
    report: AssistantReport,
    next: NextProposal | null = null,
  ): void {
    this.deps.db.transaction(() => {
      this.save(request.id, {
        told: { ...request.told, [key]: told },
        ...(key === 'end' ? { state: 'done' } : {}),
      });
      this.deps.say(request, report, next);
    });
  }
}
