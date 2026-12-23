/**
 * The token limit per task: while an agent works on a task, core counts what all runs of the task
 * used, and pauses the run once that passes the project's limit. A person who goes on allows the task
 * as many tokens again.
 */
import { type Run, TokenLimitSettings } from '@emberline/protocol';
import { and, desc, eq, isNotNull, isNull, or } from 'drizzle-orm';
import type { Db } from '../db/index.js';
import { readProjectSettings, writeProjectSettings } from '../db/project-settings.js';
import { runEvents, runs, runUsage } from '../db/schema.js';
import type { RunService } from '../runs/service.js';
import type { TicketUsageService } from './ticket-usage.js';

const SETTINGS_KEY = 'tokenLimit';
const CHECK_MS = 15_000;
/** The agent logs a step's result just after it reported the step. */
const STEP_LOGGED_MS = 1_000;

export function readTokenLimit(db: Db, projectId: string): TokenLimitSettings {
  const parsed = TokenLimitSettings.safeParse(readProjectSettings(db, projectId)[SETTINGS_KEY]);
  return parsed.success ? parsed.data : { tokens: null };
}

export function writeTokenLimit(db: Db, projectId: string, settings: TokenLimitSettings): void {
  writeProjectSettings(db, projectId, { [SETTINGS_KEY]: settings });
}

export class TokenLimitService {
  /** Runs over the limit that wait for the end of a step, with what their task used. */
  private readonly over = new Map<string, { usedTokens: number; limitTokens: number }>();
  private readonly pausing = new Map<string, NodeJS.Timeout>();
  private timer: NodeJS.Timeout | undefined;
  private checking = false;
  private stopped = false;
  private readonly stepLoggedMs: number;
  private readonly log: (message: string, error: unknown) => void;

  constructor(
    private readonly db: Db,
    private readonly runService: RunService,
    private readonly usage: Pick<TicketUsageService, 'ofTicket'>,
    options: { stepLoggedMs?: number; log?: (message: string, error: unknown) => void } = {},
  ) {
    this.stepLoggedMs = options.stepLoggedMs ?? STEP_LOGGED_MS;
    this.log = options.log ?? (() => undefined);
    runService.on('run', (run) => this.follow(run));
  }

  start(): void {
    this.timer = setInterval(() => void this.check(), CHECK_MS);
    this.timer.unref();
  }

  stop(): void {
    this.stopped = true;
    clearInterval(this.timer);
    for (const timer of this.pausing.values()) clearTimeout(timer);
    this.pausing.clear();
    this.over.clear();
  }

  /** Counts the tasks being worked on, and pauses the runs of those over their limit. */
  async check(): Promise<void> {
    if (this.checking || this.stopped) return;
    this.checking = true;
    try {
      const working = this.db
        .select({ id: runs.id, projectId: runs.projectId, ticketId: runs.ticketId })
        .from(runs)
        .where(and(eq(runs.state, 'working'), isNotNull(runs.ticketId), isNull(runs.endedAt)))
        .all();
      for (const { id, projectId, ticketId } of working) {
        const limitTokens = readTokenLimit(this.db, projectId).tokens;
        const usedTokens = limitTokens === null ? 0 : (await this.usage.ofTicket(ticketId!)).totalTokens;
        if (this.stopped) return;
        if (limitTokens === null || usedTokens < this.allowedBefore(ticketId!) + limitTokens) {
          this.over.delete(id);
          continue;
        }
        const waited = this.over.has(id);
        this.over.set(id, { usedTokens, limitTokens });
        // Claude Code reports every step, and its turn ends in one. The other agents report only some.
        if (waited && this.runService.isOneShot(id)) await this.pause(id);
      }
    } catch (error) {
      this.log('checking the token limit failed', error);
    } finally {
      this.checking = false;
    }
  }

  /**
   * A person makes the run go on (or started it): from here its task may use the whole limit again.
   * Nothing changes while the task is within its limit, or for a message to an agent at work.
   */
  async personContinues(runId: string): Promise<void> {
    const run = this.db.select().from(runs).where(eq(runs.id, runId)).get();
    if (!run?.ticketId || run.state === 'working') return;
    const limitTokens = readTokenLimit(this.db, run.projectId).tokens;
    if (limitTokens === null) return;
    const { totalTokens } = await this.usage.ofTicket(run.ticketId);
    if (totalTokens < this.allowedBefore(run.ticketId) + limitTokens) return;
    this.runService.note(runId, 'token_limit_raised', { usedTokens: totalTokens });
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

  private follow(run: Run): void {
    if (!this.over.has(run.id)) return;
    if (run.state !== 'working') {
      this.over.delete(run.id);
      return;
    }
    if (run.lastEvent !== 'PostToolUse' || this.pausing.has(run.id)) return;
    const timer = setTimeout(() => {
      this.pausing.delete(run.id);
      void this.pause(run.id);
    }, this.stepLoggedMs);
    timer.unref();
    this.pausing.set(run.id, timer);
  }

  private async pause(id: string): Promise<void> {
    const pause = this.over.get(id);
    if (!pause) return;
    try {
      if (await this.runService.pauseAtTokenLimit(id, pause)) this.over.delete(id);
    } catch (error) {
      this.log(`pausing run ${id} at its token limit failed`, error);
    }
  }
}
