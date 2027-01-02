/**
 * Tokens and cost per task. Each run's figures are kept in a row of their own once it has finished,
 * because a task outlives both its runs (only the newest few of a project stay) and their logs.
 */
import { isLocalModel, type RunBilling, type TicketUsage } from '@emberline/protocol';
import { and, eq, inArray, isNotNull, isNull } from 'drizzle-orm';
import type { Db } from '../db/index.js';
import { removedRuns, runs, runUsage } from '../db/schema.js';
import type { RunService } from '../runs/service.js';
import { turnCost } from './prices.js';
import type { Turn } from './claude-usage.js';
import { RunLogs } from './run-logs.js';
import type { TurnFigure } from './run-turns.js';

/** An agent writes the end of its log around the time it reports that it is done. */
const SETTLE_MS = 3_000;

type RunRow = typeof runs.$inferSelect;
type UsageRow = typeof runUsage.$inferSelect;

/** Who pays for the run. */
export function billingOf(run: Pick<RunRow, 'agent' | 'model' | 'credential'>): RunBilling {
  if (isLocalModel(run.model)) return 'own_server';
  // Aider has no sign-in of its own, whatever an old row says.
  if (run.agent === 'aider') return 'api_key';
  if (run.credential === 'api_key' || run.credential === 'credits') return run.credential;
  return 'sign_in';
}

const totalOf = (
  row: Pick<UsageRow, 'inputTokens' | 'outputTokens' | 'cacheReadTokens' | 'cacheWriteTokens'>,
) => row.inputTokens + row.outputTokens + row.cacheReadTokens + row.cacheWriteTokens;

/** The tokens of a run's turns, and what they cost. */
class TokenSum implements TurnFigure {
  readonly tokens = { input: 0, output: 0, cacheRead: 0, cacheCreation: 0 };
  usd = 0;
  unpriced = 0;

  add = (turn: Turn): void => this.count(turn, 1);
  take = (turn: Turn): void => this.count(turn, -1);

  private count(turn: Turn, sign: 1 | -1): void {
    for (const key of ['input', 'output', 'cacheRead', 'cacheCreation'] as const)
      this.tokens[key] += sign * turn.tokens[key];
    const usd = turnCost(turn);
    if (usd === null) this.unpriced += sign;
    else this.usd += sign * usd;
  }
}

export class TicketUsageService {
  private readonly timers = new Map<string, NodeJS.Timeout>();
  private readonly logs: RunLogs;
  private stopped = false;
  private readonly settleMs: number;
  private readonly log: (message: string, error: unknown) => void;

  constructor(
    private readonly db: Db,
    source: Pick<RunService, 'on'>,
    homeDir: string,
    options: { settleMs?: number; log?: (message: string, error: unknown) => void; logs?: RunLogs } = {},
  ) {
    this.settleMs = options.settleMs ?? SETTLE_MS;
    this.log = options.log ?? (() => undefined);
    this.logs = options.logs ?? new RunLogs(homeDir);
    source.on('removed', (id) => this.logs.forget(id));
    source.on('run', ({ id, ticketId, state }, stateChanged) => {
      // Runs still end while core shuts down, and the database closes before a timer would fire.
      // Its log grows only while its agent works, whatever else changes on a finished run.
      if (this.stopped || !stateChanged || !ticketId || (state !== 'done' && state !== 'failed')) return;
      clearTimeout(this.timers.get(id));
      const timer = setTimeout(() => {
        this.timers.delete(id);
        const row = this.db.select().from(runs).where(eq(runs.id, id)).get();
        if (row) void this.measure(row);
      }, this.settleMs);
      timer.unref();
      this.timers.set(id, timer);
    });
  }

  /** Measures the finished runs from before there were such rows, one by one, while their logs exist. */
  async start(): Promise<void> {
    const open = this.db
      .select({ run: runs })
      .from(runs)
      .leftJoin(runUsage, eq(runUsage.runId, runs.id))
      .where(and(isNotNull(runs.ticketId), inArray(runs.state, ['done', 'failed']), isNull(runUsage.runId)))
      .all();
    for (const { run } of open) {
      if (this.stopped) return;
      await this.measure(run);
    }
  }

  stop(): void {
    this.stopped = true;
    for (const timer of this.timers.values()) clearTimeout(timer);
    this.timers.clear();
    this.logs.clear();
  }

  /** Reads the run's log and stores its figures; what was stored stays when the log is gone or shorter. */
  private async measure(run: RunRow): Promise<void> {
    // A result that was not kept has left its task, and what it used still counts there.
    const ticketId =
      run.ticketId ?? this.db.select().from(runUsage).where(eq(runUsage.runId, run.id)).get()?.ticketId;
    if (!ticketId) return;
    try {
      const used = await this.logs.figure(run, 'tokens', () => new TokenSum());
      if (this.stopped) return;
      const { tokens } = used ?? new TokenSum();
      const billing = billingOf(run);
      const values = {
        ticketId,
        agent: run.agent,
        billing,
        measured: used !== null,
        inputTokens: tokens.input,
        outputTokens: tokens.output,
        cacheReadTokens: tokens.cacheRead,
        cacheWriteTokens: tokens.cacheCreation,
        // One turn without a price makes the sum a wrong one, not a smaller estimate.
        costUsd: billing === 'api_key' && used?.unpriced === 0 ? used.usd : null,
        measuredAt: new Date(),
      };
      const stored = this.db.select().from(runUsage).where(eq(runUsage.runId, run.id)).get();
      if (stored?.measured && totalOf(stored) > totalOf(values)) return;
      this.db
        .insert(runUsage)
        .values({ runId: run.id, ...values })
        .onConflictDoUpdate({ target: runUsage.runId, set: values })
        .run();
    } catch (error) {
      // The task can be deleted while its run's log is read.
      this.log(`reading the tokens of run ${run.id} failed`, error);
    }
  }

  async ofTicket(ticketId: string): Promise<Omit<TicketUsage, 'tokenLimit'>> {
    const current = this.db.select().from(runs).where(eq(runs.ticketId, ticketId)).all();
    const known = new Map(this.rows(ticketId).map((row) => [row.runId, row]));
    for (const run of current) {
      if (run.state === 'queued') continue;
      const row = known.get(run.id);
      const settled = run.endedAt && row && row.measuredAt.getTime() >= run.endedAt.getTime() + this.settleMs;
      if (!settled) await this.measure(run);
    }
    const rows = this.rows(ticketId);
    const measured = rows.filter((row) => row.measured);
    const counted = new Set(rows.map((row) => row.runId));
    const uncounted = [
      ...rows.filter((row) => !row.measured),
      // Cleaned up before figures were kept.
      ...this.db
        .select({ runId: removedRuns.runId, agent: removedRuns.agent })
        .from(removedRuns)
        .where(eq(removedRuns.ticketId, ticketId))
        .all()
        .filter((run) => !counted.has(run.runId)),
    ];
    const missing = new Map<string, number>();
    for (const { agent } of uncounted) missing.set(agent, (missing.get(agent) ?? 0) + 1);
    const priced = rows.filter((row) => row.costUsd !== null);
    const sum = (of: (row: UsageRow) => number) => measured.reduce((total, row) => total + of(row), 0);
    return {
      runs: measured.length,
      totalTokens: sum(totalOf),
      cacheReadTokens: sum((row) => row.cacheReadTokens),
      outputTokens: sum((row) => row.outputTokens),
      uncounted: [...missing].map(([agent, n]) => ({ agent, runs: n })),
      billing: [...new Set(rows.map((row) => row.billing))],
      costUsd: priced.length > 0 ? priced.reduce((total, row) => total + row.costUsd!, 0) : null,
      unpriced: rows.some(
        (row) => (row.billing === 'api_key' || row.billing === 'credits') && row.costUsd === null,
      ),
    };
  }

  private rows(ticketId: string): UsageRow[] {
    return this.db.select().from(runUsage).where(eq(runUsage.ticketId, ticketId)).all();
  }
}
