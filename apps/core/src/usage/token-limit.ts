/**
 * The token limit per task: while an agent works on a task, core counts what all runs of the task
 * used, and pauses the run between two steps, before the one that would pass the project's limit. A
 * person who goes on allows the task as many tokens again.
 */
import { TokenLimitSettings } from '@emberline/protocol';
import { and, desc, eq, inArray, isNotNull, isNull, or, sql } from 'drizzle-orm';
import type { Db } from '../db/index.js';
import { readProjectSettings, writeProjectSettings } from '../db/project-settings.js';
import { projectSettings, runEvents, runs, runUsage } from '../db/schema.js';
import { isPaused } from '../runs/lifecycle.js';
import type { RunService } from '../runs/service.js';
import type { StepWatch } from './step-watch.js';
import type { TicketUsageService } from './ticket-usage.js';

const SETTINGS_KEY = 'tokenLimit';
const CHECK_MS = 500;
/** A run whose steps are not in a log core can read is only looked at this often. */
const UNREAD_CHECK_MS = 15_000;
/** Steps after which a run is paused inside one: with subagents at work, there may be no gap. */
const STEPS_WITHOUT_GAP = 2;

export function readTokenLimit(db: Db, projectId: string): TokenLimitSettings {
  const parsed = TokenLimitSettings.safeParse(readProjectSettings(db, projectId)[SETTINGS_KEY]);
  return parsed.success ? parsed.data : { tokens: null };
}

export function writeTokenLimit(db: Db, projectId: string, settings: TokenLimitSettings): void {
  writeProjectSettings(db, projectId, { [SETTINGS_KEY]: settings });
}

/** What is known of a run at work. */
interface Watched {
  steps: number;
  usedTokens: number;
  /** The steps it had when its next one would pass the limit; null while there is room for it. */
  overSince: number | null;
  countedAt: number;
  /** What the task had used when a person last let it go on; read again when null. */
  allowed: number | null;
}

export class TokenLimitService {
  private readonly watched = new Map<string, Watched>();
  private timer: NodeJS.Timeout | undefined;
  private checking = false;
  private stopped = false;
  private readonly now: () => number;
  private readonly log: (message: string, error: unknown) => void;

  constructor(
    private readonly db: Db,
    private readonly runService: RunService,
    private readonly usage: Pick<TicketUsageService, 'ofTicket'>,
    private readonly steps: Pick<StepWatch, 'look' | 'keep'>,
    options: { log?: (message: string, error: unknown) => void; now?: () => number } = {},
  ) {
    this.now = options.now ?? Date.now;
    this.log = options.log ?? (() => undefined);
  }

  start(): void {
    this.timer = setInterval(() => void this.check(), CHECK_MS);
    this.timer.unref();
  }

  stop(): void {
    this.stopped = true;
    clearInterval(this.timer);
    this.watched.clear();
  }

  /** Counts the tasks being worked on, and pauses each run whose next step would pass the limit. */
  async check(): Promise<void> {
    if (this.checking || this.stopped) return;
    this.checking = true;
    try {
      const atWork = and(eq(runs.state, 'working'), isNotNull(runs.ticketId), isNull(runs.endedAt));
      // Asked twice a second, and most projects have no limit: the runs themselves are read only for one.
      const limits = new Map(
        this.db
          .selectDistinct({ projectId: runs.projectId })
          .from(runs)
          .innerJoin(projectSettings, eq(projectSettings.projectId, runs.projectId))
          .where(
            and(atWork, sql`json_extract(${projectSettings.settings}, '$.tokenLimit.tokens') IS NOT NULL`),
          )
          .all()
          .flatMap(({ projectId }) => {
            const { tokens } = readTokenLimit(this.db, projectId);
            return tokens === null ? [] : [[projectId, tokens] as const];
          }),
      );
      const working =
        limits.size === 0
          ? []
          : this.db
              .select()
              .from(runs)
              .where(and(atWork, inArray(runs.projectId, [...limits.keys()])))
              .all();
      const ids = new Set(working.map((run) => run.id));
      for (const id of this.watched.keys()) if (!ids.has(id)) this.watched.delete(id);
      this.steps.keep('tokens', ids);
      for (const run of working) {
        await this.checkRun(run, limits.get(run.projectId)!);
        if (this.stopped) return;
      }
    } catch (error) {
      this.log('checking the token limit failed', error);
    } finally {
      this.checking = false;
    }
  }

  private async checkRun(run: typeof runs.$inferSelect, limitTokens: number): Promise<void> {
    const step = await this.steps.look(run);
    let known = this.watched.get(run.id);
    const due = step
      ? known?.steps !== step.steps
      : !known || this.now() - known.countedAt >= UNREAD_CHECK_MS;
    if (due) {
      const { totalTokens } = await this.usage.ofTicket(run.ticketId!);
      known = {
        steps: step?.steps ?? 0,
        usedTokens: totalTokens,
        overSince: known?.overSince ?? null,
        countedAt: this.now(),
        allowed: null,
      };
      this.watched.set(run.id, known);
    }
    if (!known || this.stopped) return;
    const { usedTokens } = known;
    const before = (known.allowed ??= this.allowedBefore(run.ticketId!));
    // Since a person let it go on it has to take a step first, or one that needs more than the whole
    // limit would never come.
    if (usedTokens <= before || usedTokens + (step?.nextTokens ?? 0) <= before + limitTokens) {
      known.overSince = null;
      return;
    }
    const first = known.overSince === null;
    known.overSince ??= known.steps;
    // Another run of the task can have passed the limit while this agent, whose steps are not known,
    // works. It gets one more look, to finish by itself.
    const now = step
      ? step.between || step.steps - known.overSince >= STEPS_WITHOUT_GAP
      : !first && due && this.runService.isOneShot(run.id);
    if (!now) return;
    try {
      if (await this.runService.pauseAtTokenLimit(run.id, { usedTokens, limitTokens }))
        this.watched.delete(run.id);
    } catch (error) {
      this.log(`pausing run ${run.id} at its token limit failed`, error);
    }
  }

  /**
   * A person makes the run go on (or started it): from here its task may use the whole limit again.
   * Nothing changes while the task has not come to its limit, or for a message to an agent at work.
   */
  async personContinues(runId: string): Promise<void> {
    const run = this.db.select().from(runs).where(eq(runs.id, runId)).get();
    if (!run?.ticketId || run.state === 'working') return;
    const limitTokens = readTokenLimit(this.db, run.projectId).tokens;
    if (limitTokens === null) return;
    const { totalTokens } = await this.usage.ofTicket(run.ticketId);
    // A paused run is still within it, by less than one step.
    if (!isPaused(run) && totalTokens < this.allowedBefore(run.ticketId) + limitTokens) return;
    this.runService.note(runId, 'token_limit_raised', { usedTokens: totalTokens });
    for (const known of this.watched.values()) known.allowed = null;
  }

  /** The same for the task's newest run. */
  async personContinuesTask(ticketId: string): Promise<void> {
    const run = this.db
      .select({ id: runs.id })
      .from(runs)
      .where(eq(runs.ticketId, ticketId))
      .orderBy(desc(runs.createdAt))
      .limit(1)
      .get();
    if (run) await this.personContinues(run.id);
  }

  /** What the task had used when a person last let it go on past its limit. */
  private allowedBefore(ticketId: string): number {
    return this.db
      .select({ payload: runEvents.payload })
      .from(runEvents)
      .innerJoin(runs, eq(runs.id, runEvents.runId))
      .leftJoin(runUsage, eq(runUsage.runId, runs.id))
      .where(
        and(
          // A result that was not kept has left its task; its tokens still count, and so does this.
          or(eq(runs.ticketId, ticketId), eq(runUsage.ticketId, ticketId)),
          eq(runEvents.type, 'token_limit_raised'),
        ),
      )
      .all()
      .reduce((most, { payload }) => {
        const used = (payload as { usedTokens?: unknown } | null)?.usedTokens;
        return typeof used === 'number' ? Math.max(most, used) : most;
      }, 0);
  }
}
