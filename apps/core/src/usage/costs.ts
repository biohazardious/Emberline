/**
 * What the agents cost in a calendar month, and the limit on it. Costs are estimated from list prices,
 * turn by turn, so that a run across midnight counts in both of its months. What is billed per token
 * counts toward the limit; for work that a plan covers, the same figure only says what it is worth.
 * At the limit, work on an API key waits like at a usage limit (scheduler/service.ts): runs at work
 * pause between two steps, and everything goes on by itself in the next month or under a higher limit.
 */
import {
  type AgentId,
  COST_LIMIT_NEAR,
  type CostLimitSettings,
  CostLimitSettings as CostLimitSettingsSchema,
  type MonthlyCosts,
  type RunBilling,
} from '@emberline/protocol';
import { and, eq, isNotNull, isNull, notInArray, sql } from 'drizzle-orm';
import { wallClockMs, wallClockToInstant } from '../cron/schedule.js';
import { type Db, getSetting, setSetting } from '../db/index.js';
import { costs, runs, runUsage } from '../db/schema.js';
import { runModel } from '../runs/route.js';
import type { RunService } from '../runs/service.js';
import { costHold, holdForCosts, paidPerToken } from './cost-hold.js';
import { onAnswerCost } from './answer-costs.js';
import type { TurnLogs } from './claude-usage.js';
import { turnCost } from './prices.js';
import { runClock, runTurns } from './run-turns.js';
import type { StepWatch } from './step-watch.js';
import { billingOf } from './ticket-usage.js';

const SETTINGS_KEY = 'costs.limit';
const TOLD_KEY = 'costs.told';
const ANSWERS = 'answers';
const CHECK_MS = 500;
/** A run whose steps are not in a log core can read is only looked at this often. */
const UNREAD_CHECK_MS = 15_000;
/** Steps after which a run is paused inside one: with subagents at work, there may be no gap. */
const STEPS_WITHOUT_GAP = 2;
/** An agent writes the end of its log around the time it reports that it is done. */
const SETTLE_MS = 3_000;
const EARLIER_MONTHS = 6;

type RunRow = typeof runs.$inferSelect;

export interface CostNews {
  kind: 'near' | 'reached';
  month: string;
  paidUsd: number;
  limitUsd: number;
}

export interface CostOptions {
  timeZone: string;
  /** The limit was reached, or is not any more. */
  changed?: () => void;
  tell?: (news: CostNews) => void;
  log?: (message: string, error: unknown) => void;
  now?: () => number;
  settleMs?: number;
}

/** The month of a time in `timeZone`, as YYYY-MM. */
export const monthOf = (ms: number, timeZone: string): string =>
  new Date(wallClockMs(ms, timeZone)).toISOString().slice(0, 7);

/** When the month after `month` begins there. */
export function monthEnd(month: string, timeZone: string): Date {
  const [year, number] = month.split('-').map(Number);
  // Date.UTC counts months from 0, so this is the first of the next one.
  const wall = Date.UTC(year!, number!, 1);
  // Where the clocks jump over midnight, the month begins an hour later.
  return new Date(wallClockToInstant(wall, timeZone) ?? wallClockToInstant(wall + 3_600_000, timeZone)!);
}

/** What is known of a paid run at work. */
interface Watched {
  steps: number;
  countedAt: number;
  /** The steps it had when the limit was reached; null before. */
  overSince: number | null;
}

export class CostService {
  private readonly timers = new Map<string, NodeJS.Timeout>();
  private readonly logs = new Map<string, TurnLogs>();
  private readonly watched = new Map<string, Watched>();
  private readonly stopAnswers: () => void;
  private timer: NodeJS.Timeout | undefined;
  private checking = false;
  private stopped = false;
  private limitUsd: number | null;
  private readonly now: () => number;
  private readonly log: (message: string, error: unknown) => void;

  constructor(
    private readonly db: Db,
    private readonly runService: RunService,
    private readonly homeDir: string,
    private readonly steps: Pick<StepWatch, 'look' | 'keep'>,
    private readonly options: CostOptions,
  ) {
    this.now = options.now ?? Date.now;
    this.log = options.log ?? (() => undefined);
    const stored = CostLimitSettingsSchema.safeParse(getSetting(db, SETTINGS_KEY));
    this.limitUsd = stored.success ? stored.data.limitUsd : null;
    runService.on('removed', (id) => this.logs.delete(id));
    runService.on('run', ({ id, state }, stateChanged) => {
      // Runs still end while core shuts down, and the database closes before a timer would fire.
      if (this.stopped || !stateChanged || ['queued', 'starting', 'working'].includes(state)) return;
      clearTimeout(this.timers.get(id));
      const timer = setTimeout(() => {
        this.timers.delete(id);
        const row = this.db.select().from(runs).where(eq(runs.id, id)).get();
        if (row) void this.measure(row).then(() => this.refresh());
      }, options.settleMs ?? SETTLE_MS);
      timer.unref();
      this.timers.set(id, timer);
    });
    this.stopAnswers = onAnswerCost((agent, billing, usd) => this.addAnswer(agent, billing, usd));
    // Before anything starts: the limit may have been reached before a restart.
    this.refresh();
  }

  start(): void {
    this.timer = setInterval(() => void this.check(), CHECK_MS);
    this.timer.unref();
    void this.catchUp();
  }

  stop(): void {
    this.stopped = true;
    clearInterval(this.timer);
    for (const timer of this.timers.values()) clearTimeout(timer);
    this.timers.clear();
    this.logs.clear();
    this.watched.clear();
    this.stopAnswers();
  }

  limit(): CostLimitSettings {
    return { limitUsd: this.limitUsd };
  }

  setLimit(settings: CostLimitSettings): void {
    setSetting(this.db, SETTINGS_KEY, settings);
    this.limitUsd = settings.limitUsd;
    // Who sets it sees where the month stands, and needs no message about it.
    this.refresh({ quietly: true });
  }

  /** The month so far, with the runs at work counted up to their last step. */
  async current(): Promise<MonthlyCosts> {
    const open = this.db
      .select()
      .from(runs)
      .where(and(eq(runs.state, 'working'), isNull(runs.endedAt)))
      .all();
    for (const run of open) await this.measure(run);
    if (open.length > 0) this.refresh();

    const month = this.month();
    const sums = this.db
      .select({
        month: costs.month,
        agent: costs.agent,
        paidUsd: sql<number>`sum(case when ${costs.billing} = 'api_key' then ${costs.usd} else 0 end)`,
        planUsd: sql<number>`sum(case when ${costs.billing} = 'sign_in' then ${costs.usd} else 0 end)`,
        unpriced: sql<number>`max(${costs.unpriced} and ${costs.billing} in ('api_key', 'credits'))`,
      })
      .from(costs)
      .groupBy(costs.month, costs.agent)
      .all();
    const total = (rows: typeof sums) => ({
      paidUsd: rows.reduce((sum, row) => sum + row.paidUsd, 0),
      planUsd: rows.reduce((sum, row) => sum + row.planUsd, 0),
    });
    const worth = (row: { paidUsd: number; planUsd: number }) => row.paidUsd + row.planUsd;
    const mine = sums.filter((row) => row.month === month);
    const before = [...new Set(sums.map((row) => row.month))]
      .filter((m) => m < month)
      .sort((a, b) => b.localeCompare(a));
    return {
      month,
      resetsAt: monthEnd(month, this.options.timeZone).toISOString(),
      limitUsd: this.limitUsd,
      reached: costHold(this.db) !== null,
      ...total(mine),
      agents: mine
        .filter((row) => worth(row) > 0)
        .sort((a, b) => b.paidUsd - a.paidUsd || b.planUsd - a.planUsd)
        .map(({ agent, paidUsd, planUsd }) => ({ agent, paidUsd, planUsd })),
      unpriced: mine.filter((row) => row.unpriced).map((row) => row.agent),
      earlier: before
        .map((m) => ({ month: m, ...total(sums.filter((row) => row.month === m)) }))
        .filter((row) => worth(row) > 0)
        .slice(0, EARLIER_MONTHS),
    };
  }

  /** Counts the paid runs at work, and pauses them once the limit is reached. Idle without a limit. */
  async check(): Promise<void> {
    if (this.checking || this.stopped || this.limitUsd === null) return;
    this.checking = true;
    try {
      const working = this.db
        .select()
        .from(runs)
        .where(and(eq(runs.state, 'working'), isNull(runs.endedAt)))
        .all()
        .filter((run) => paidPerToken({ ...run, model: runModel(run) }));
      const ids = new Set(working.map((run) => run.id));
      for (const id of this.watched.keys()) if (!ids.has(id)) this.watched.delete(id);
      this.steps.keep(ids);
      for (const run of working) {
        await this.checkRun(run);
        if (this.stopped) return;
      }
    } catch (error) {
      this.log('checking the monthly cost limit failed', error);
    } finally {
      this.checking = false;
    }
  }

  private async checkRun(run: RunRow): Promise<void> {
    const step = await this.steps.look(run);
    const before = this.watched.get(run.id);
    const due = step
      ? before?.steps !== step.steps
      : !before || this.now() - before.countedAt >= UNREAD_CHECK_MS;
    if (due) {
      await this.measure(run);
      this.refresh();
    }
    const known: Watched = due
      ? { steps: step?.steps ?? 0, countedAt: this.now(), overSince: before?.overSince ?? null }
      : before!;
    this.watched.set(run.id, known);
    if (this.stopped) return;
    if (!costHold(this.db)) {
      known.overSince = null;
      return;
    }
    const first = known.overSince === null;
    known.overSince ??= known.steps;
    // An agent whose steps are not known gets one more look, to finish by itself.
    const now = step
      ? step.between || step.steps - known.overSince >= STEPS_WITHOUT_GAP
      : !first && due && this.runService.isOneShot(run.id);
    if (!now) return;
    try {
      if (await this.runService.pauseAtCostLimit(run.id)) this.watched.delete(run.id);
    } catch (error) {
      this.log(`pausing run ${run.id} at the monthly cost limit failed`, error);
    }
  }

  private month(): string {
    return monthOf(this.now(), this.options.timeZone);
  }

  /** Whether the limit is reached now; tells the scheduler, and the person once. */
  private refresh({ quietly = false } = {}): void {
    if (this.stopped) return;
    const month = this.month();
    const paidUsd =
      this.db
        .select({ usd: sql<number | null>`sum(${costs.usd})` })
        .from(costs)
        .where(and(eq(costs.month, month), eq(costs.billing, 'api_key')))
        .get()?.usd ?? 0;
    const { limitUsd } = this;
    const reached = limitUsd !== null && paidUsd >= limitUsd;
    const hold = reached
      ? { since: new Date(this.now()), until: monthEnd(month, this.options.timeZone) }
      : null;
    if (holdForCosts(this.db, hold)) this.options.changed?.();
    if (limitUsd === null) return;
    const level = reached ? 2 : paidUsd >= limitUsd * COST_LIMIT_NEAR ? 1 : 0;
    const told = getSetting<{ month: string; limitUsd: number; level: number }>(this.db, TOLD_KEY);
    const heard = told?.month === month && told.limitUsd === limitUsd ? told.level : 0;
    if (level <= heard) return;
    setSetting(this.db, TOLD_KEY, { month, limitUsd, level });
    if (!quietly) this.options.tell?.({ kind: reached ? 'reached' : 'near', month, paidUsd, limitUsd });
  }

  /** Reads the run's log and stores what each month cost; what was stored stays when the log says less. */
  private async measure(run: RunRow): Promise<void> {
    const billing = billingOf({ ...run, model: runModel(run) });
    if (billing === 'own_server' || run.state === 'queued') return;
    try {
      const logs: TurnLogs = this.logs.get(run.id) ?? new Map();
      if (run.state === 'working') this.logs.set(run.id, logs);
      else this.logs.delete(run.id);
      const now = this.now();
      const { from } = runClock(run, now);
      // A run that branched off another one has that one's turns in its log too.
      const turns = (await runTurns(this.homeDir, run, now, logs))?.filter((turn) => turn.ts >= from);
      if (this.stopped) return;
      const months = new Map<string, { usd: number; unpriced: boolean }>();
      const add = (at: number, usd: number | null) => {
        const month = monthOf(at, this.options.timeZone);
        const sum = months.get(month) ?? { usd: 0, unpriced: false };
        months.set(month, { usd: sum.usd + (usd ?? 0), unpriced: sum.unpriced || usd === null });
      };
      for (const turn of turns ?? []) add(turn.ts, billing === 'credits' ? null : turnCost(turn));
      // One that never got to work cost nothing; Aider's log has no counts, however it ended.
      if (!turns?.length && (run.state === 'done' || (run.agent === 'aider' && run.endedAt)))
        add((run.endedAt ?? run.stateChangedAt).getTime(), null);
      const updatedAt = new Date(now);
      for (const [month, sum] of months)
        this.db
          .insert(costs)
          .values({ source: run.id, month, agent: run.agent, billing, ...sum, updatedAt })
          .onConflictDoUpdate({
            target: [costs.source, costs.month, costs.agent, costs.billing],
            set: {
              usd: sql`max(${costs.usd}, excluded.usd)`,
              // A log that is gone says nothing against what was read from it.
              unpriced: turns?.length ? sum.unpriced : sql`${costs.unpriced}`,
              updatedAt,
            },
          })
          .run();
    } catch (error) {
      this.log(`reading the cost of run ${run.id} failed`, error);
    }
  }

  private addAnswer(agent: AgentId, billing: RunBilling, usd: number | null): void {
    try {
      const values = {
        source: ANSWERS,
        month: this.month(),
        agent,
        billing,
        usd: usd ?? 0,
        unpriced: usd === null,
        updatedAt: new Date(this.now()),
      };
      this.db
        .insert(costs)
        .values(values)
        .onConflictDoUpdate({
          target: [costs.source, costs.month, costs.agent, costs.billing],
          set: {
            usd: sql`${costs.usd} + excluded.usd`,
            unpriced: sql`${costs.unpriced} or excluded.unpriced`,
            updatedAt: values.updatedAt,
          },
        })
        .run();
      this.refresh();
    } catch (error) {
      // A cost is never worth losing the answer for.
      this.log('counting the cost of an answer failed', error);
    }
  }

  /** What was not counted while core was away, or before this month's costs were kept at all. */
  private async catchUp(): Promise<void> {
    try {
      const month = this.month();
      const since = this.db
        .select({ run: runs, updatedAt: sql<number | null>`max(${costs.updatedAt})` })
        .from(runs)
        .leftJoin(costs, eq(costs.source, runs.id))
        .where(notInArray(runs.state, ['queued', 'starting']))
        .groupBy(runs.id)
        .all()
        .filter(
          ({ run, updatedAt }) =>
            (updatedAt === null || updatedAt < run.stateChangedAt.getTime()) &&
            monthOf(run.stateChangedAt.getTime(), this.options.timeZone) === month,
        );
      for (const { run } of since) {
        if (this.stopped) return;
        await this.measure(run);
      }
      if (this.stopped) return;
      // Runs that were removed since: their task still knows what they cost.
      const kept = this.db
        .select({ usage: runUsage })
        .from(runUsage)
        .leftJoin(costs, eq(costs.source, runUsage.runId))
        .where(and(isNotNull(runUsage.costUsd), eq(runUsage.billing, 'api_key'), isNull(costs.source)))
        .all()
        .filter(({ usage }) => monthOf(usage.measuredAt.getTime(), this.options.timeZone) === month);
      for (const { usage } of kept)
        this.db
          .insert(costs)
          .values({
            source: usage.runId,
            month,
            agent: usage.agent,
            billing: usage.billing,
            usd: usage.costUsd!,
            unpriced: false,
            updatedAt: usage.measuredAt,
          })
          .onConflictDoNothing()
          .run();
      this.refresh();
    } catch (error) {
      this.log('counting what this month cost so far failed', error);
    }
  }
}
