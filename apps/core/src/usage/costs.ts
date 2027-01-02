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
  type ProjectCosts,
  type RunBilling,
} from '@emberline/protocol';
import { and, eq, gte, inArray, isNotNull, isNull, notInArray, sql } from 'drizzle-orm';
import { wallClockMs, wallClockToInstant } from '../cron/schedule.js';
import { type Db, getSetting, setSetting } from '../db/index.js';
import { readProjectSettings, writeProjectSettings } from '../db/project-settings.js';
import { costs, projects, runs, runUsage, tickets } from '../db/schema.js';
import { runModel } from '../runs/route.js';
import type { RunService } from '../runs/service.js';
import { type CostHold, costHold, holdForCosts, paidPerToken, projectCostHold } from './cost-hold.js';
import { onAnswerCost } from './answer-costs.js';
import type { Turn } from './claude-usage.js';
import { turnCost } from './prices.js';
import { RunLogs } from './run-logs.js';
import { runClock, type TurnFigure } from './run-turns.js';
import type { StepWatch } from './step-watch.js';
import { billingOf } from './ticket-usage.js';

const SETTINGS_KEY = 'costs.limit';
const TOLD_KEY = 'costs.told';
/** In a project's settings. */
const PROJECT_LIMIT_KEY = 'costLimit';
const PROJECT_TOLD_KEY = 'costTold';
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
  /** Whose own limit it is; absent for the one for all work. */
  project?: { id: string; name: string };
}

/** What a person was last told about a limit. */
interface Told {
  month: string;
  limitUsd: number;
  level: number;
}

export interface CostOptions {
  /** Shared with whoever else reads them. */
  logs?: RunLogs;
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

/** The month `count` months before `month`. */
function monthsBefore(month: string, count: number): string {
  const [year, number] = month.split('-').map(Number);
  return new Date(Date.UTC(year!, number! - 1 - count, 1)).toISOString().slice(0, 7);
}

/** When the month after `month` begins there. */
export function monthEnd(month: string, timeZone: string): Date {
  const [year, number] = month.split('-').map(Number);
  // Date.UTC counts months from 0, so this is the first of the next one.
  const wall = Date.UTC(year!, number!, 1);
  // Where the clocks jump over midnight, the month begins an hour later.
  return new Date(wallClockToInstant(wall, timeZone) ?? wallClockToInstant(wall + 3_600_000, timeZone)!);
}

/** `monthOf` for many moments of a few months: asking the calendar each time is what takes long. */
export function monthFinder(timeZone: string): (ms: number) => string {
  const known: { month: string; from: number; to: number }[] = [];
  return (ms) => {
    const found = known.find(({ from, to }) => ms >= from && ms < to);
    if (found) return found.month;
    const month = monthOf(ms, timeZone);
    const same = known.find((each) => each.month === month);
    if (same) same.from = ms;
    else known.push({ month, from: ms, to: monthEnd(month, timeZone).getTime() });
    return month;
  };
}

/** What the turns of a run cost in each month. */
class MonthSums implements TurnFigure {
  readonly months = new Map<string, { turns: number; usd: number; unpriced: number }>();

  constructor(
    private readonly from: number,
    private readonly priced: boolean,
    private readonly monthAt: (ms: number) => string,
  ) {}

  add = (turn: Turn): void => this.count(turn, 1);
  take = (turn: Turn): void => this.count(turn, -1);

  private count(turn: Turn, sign: 1 | -1): void {
    if (turn.ts < this.from) return;
    const month = this.monthAt(turn.ts);
    const sum = this.months.get(month) ?? { turns: 0, usd: 0, unpriced: 0 };
    this.months.set(month, sum);
    const usd = this.priced ? turnCost(turn) : null;
    sum.turns += sign;
    if (usd === null) sum.unpriced += sign;
    else sum.usd += sign * usd;
  }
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
  private readonly logs: RunLogs;
  private readonly watched = new Map<string, Watched>();
  private readonly stopAnswers: () => void;
  private timer: NodeJS.Timeout | undefined;
  private checking = false;
  private stopped = false;
  private limitUsd: number | null;
  /** The projects with a limit of their own. */
  private readonly projectLimits = new Map<string, number>();
  private readonly now: () => number;
  private readonly log: (message: string, error: unknown) => void;

  constructor(
    private readonly db: Db,
    private readonly runService: RunService,
    homeDir: string,
    private readonly steps: Pick<StepWatch, 'look' | 'keep'>,
    private readonly options: CostOptions,
  ) {
    this.now = options.now ?? Date.now;
    this.log = options.log ?? (() => undefined);
    const stored = CostLimitSettingsSchema.safeParse(getSetting(db, SETTINGS_KEY));
    this.limitUsd = stored.success ? stored.data.limitUsd : null;
    for (const { id } of db.select({ id: projects.id }).from(projects).all()) {
      const own = CostLimitSettingsSchema.safeParse(readProjectSettings(db, id)[PROJECT_LIMIT_KEY]);
      if (own.success && own.data.limitUsd !== null) this.projectLimits.set(id, own.data.limitUsd);
    }
    this.logs = options.logs ?? new RunLogs(homeDir);
    runService.on('removed', (id) => this.logs.forget(id));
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

  setProjectLimit(projectId: string, settings: CostLimitSettings): void {
    writeProjectSettings(this.db, projectId, { [PROJECT_LIMIT_KEY]: settings });
    if (settings.limitUsd === null) this.projectLimits.delete(projectId);
    else this.projectLimits.set(projectId, settings.limitUsd);
    this.refresh({ quietly: true });
  }

  /** The project's part of the month so far. */
  async ofProject(projectId: string): Promise<ProjectCosts> {
    const { month, resetsAt, reached, projects: all } = await this.current();
    const mine = all.find((row) => row.projectId === projectId);
    return {
      month,
      resetsAt,
      limitUsd: this.projectLimits.get(projectId) ?? null,
      paidUsd: mine?.paidUsd ?? 0,
      planUsd: mine?.planUsd ?? 0,
      reached: reached || projectCostHold(this.db, projectId) !== null,
    };
  }

  /** The month by project, and what belongs to none that is there. */
  private byProject(month: string): Pick<MonthlyCosts, 'projects' | 'elsewhere'> {
    const sums = this.db
      .select({
        projectId: projects.id,
        name: projects.name,
        paidUsd: sql<number>`sum(case when ${costs.billing} = 'api_key' then ${costs.usd} else 0 end)`,
        planUsd: sql<number>`sum(case when ${costs.billing} = 'sign_in' then ${costs.usd} else 0 end)`,
      })
      .from(costs)
      .leftJoin(projects, eq(projects.id, costs.projectId))
      .where(eq(costs.month, month))
      .groupBy(projects.id)
      .all();
    const names = this.db.select({ id: projects.id, name: projects.name }).from(projects).all();
    const rows = names.flatMap(({ id, name }) => {
      const sum = sums.find((row) => row.projectId === id);
      const limitUsd = this.projectLimits.get(id) ?? null;
      const { paidUsd = 0, planUsd = 0 } = sum ?? {};
      if (paidUsd + planUsd === 0 && limitUsd === null) return [];
      return [
        { projectId: id, name, paidUsd, planUsd, limitUsd, reached: projectCostHold(this.db, id) !== null },
      ];
    });
    const rest = sums.find((row) => row.projectId === null);
    return {
      projects: rows.sort((a, b) => b.paidUsd - a.paidUsd || b.planUsd - a.planUsd),
      elsewhere: { paidUsd: rest?.paidUsd ?? 0, planUsd: rest?.planUsd ?? 0 },
    };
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
      .where(gte(costs.month, monthsBefore(month, EARLIER_MONTHS)))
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
      ...this.byProject(month),
      unpriced: mine.filter((row) => row.unpriced).map((row) => row.agent),
      earlier: before
        .map((m) => ({ month: m, ...total(sums.filter((row) => row.month === m)) }))
        .filter((row) => worth(row) > 0)
        .slice(0, EARLIER_MONTHS),
    };
  }

  /** Counts the paid runs at work, and pauses them once the limit is reached. Idle without a limit. */
  async check(): Promise<void> {
    if (this.checking || this.stopped || (this.limitUsd === null && this.projectLimits.size === 0)) return;
    this.checking = true;
    try {
      const working = this.db
        .select()
        .from(runs)
        .where(and(eq(runs.state, 'working'), isNull(runs.endedAt)))
        .all()
        .filter(
          (run) =>
            (this.limitUsd !== null || this.projectLimits.has(run.projectId)) &&
            paidPerToken({ ...run, model: runModel(run) }),
        );
      const ids = new Set(working.map((run) => run.id));
      for (const id of this.watched.keys()) if (!ids.has(id)) this.watched.delete(id);
      this.steps.keep('costs', ids);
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
    if (!costHold(this.db, run.projectId)) {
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

  /** Whether a limit is reached now; tells the scheduler, and the person once. */
  private refresh({ quietly = false } = {}): void {
    if (this.stopped) return;
    const month = this.month();
    const paid = this.db
      .select({
        projectId: costs.projectId,
        usd: sql<number>`sum(${costs.usd})`,
      })
      .from(costs)
      .where(and(eq(costs.month, month), eq(costs.billing, 'api_key')))
      .groupBy(costs.projectId)
      .all();
    const { limitUsd } = this;
    const paidUsd = paid.reduce((sum, row) => sum + row.usd, 0);
    const hold = { since: new Date(this.now()), until: monthEnd(month, this.options.timeZone) };
    const reached = limitUsd !== null && paidUsd >= limitUsd;

    const own = this.projectLimits.size === 0 ? [] : this.limitedProjects();
    const projectHolds = new Map<string, CostHold>();
    const news = own.map(({ id, name, limitUsd }) => {
      const spent = paid.find((row) => row.projectId === id)?.usd ?? 0;
      if (spent >= limitUsd) projectHolds.set(id, hold);
      return { project: { id, name }, paidUsd: spent, limitUsd };
    });
    if (holdForCosts(this.db, reached ? hold : null, projectHolds)) this.options.changed?.();

    if (limitUsd !== null)
      this.tellOnce({ month, paidUsd, limitUsd }, quietly, {
        read: () => getSetting(this.db, TOLD_KEY),
        write: (told) => setSetting(this.db, TOLD_KEY, told),
      });
    for (const { project, ...spent } of news)
      this.tellOnce({ month, ...spent, project }, quietly, {
        read: () => readProjectSettings(this.db, project.id)[PROJECT_TOLD_KEY] as Told | undefined,
        write: (told) => writeProjectSettings(this.db, project.id, { [PROJECT_TOLD_KEY]: told }),
      });
  }

  /** The projects with a limit that are still there. */
  private limitedProjects(): { id: string; name: string; limitUsd: number }[] {
    return this.db
      .select({ id: projects.id, name: projects.name })
      .from(projects)
      .where(inArray(projects.id, [...this.projectLimits.keys()]))
      .all()
      .map((project) => ({ ...project, limitUsd: this.projectLimits.get(project.id)! }));
  }

  /** Once when a limit is near and once when it is reached, for each month and limit. */
  private tellOnce(
    news: Omit<CostNews, 'kind'>,
    quietly: boolean,
    told: { read: () => Told | null | undefined; write: (told: Told) => void },
  ): void {
    const { month, paidUsd, limitUsd } = news;
    const level = paidUsd >= limitUsd ? 2 : paidUsd >= limitUsd * COST_LIMIT_NEAR ? 1 : 0;
    if (level === 0) return;
    const before = told.read();
    const heard = before?.month === month && before.limitUsd === limitUsd ? before.level : 0;
    if (level <= heard) return;
    told.write({ month, limitUsd, level });
    if (!quietly) this.options.tell?.({ ...news, kind: level === 2 ? 'reached' : 'near' });
  }

  /** Reads the run's log and stores what each month cost; what was stored stays when the log says less. */
  private async measure(run: RunRow): Promise<void> {
    const billing = billingOf({ ...run, model: runModel(run) });
    if (billing === 'own_server' || run.state === 'queued') return;
    try {
      const now = this.now();
      const { from } = runClock(run, now);
      // A run that branched off another one has that one's turns in its log too.
      const priced = billing !== 'credits';
      const sums = await this.logs.figure(
        run,
        `months:${priced}`,
        () => new MonthSums(from, priced, monthFinder(this.options.timeZone)),
        now,
      );
      if (this.stopped) return;
      const months = [...(sums?.months ?? [])]
        .filter(([, sum]) => sum.turns > 0)
        .map(([month, sum]): [string, { usd: number; unpriced: boolean }] => [
          month,
          { usd: sum.usd, unpriced: sum.unpriced > 0 },
        ]);
      const counted = months.length > 0;
      // One that never got to work cost nothing; Aider's log has no counts, however it ended.
      if (!counted && (run.state === 'done' || (run.agent === 'aider' && run.endedAt)))
        months.push([
          monthOf((run.endedAt ?? run.stateChangedAt).getTime(), this.options.timeZone),
          { usd: 0, unpriced: true },
        ]);
      const updatedAt = new Date(now);
      for (const [month, sum] of months)
        this.db
          .insert(costs)
          .values({
            source: run.id,
            projectId: run.projectId,
            month,
            agent: run.agent,
            billing,
            ...sum,
            updatedAt,
          })
          .onConflictDoUpdate({
            target: [costs.source, costs.month, costs.agent, costs.billing],
            set: {
              usd: sql`max(${costs.usd}, excluded.usd)`,
              // A log that is gone says nothing against what was read from it.
              unpriced: counted ? sum.unpriced : sql`${costs.unpriced}`,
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
        .select({ usage: runUsage, projectId: tickets.projectId })
        .from(runUsage)
        .innerJoin(tickets, eq(tickets.id, runUsage.ticketId))
        .leftJoin(costs, eq(costs.source, runUsage.runId))
        .where(and(isNotNull(runUsage.costUsd), eq(runUsage.billing, 'api_key'), isNull(costs.source)))
        .all()
        .filter(({ usage }) => monthOf(usage.measuredAt.getTime(), this.options.timeZone) === month);
      for (const { usage, projectId } of kept)
        this.db
          .insert(costs)
          .values({
            source: usage.runId,
            projectId,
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
