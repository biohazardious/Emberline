import { existsSync } from 'node:fs';
import {
  isBrowserCheck,
  NEEDS_PERSON_INPUT,
  type RecoverResponse,
  type Run,
  type RunRecovery,
} from '@emberline/protocol';
import { and, asc, desc, eq, gt, inArray, ne } from 'drizzle-orm';
import type { Db } from '../db/index.js';
import { projects, reviewComments, runEvents, tickets } from '../db/schema.js';
import { HttpError } from '../errors.js';
import { mainMoversFor, type MergeProbeResult, probeMerge, supersedingFor } from '../factory/merge-probe.js';
import { mainWorkspaceBranch, runChangedFiles, runProducedChanges } from '../factory/merge.js';
import { KeyedMutex } from '../keyed-mutex.js';
import type { Scheduler } from '../scheduler/service.js';
import { holdPayload } from './attention.js';
import { currentHold, handoffChain } from './hold-outcome.js';
import { CHECK_FIX_REQUESTED } from '../tickets/browser-check.js';
import {
  buildRecovery,
  type ConflictInFlight,
  FIX_FINDINGS,
  type RecoveryInput,
  START_WORK,
} from './recovery.js';
import { isHeldRun, refuseRemovedAgent, type RunService } from './service.js';

/** The handoff reason of a held run that continues in a successor. */
export const CONTINUED_AFTER_HOLD = 'continued after a hold';

/** States in which an agent is about to work or working: a prompt now would land mid-start or mid-turn. */
const BUSY_STATES: ReadonlySet<string> = new Set(['queued', 'starting', 'working']);

const busy = (run: Run) =>
  new HttpError(409, 'run_busy', `the agent is ${run.state}; send your prompt once it is waiting`);

export interface RecoveryServiceOptions {
  /** What ends a prompt asking the run for more work (TicketService.completionReminder; injected to avoid a cycle). */
  completionReminder: (run: Run) => string;
}

/**
 * Why a held run is held, what a person can do about it, and how a prompt would reach an agent.
 * Reads the run's current hold note, its ticket and project, and dry-runs the merge for merge holds.
 */
export class RecoveryService {
  /** One delivery per run at a time: a double click starts one successor. */
  private readonly delivering = new KeyedMutex();

  constructor(
    private readonly db: Db,
    private readonly runs: RunService,
    private readonly scheduler: Scheduler,
    private readonly opts: RecoveryServiceOptions,
  ) {}

  /** The run's recovery, or null when nothing holds it for a person (any more). */
  async get(runId: string): Promise<RunRecovery | null> {
    const run = this.runs.getRun(runId);
    if (!isHeldRun(run)) return null;
    const hold = currentHold(this.runs.loadAttentionFacts([run.id]).get(run.id)?.pipeline ?? []);
    if (!hold) return null;

    const project = this.db.select().from(projects).where(eq(projects.id, run.projectId)).get();
    const ticket = run.ticketId
      ? this.db.select({ key: tickets.key }).from(tickets).where(eq(tickets.id, run.ticketId)).get()
      : undefined;
    const ticketKey = ticket?.key ?? null;

    let mainBranch = project?.defaultBranch ?? 'main';
    let probe: MergeProbeResult | null = null;
    let superseding: RecoveryInput['superseding'] = null;
    let movedBy: string[] = [];
    if (hold.type === 'merge_failed' && project) {
      mainBranch = (await mainWorkspaceBranch(project.path)) ?? project.defaultBranch;
      probe = run.branch
        ? await probeMerge(project.path, mainBranch, run.branch)
        : { ok: false, error: 'the run has no branch' };
      if (probe.ok && probe.conflicts.length > 0) {
        movedBy = await mainMoversFor(project.path, probe, ticketKey);
        const found = await supersedingFor(project.path, probe, ticketKey);
        if (found) {
          const other = this.db
            .select({ status: tickets.status })
            .from(tickets)
            .where(and(eq(tickets.projectId, run.projectId), eq(tickets.key, found.key)))
            .get();
          superseding = { ...found, of: probe.conflicts.length, done: other?.status === 'done' };
        }
      }
    }

    const recovery = buildRecovery({
      hold: { type: hold.type, payload: holdPayload(run.permissionMode, hold) },
      ticketKey,
      mainBranch,
      worktreePath: run.worktreePath,
      probe,
      superseding,
      movedBy,
      reviewComments: hold.type === 'review_blocked' ? this.openBlockingComments(run) : [],
      completionReminder: this.opts.completionReminder(run),
      resolving: hold.type === 'merge_failed' ? this.conflictInFlight(run, hold.id) : null,
      changedFiles:
        hold.type === 'browser_check' && project && run.worktreePath !== project.path
          ? await runChangedFiles(run.worktreePath, project.path).catch(() => [])
          : [],
    });
    return { ...recovery, mainBranch, delivery: this.deliveryFor(run) };
  }

  /**
   * The first prompt suggestion of the run's recovery that can go as it is: what an empty Resume of
   * a held run sends. Null (the plain continue) when only a form for the person's answer fits.
   */
  async holdPrompt(runId: string): Promise<string | null> {
    const recovery = await this.get(runId);
    return (
      recovery?.suggestions.find((s) => s.kind === 'prompt' && !NEEDS_PERSON_INPUT.has(s.id))?.prompt ?? null
    );
  }

  /**
   * How a prompt reaches an agent: its own session while it is live or resumable; a successor on
   * the same worktree for a held run whose only cancel was the pipeline's finished-step stop (from
   * before held runs stayed resumable); otherwise (also without its worktree) not at all. A person's
   * stop stays final.
   */
  deliveryFor(run: Run): RunRecovery['delivery'] {
    if (!run.worktreePath || !existsSync(run.worktreePath)) return 'none';
    if ((!run.endedAt && !run.cancelled) || run.resumable) return 'session';
    return this.runs.continuesInSuccessor(run) ? 'successor' : 'none';
  }

  /**
   * Throws recover()'s refusal when a prompt could not reach the held run now, so a caller can
   * refuse before doing anything else (the Answer dialog writes attachments first).
   */
  assertDeliverable(run: Run): void {
    // Neither its own session nor a successor on its route can run Gemini CLI any more.
    refuseRemovedAgent(run);
    if (BUSY_STATES.has(run.state)) throw busy(run);
    if (!isHeldRun(run)) throw new HttpError(409, 'not_held', 'nothing holds this run any more');
    const delivery = this.deliveryFor(run);
    if (delivery === 'none') throw this.refusal(run);
    if (delivery === 'successor')
      this.scheduler.assertRouteOpen(this.runs.currentRoute(run.id), run.projectId);
  }

  /**
   * Delivers a person's prompt to a held run (`deliveryFor`): into its own session, or as the prompt
   * of a successor on the same worktree, branch and route. Refusals are 409s with a code.
   */
  async recover(runId: string, text: string): Promise<RecoverResponse> {
    return this.delivering.run(runId, async () => {
      const run = this.runs.getRun(runId);
      refuseRemovedAgent(run);
      if (BUSY_STATES.has(run.state)) throw busy(run);
      if (!isHeldRun(run)) throw new HttpError(409, 'not_held', 'nothing holds this run any more');
      const delivery = this.deliveryFor(run);
      if (delivery !== 'none') await this.noteFixRequest(run, text);
      if (delivery === 'session')
        return { delivery, run: await this.runs.prompt(run.id, text, { automatic: false }) };
      if (delivery === 'none') throw this.refusal(run);
      const route = this.runs.currentRoute(run.id);
      this.scheduler.assertRouteOpen(route, run.projectId);
      const successor = await this.runs.handOff(run.id, route, {
        reason: CONTINUED_AFTER_HOLD,
        source: 'user',
        automatic: false,
        extraPrompt: text,
        allowSystemFinishedCancel: true,
      });
      await this.scheduler.tick();
      return { delivery, run: this.runs.getRun(successor.id) };
    });
  }

  /**
   * A person lets a run that only planned do the work: it leaves Plan only for good, and its agent is
   * asked to carry out the plan, with what the person adds. Nothing else lifts Plan only: a message
   * alone may be about the plan.
   */
  async startWork(runId: string, added: string): Promise<Run> {
    return this.delivering.run(runId, async () => {
      const run = this.runs.getRun(runId);
      refuseRemovedAgent(run);
      if (BUSY_STATES.has(run.state)) throw busy(run);
      if (this.deliveryFor(run) !== 'session') throw this.refusal(run);
      const prompt = START_WORK + this.opts.completionReminder(run);
      const started = await this.runs.startWork(run.id, added ? `${prompt}\n\n${added}` : prompt);
      // Another run of the ticket, started by the queue or by a retry, works as well.
      if (run.ticketId)
        this.db
          .update(tickets)
          .set({ permissionMode: 'auto' })
          .where(and(eq(tickets.id, run.ticketId), eq(tickets.permissionMode, 'plan')))
          .run();
      return started;
    });
  }

  /**
   * Notes that a person asked a check of the app to fix what it found, so its fix is merged like other
   * work. Not when the check had changed files before: those are still to be shown to them.
   */
  private async noteFixRequest(run: Run, text: string): Promise<void> {
    if (!isBrowserCheck(run) || !text.includes(FIX_FINDINGS) || !run.worktreePath) return;
    const project = this.db.select().from(projects).where(eq(projects.id, run.projectId)).get();
    if (project && !(await runProducedChanges(run.worktreePath, project.path)))
      this.runs.note(run.id, CHECK_FIX_REQUESTED, {});
  }

  /**
   * The automatic conflict resolution started since the hold note `holdId` that is still going: the
   * run's own agent asked and not ended, or a resolver run (conflict-ladder.ts) not ended yet.
   */
  private conflictInFlight(run: Run, holdId: number): ConflictInFlight | null {
    const latest = this.db
      .select({ type: runEvents.type, payload: runEvents.payload })
      .from(runEvents)
      .where(
        and(
          eq(runEvents.runId, run.id),
          gt(runEvents.id, holdId),
          inArray(runEvents.type, ['conflict_resolution_requested', 'conflict_resolver_started']),
        ),
      )
      .orderBy(desc(runEvents.id))
      .get();
    if (!latest) return null;
    if (latest.type === 'conflict_resolution_requested') return run.endedAt ? null : { by: 'agent' };
    const runId = (latest.payload as { runId?: unknown } | null)?.runId;
    if (typeof runId !== 'string') return null;
    try {
      return this.runs.getRun(runId).endedAt ? null : { by: 'resolver', runId };
    } catch {
      return null; // removed meanwhile
    }
  }

  /** Why a held run cannot take a prompt at all. */
  private refusal(run: Run): HttpError {
    if (run.handedOffTo)
      return new HttpError(409, 'not_held', 'this run was handed off; its successor continues the work');
    if (run.cancelled && !this.runs.cancelledOnlyByFinishedStep(run.id)) {
      return new HttpError(409, 'run_stopped_by_you', 'this run was stopped; start a new run or discard it');
    }
    if (!run.worktreePath || !existsSync(run.worktreePath)) {
      return new HttpError(
        409,
        'worktree_missing',
        "this run's worktree was removed; start a new run or discard it",
      );
    }
    return new HttpError(
      409,
      'no_session',
      'this run has no agent session to continue; start a new run or discard it',
    );
  }

  /** Open blocking review comments on the run and the runs it took over from, one line each. */
  private openBlockingComments(run: Run): string[] {
    const chain = handoffChain(this.db, run.id);
    return this.db
      .select({ filePath: reviewComments.filePath, line: reviewComments.line, body: reviewComments.body })
      .from(reviewComments)
      .where(
        and(
          inArray(reviewComments.runId, chain),
          eq(reviewComments.priority, 'blocking'),
          ne(reviewComments.status, 'resolved'),
        ),
      )
      .orderBy(asc(reviewComments.createdAt))
      .all()
      .map((c) => `${c.filePath}${c.line === null ? '' : `:${c.line}`}: ${c.body.trim()}`);
  }
}
