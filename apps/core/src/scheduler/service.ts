import { randomUUID } from 'node:crypto';
import { EventEmitter } from 'node:events';
import { existsSync } from 'node:fs';
import type { RateLimitInfo } from '@emberline/adapter-sdk';
import {
  type AgentId,
  type CreateRunBody,
  type DiskStatus,
  ENDPOINT_LANE,
  isKnownAgent,
  isLocalModel,
  type Lane,
  laneCovers,
  laneOf,
  MAX_HANDOFFS,
  parseLocalModel,
  PROVIDER_RUNTIME,
  type QuotaWindow,
  type ResetSource,
  type Route,
  type Run,
  type SchedulerState,
  sameRoute,
  type UpdateSchedulerBody,
  UpdateSchedulerBody as UpdateSchedulerBodySchema,
} from '@emberline/protocol';
import { and, asc, desc, eq, gte, inArray, isNull, lte, or, sql } from 'drizzle-orm';
import type { CoreConfig } from '../config.js';
import { LAST_RESTORE_KEY } from '../backups/files.js';
import { type Db, getSetting, setSetting } from '../db/index.js';
import { quotaWindows, runs, settings, tickets } from '../db/schema.js';
import { HttpError } from '../errors.js';
import { withLocalModel } from '../endpoints/local-only.js';
import { probeEndpoint, unreachableReason } from '../endpoints/probe.js';
import { endpointBusy, endpointRow, HOLDS_A_SLOT } from '../endpoints/store.js';
import { getFactorySettings, getQuotaPolicy, routeUsable } from '../factory/settings.js';
import { signInOf, watchSignIns } from '../factory/sign-in-watch.js';
import type { PtydBridge } from '../ptyd-bridge.js';
import { runAdapter } from '../runs/providers.js';
import { providerListRead } from '../models/catalog.js';
import { stoppedWithoutSignIn } from '../runs/cut-off.js';
import { cliModelOf, currentRoute, routeName, runRoutes } from '../runs/route.js';
import type { RunOrigin, RunService } from '../runs/service.js';
import { onKnownAgent } from '../tickets/columns.js';
import { costHold, PAID_AGENTS, refuseAtCostLimit } from '../usage/cost-hold.js';
import { holdForDisk, newTasksWaitForDisk, waitsForDisk } from './disk-hold.js';
import { readFinishing, writeFinishing } from './finishing.js';
import { MAX_TIMER_MS, nextWakeAt } from './next-wake.js';

type WindowRow = typeof quotaWindows.$inferSelect;

export interface SchedulerOptions {
  /** Next attempt when the reset time is unknown (docs/DESIGN.md §3.5: 15 min). */
  probeMs: number;
  /** Random delay added after the reset time, so we don't hit the limit edge. */
  jitterMinMs: number;
  jitterMaxMs: number;
  /** A limit hit this soon after resuming re-opens the same window instead of a new one. */
  reopenWithinMs: number;
  tickMs: number;
  /** Wait before reading the screen after a limit hook, so the banner has been rendered. */
  screenSettleMs: number;
  /** No agent worked for this long: a finished run's checks or merge would have begun by then. */
  quietMs: number;
  /** Asks whether a model server answers, before a run starts on it. */
  probe: typeof probeEndpoint;
  /** Whether an agent's CLI is on the runner. */
  installed: (agent: AgentId) => boolean;
  /** The server's disk, when it has little room. */
  disk: () => Promise<DiskStatus | null>;
}

export const DEFAULT_SCHEDULER_OPTIONS: SchedulerOptions = {
  probeMs: 15 * 60_000,
  jitterMinMs: 30_000,
  jitterMaxMs: 120_000,
  reopenWithinMs: 5 * 60_000,
  tickMs: 5_000,
  screenSettleMs: 1_500,
  quietMs: 10_000,
  probe: probeEndpoint,
  installed: () => true,
  disk: () => Promise.resolve(null),
};

/** A model server that answered is not asked again for this long. */
const SERVER_ANSWERED_MS = 60_000;
/** One that does not answer is asked again after this long, and later as long as it has been away. */
const SERVER_RETRY_MIN_MS = 30_000;
const SERVER_RETRY_MAX_MS = 15 * 60_000;

/** A run that stopped without a sign-in longer ago is not started again by itself. */
const SIGN_IN_WAIT_MS = 7 * 24 * 60 * 60_000;

const MAX_CONCURRENCY_KEY = 'scheduler.maxConcurrentRuns';

/** Runs a person may hand to another route: stuck on a limit, failed, or waiting for an answer. */
const MANUAL_HANDOFF_STATES: ReadonlySet<string> = new Set(['rate_limited', 'failed', 'waiting_input']);
/** How a run ends when its agent could not do the work; a person's stop or an unanswered prompt is not one. */
const AGENT_FAILURES: ReadonlySet<string> = new Set([
  'agent_not_signed_in',
  'agent_stuck',
  'local_model_refused',
  'process_exited',
  'spawn_failed',
]);
const DEFAULT_MAX_CONCURRENCY = 2;

const toWindow = (row: WindowRow): QuotaWindow => ({
  id: row.id,
  agent: row.agent,
  credential: row.credential,
  pool: row.pool,
  exhaustedAt: row.exhaustedAt.toISOString(),
  resetsAt: row.resetsAt?.toISOString() ?? null,
  resumeAt: row.resumeAt.toISOString(),
  resetSource: row.source as ResetSource,
  message: row.message,
  resumedAt: row.resumedAt?.toISOString() ?? null,
});

interface SchedulerEvents {
  state: [state: SchedulerState];
  /** These sign-ins ({@link signInOf}) are new or work again since the given times (ms). */
  signedIn: [since: ReadonlyMap<string, number>];
  /** The last agent is done, while nothing new starts. */
  quiet: [finishing: NonNullable<SchedulerState['finishing']>];
}

/**
 * Quota-aware dispatcher with one quota lane per (agent, credential, pool) (docs/DESIGN.md §3.5).
 *
 * - Runs start `queued`; a slot is free while fewer than `maxConcurrentRuns` runs are busy
 *   (starting / working, or spawned with a prompt that hasn't been submitted yet).
 * - A rate limit in a run opens a quota window for that run's lane only, until `resumeAt`
 *   (reset + jitter, or a 15-min probe when the reset time is unknown). Pool `*` closes every
 *   pool of the agent + credential; other lanes keep dispatching.
 * - Policy `newRuns`: a queued run whose lane is closed waits, or (`fallback`) starts on the first
 *   route of its chain whose lane is open. Policy `inFlight`: a limited run waits, or (`fallback`)
 *   is handed off to such a route in the same worktree, at most `MAX_HANDOFFS` times automatically;
 *   a run already waiting moves too once the policy is switched to `fallback` or a fallback lane reopens.
 * - When a window closes, its lane's rate-limited runs resume first (by ticket priority), then the
 *   queue; handed-off successors go before other queued runs.
 * - A run hit by a temporary provider error also waits as `rate_limited`, without opening a window,
 *   and is retried once its own `autoRetryAt` has passed.
 * All state lives in SQLite; `tick()` derives everything from it, so restarts lose nothing. After
 * every pass a timer is re-armed for the next stored resume time, so a pause ends on time without
 * relying on the periodic tick; `recover()` is the start-up path after a crash or restart.
 */
export class Scheduler extends EventEmitter<SchedulerEvents> {
  private timer?: NodeJS.Timeout;
  /** Fires at the next stored resume (or retry) time; re-armed after every pass. */
  private wakeTimer?: NodeJS.Timeout;
  private readonly detach: (() => void)[] = [];
  private disposed = false;
  private ticking?: Promise<void>;
  private tickAgain = false;
  private lastPublished = '';
  /** Since when no agent works, while they finish; undefined while one does. */
  private quietSince?: number;
  /** `runId|route` pairs already noted as `route_skipped`. */
  private readonly skipped = new Set<string>();
  /**
   * Waiting runs already checked for a fallback route, with the lane state they were checked
   * against (open windows + usable routes): a run is only checked again once that changes.
   */
  private readonly fallbackChecked = new Map<string, string>();
  /** Runs with an automatic handoff under way (from the limit hook or a dispatch pass). */
  private readonly handingOff = new Set<string>();
  /** Failed runs the next agent could not take over: not tried again until they ran once more. */
  private readonly notTakenOver = new Set<string>();
  private readonly options: SchedulerOptions;
  /** When each model server last answered, or since when it does not. */
  private readonly servers = new Map<string, { answeredAt: number } | { awaySince: number }>();

  /** When each sign-in last changed, of those already acted on. */
  private readonly signInsSeen = new Map<string, number>();

  constructor(
    private readonly db: Db,
    private readonly runs: RunService,
    private readonly ptyd: PtydBridge,
    private readonly config: CoreConfig,
    options: Partial<SchedulerOptions> = {},
  ) {
    super();
    this.setMaxListeners(0);
    this.options = { ...DEFAULT_SCHEDULER_OPTIONS, ...options };
    const onRateLimited = (run: Run, info: RateLimitInfo | undefined) => {
      // A failure (e.g. the DB) is noted on the run instead of escaping as an unhandled rejection.
      this.onRateLimited(run, info).catch((error: unknown) =>
        this.runs.note(run.id, 'rate_limit_failed', {
          message: error instanceof Error ? error.message : String(error),
        }),
      );
    };
    const onRun = (run: Run, stateChanged: boolean) => {
      // A rate-limited run whose process exited still waits: only an end state frees its memory.
      if (run.state === 'done' || run.state === 'failed') this.forgetSkipped(run.id);
      if (stateChanged && run.state === 'failed') this.takeOverFailed(run);
      else if (stateChanged) this.notTakenOver.delete(run.id);
      if (stateChanged) {
        this.fallbackChecked.delete(run.id);
        this.kick();
      }
    };
    const onRemoved = (id: string) => {
      this.forgetSkipped(id);
      this.fallbackChecked.delete(id);
      this.notTakenOver.delete(id);
      this.kick();
    };
    runs.on('rateLimited', onRateLimited);
    runs.on('run', onRun);
    runs.on('removed', onRemoved);
    // A disposed scheduler (a restart in the same process) must not react to the runs any more.
    this.detach.push(
      () => runs.off('rateLimited', onRateLimited),
      () => runs.off('run', onRun),
      () => runs.off('removed', onRemoved),
    );
  }

  start(): void {
    // What the pause was for is done: Emberline was restarted once everything had finished.
    if (readFinishing(this.db)?.quietAt) writeFinishing(this.db, null);
    this.timer = setInterval(() => this.kick(), this.options.tickMs);
    this.timer.unref();
    this.kick();
  }

  dispose(): void {
    this.disposed = true;
    clearInterval(this.timer);
    clearTimeout(this.wakeTimer);
    for (const off of this.detach.splice(0)) off();
  }

  /**
   * Crash-safe start-up: releases the slots of runs whose sessions ptyd no longer reports (the
   * runs' reconcile notes their end), then one pass resumes every run whose reset has passed and
   * re-arms the timer for the resets still ahead. Every input is read from SQLite.
   */
  async recover(): Promise<void> {
    await this.runs.reconcile();
    await this.tick();
  }

  /** Enqueues a run and dispatches immediately when a slot and quota are available. */
  async submit(input: CreateRunBody, origin?: RunOrigin): Promise<Run> {
    const run = await this.runs.enqueue(input, origin);
    await this.tick();
    return this.runs.getRun(run.id);
  }

  /** The server's disk, when it has little room. */
  disk(): Promise<DiskStatus | null> {
    return this.options.disk();
  }

  state(): SchedulerState {
    const windows = this.openWindows().map(toWindow);
    const counts = this.db
      .select({ state: runs.state, n: sql<number>`count(*)` })
      .from(runs)
      .where(isNull(runs.endedAt))
      .groupBy(runs.state)
      .all();
    const count = (state: string) => counts.find((c) => c.state === state)?.n ?? 0;
    const finishing = readFinishing(this.db);
    return {
      maxConcurrentRuns: this.maxConcurrentRuns(),
      busy: this.busyCount(),
      queued: count('queued'),
      // Rate-limited runs may have lost their process (endedAt set) and still wait to resume.
      rateLimited:
        this.db
          .select({ n: sql<number>`count(*)` })
          .from(runs)
          .where(eq(runs.state, 'rate_limited'))
          .get()?.n ?? 0,
      window: windows[0] ?? null,
      windows,
      finishing: finishing && { ...finishing, ...this.runs.activity() },
      waitsForDisk: newTasksWaitForDisk(this.db),
    };
  }

  /** The first of `chain` a new run could start on now, and when the first one's own limit ends. */
  startable(
    chain: readonly Route[],
    projectId?: string,
  ): { open: Route | null; limitedUntil: Date | null | undefined } {
    const closed = this.openWindows(projectId).filter((w) => w.resumeAt.getTime() > Date.now());
    const usable = (r: Route) => !this.laneClosed(laneOf(r), closed) && routeUsable(this.db, r);
    const first = chain[0]!;
    const window = closed.find((w) => laneCovers(w, laneOf(first)));
    const fallback = getQuotaPolicy(this.db).newRuns === 'fallback';
    return {
      open: window ? (fallback ? (chain.slice(1).find(usable) ?? null) : null) : first,
      limitedUntil: window ? (window.resetsAt ? window.resumeAt : null) : undefined,
    };
  }

  update(input: UpdateSchedulerBody): SchedulerState {
    const { maxConcurrentRuns, finishing } = UpdateSchedulerBodySchema.parse(input);
    if (maxConcurrentRuns !== undefined) setSetting(this.db, MAX_CONCURRENCY_KEY, maxConcurrentRuns);
    if (finishing !== undefined && finishing !== (readFinishing(this.db) !== null)) {
      const now = new Date().toISOString();
      this.quietSince = undefined;
      // With nobody at work there is no end to tell of.
      const quietAt = this.runs.activity().working === 0 ? now : null;
      writeFinishing(this.db, finishing ? { since: now, quietAt } : null);
    }
    this.kick();
    return this.publish(true);
  }

  /**
   * User override: end the pause of the lanes matching `lane` now (every lane when empty); the
   * next limit hit simply re-opens the window.
   */
  async resumeNow(lane: Partial<Lane> = {}): Promise<SchedulerState> {
    // The cost limit is not a guess that could be wrong: a person raises it instead.
    for (const w of this.storedWindows()) {
      if (
        (lane.agent && w.agent !== lane.agent) ||
        (lane.credential && w.credential !== lane.credential) ||
        (lane.pool && w.pool !== lane.pool)
      ) {
        continue;
      }
      this.db.update(quotaWindows).set({ resumeAt: new Date() }).where(eq(quotaWindows.id, w.id)).run();
    }
    await this.tick();
    return this.publish(true);
  }

  /**
   * A person hands a waiting run to another route. Refused (before the run is touched) unless the
   * run is waiting (limited, failed or waiting for input) in a worktree that still exists, when the
   * agent cannot sign in that way, when an API-key route has no key saved, or while that route is
   * out of quota too.
   */
  async handOff(runId: string, target: Route): Promise<Run> {
    const route = withLocalModel(this.db, target);
    const run = this.runs.getRun(runId); // 404 for an unknown run first
    if (!MANUAL_HANDOFF_STATES.has(run.state)) {
      throw new HttpError(
        409,
        'run_not_waiting',
        `a ${run.state} run cannot be handed off; only a waiting, failed or limited one`,
      );
    }
    if (!existsSync(run.worktreePath)) {
      throw new HttpError(
        409,
        'worktree_missing',
        "this run's worktree was removed; start a new run instead",
      );
    }
    this.assertRouteOpen(route, run.projectId);
    const successor = await this.runs.handOff(runId, route, {
      reason: 'handed off by you',
      source: 'user',
      automatic: false,
    });
    await this.tick();
    return this.runs.getRun(successor.id);
  }

  /** Refuses a route a person's handoff cannot start on: one the agent cannot sign in with, without its API key, or out of quota. */
  assertRouteOpen(route: Route, projectId: string): void {
    if (!PROVIDER_RUNTIME[route.agent]?.credentials.includes(route.credential)) {
      throw new HttpError(
        400,
        'route_unsupported',
        `${route.agent} cannot run with credential ${route.credential}`,
      );
    }
    if (!routeUsable(this.db, route)) {
      throw new HttpError(
        409,
        'route_unusable',
        isLocalModel(route.model) || route.agent === 'opencode'
          ? `${routeName(route)} is not ready. Test it in Settings, under Local models.`
          : `${routeName(route)} needs an API key; none is saved`,
      );
    }
    refuseAtCostLimit(this.db, route, projectId);
    if (this.laneClosed(laneOf(route), this.openWindows(projectId))) {
      throw new HttpError(
        409,
        'lane_exhausted',
        isLocalModel(route.model)
          ? 'That server does not answer at the moment.'
          : `${routeName(route)} is out of quota too`,
      );
    }
  }

  /** Schedules a dispatch pass, e.g. after the quota policy or a provider key changed. */
  wake(): void {
    this.kick();
  }

  /** Serialized dispatch pass; concurrent calls coalesce into one extra pass. */
  tick(): Promise<void> {
    if (this.ticking) {
      this.tickAgain = true;
      return this.ticking;
    }
    this.ticking = (async () => {
      try {
        do {
          this.tickAgain = false;
          await this.goOnSignedIn().catch(() => undefined);
          await this.lookAtDisk();
          await this.dispatch();
        } while (this.tickAgain);
        this.watchQuiet();
      } finally {
        this.ticking = undefined;
        this.armWake();
        this.publish();
      }
    })();
    return this.ticking;
  }

  /** Holds new tasks back while the disk is almost full; an unreadable one changes nothing. */
  private async lookAtDisk(): Promise<void> {
    try {
      const disk = await this.options.disk();
      holdForDisk(this.db, disk?.startsAtBytes != null);
    } catch {
      // The next pass looks again.
    }
  }

  /** While the agents finish: tells once when the last one is done, and again after one went on. */
  private watchQuiet(): void {
    const finishing = readFinishing(this.db);
    if (!finishing) return;
    const activity = this.runs.activity();
    if (activity.working > 0) {
      this.quietSince = undefined;
      if (finishing.quietAt) writeFinishing(this.db, { ...finishing, quietAt: null });
      return;
    }
    if (finishing.quietAt) return;
    this.quietSince ??= Date.now();
    if (Date.now() - this.quietSince < this.options.quietMs) return;
    const quiet = { ...finishing, quietAt: new Date().toISOString() };
    writeFinishing(this.db, quiet);
    this.emit('quiet', { ...quiet, ...activity });
  }

  /** Re-arms the one wake timer for the next stored resume or retry time (none: no timer). */
  private armWake(): void {
    clearTimeout(this.wakeTimer);
    this.wakeTimer = undefined;
    if (this.disposed) return;
    const now = new Date();
    const at = nextWakeAt(this.db, now);
    if (at === undefined) return;
    this.wakeTimer = setTimeout(() => this.kick(), Math.min(at - now.getTime(), MAX_TIMER_MS));
    this.wakeTimer.unref();
  }

  /** Schedules a pass on the next turn, after every synchronous listener of the current event ran. */
  private kick(): void {
    setImmediate(() => {
      if (!this.disposed) void this.tick().catch(() => undefined);
    });
  }

  private async dispatch(): Promise<void> {
    this.closeExpired(new Date());
    // An outdated or not secured runner starts nothing (fail closed), nor does any while the ops
    // service is missing: queued runs wait for it.
    if (this.ptyd.status !== 'connected' || this.ptyd.startRefusal()) return;
    // Neither the queue nor a run whose usage limit has reset: both would start an agent.
    if (readFinishing(this.db)) return;

    const policy = getQuotaPolicy(this.db);
    await this.moveWaitingRuns(policy.inFlight === 'fallback');
    let slots = this.maxConcurrentRuns() - this.busyCount();
    for (const candidate of this.candidates()) {
      // Re-read: a limit hit by a run we just started closes its lane synchronously.
      const row = this.db.select().from(runs).where(eq(runs.id, candidate.id)).get();
      // A run on an agent that is gone (Gemini CLI) is refused on every resume. The upgrade ended the
      // open ones (retire-gemini); one an older core wrote since is skipped and holds no slot either.
      if (!row || row.handedOffTo || !isKnownAgent(row.agent)) continue;
      const closed = this.openWindows(row.projectId);
      if (waitsForDisk(this.db, row)) continue;
      let route = currentRoute(row);
      let index = -1;
      if (candidate.state === 'queued' && policy.failed === 'fallback' && !this.agentReady(route)) {
        // Its agent could only fail: the next one that can work takes it, if there is one now.
        index = runRoutes(row).findIndex((r) => this.agentReady(r) && this.routeOpen(row.id, r, closed));
        if (index >= 0) route = runRoutes(row)[index]!;
      }
      if (index < 0 && this.laneClosed(laneOf(route), closed)) {
        // Rate-limited runs wait for their own lane; a queued run may start on a fallback route.
        if (candidate.state !== 'queued' || policy.newRuns !== 'fallback') continue;
        index = runRoutes(row).findIndex((r) => this.routeOpen(row.id, r, closed));
        if (index < 0) continue;
        route = runRoutes(row)[index]!;
      }
      // Each model server has places of its own; the others share the global ones.
      if (isLocalModel(route.model)) {
        if (!(await this.serverReady(row.id, route))) continue;
      } else if (slots <= 0) continue;
      if (index >= 0) {
        try {
          this.runs.bindRoute(row.id, index);
        } catch {
          continue; // stopped meanwhile
        }
      }
      try {
        if (candidate.state === 'queued') await this.runs.launch(candidate.id);
        else await this.runs.resume(candidate.id);
      } catch {
        // Recorded on the run (spawn_failed / resume_failed); its place is free for the next one.
        continue;
      }
      if (!isLocalModel(route.model)) slots--;
    }
  }

  /**
   * Whether the model server of `route` has a free place and answers. One that does not answer closes
   * its lane for a while, so its runs wait with that reason instead of failing.
   */
  private async serverReady(runId: string, route: Route): Promise<boolean> {
    const row = endpointRow(this.db, parseLocalModel(route.model)?.endpointId ?? '');
    // Gone: the start says so on the run.
    if (!row) return true;
    if (endpointBusy(this.db, row.id) >= row.maxParallel) return false;
    const known = this.servers.get(row.id);
    const now = Date.now();
    if (known && 'answeredAt' in known && now - known.answeredAt < SERVER_ANSWERED_MS) return true;
    const probe = await this.options.probe(row, { pingOnly: true }).catch(() => null);
    // The runner could not ask at all: the next pass does.
    if (!probe || this.disposed) return false;
    if (probe.reachable) {
      this.servers.set(row.id, { answeredAt: Date.now() });
      return true;
    }
    const awaySince = known && 'awaySince' in known ? known.awaySince : now;
    this.servers.set(row.id, { awaySince });
    const wait = Math.min(Math.max(now - awaySince, SERVER_RETRY_MIN_MS), SERVER_RETRY_MAX_MS);
    this.recordServerAway(runId, laneOf(route), {
      resumeAt: new Date(Date.now() + wait),
      message: `${row.name} cannot be used. ${unreachableReason(row, probe) ?? ''}`.trim(),
    });
    return false;
  }

  /** Closes a model server's lane until it is asked again. */
  private recordServerAway(runId: string, lane: Lane, fields: { resumeAt: Date; message: string }): void {
    const sameLane = and(eq(quotaWindows.agent, ENDPOINT_LANE), eq(quotaWindows.credential, lane.credential));
    const values = { ...fields, resetsAt: null, startedAt: null, source: 'probe', resumedAt: null };
    const latest = this.db
      .select({ id: quotaWindows.id })
      .from(quotaWindows)
      .where(sameLane)
      .orderBy(desc(quotaWindows.exhaustedAt))
      .get();
    if (latest) this.db.update(quotaWindows).set(values).where(eq(quotaWindows.id, latest.id)).run();
    else
      this.db
        .insert(quotaWindows)
        .values({ id: randomUUID(), exhaustedAt: new Date(), runId, ...lane, ...values })
        .run();
    this.publish(true);
  }

  /**
   * Rate-limited runs first, then the queue (handed-off successors before other queued runs);
   * each by ticket priority, oldest first.
   */
  private candidates(): { id: string; state: string }[] {
    const priority = sql<number>`coalesce(${tickets.priority}, 1)`;
    const successor = sql<number>`${runs.predecessorRunId} is not null`;
    const select = (
      state: string,
      order: typeof runs.createdAt | typeof runs.stateChangedAt,
      successorsFirst: boolean,
    ) =>
      this.db
        .select({ id: runs.id, state: runs.state })
        .from(runs)
        .leftJoin(tickets, eq(tickets.id, runs.ticketId))
        .where(
          and(
            eq(runs.state, state),
            isNull(runs.handedOffTo),
            isNull(runs.cancelledAt),
            // An automatic retry waits for its own time, independent of quota windows.
            or(isNull(runs.autoRetryAt), lte(runs.autoRetryAt, new Date())),
          ),
        )
        .orderBy(...(successorsFirst ? [desc(successor)] : []), desc(priority), asc(order))
        .all();
    return [...select('rate_limited', runs.stateChangedAt, false), ...select('queued', runs.createdAt, true)];
  }

  /**
   * Policy `inFlight = fallback` for runs already waiting: a limited run whose own lane is still
   * closed moves to an open route of its chain, e.g. after the policy was switched or a fallback
   * lane reopened. A run without an open route is checked again only once the open windows or its
   * routes' usability change, not on every pass. Automatic-retry waits are never handed off.
   */
  private async moveWaitingRuns(fallback: boolean): Promise<void> {
    const waiting = this.db
      .select()
      .from(runs)
      .where(and(eq(runs.state, 'rate_limited'), isNull(runs.handedOffTo)))
      .all();
    const ids = new Set(waiting.map((r) => r.id));
    for (const id of this.fallbackChecked.keys()) if (!ids.has(id)) this.fallbackChecked.delete(id);
    if (!fallback) return;
    const now = Date.now();
    for (const row of waiting) {
      const closed = this.openWindows(row.projectId);
      const windows = closed
        .filter((w) => w.resumeAt.getTime() > now)
        .map((w) => `${w.id}:${w.pool}`)
        .join(',');
      if (
        row.cancelledAt ||
        row.autoRetryAt ||
        row.handoffCount >= MAX_HANDOFFS ||
        this.handingOff.has(row.id)
      )
        continue;
      const current = currentRoute(row);
      const lane = laneOf(current);
      if (!this.laneClosed(lane, closed)) continue; // its own lane reopened: the run resumes there
      const others = runRoutes(row).filter((r) => !sameRoute(r, current));
      if (others.length === 0) continue;
      const key = `${windows}|${others.map((r) => (routeUsable(this.db, r) ? 1 : 0)).join('')}`;
      if (this.fallbackChecked.get(row.id) === key) continue;
      this.fallbackChecked.set(row.id, key);
      const reason =
        closed.find((w) => w.resumeAt.getTime() > now && laneCovers(w, lane))?.message ??
        'usage limit reached';
      // An earlier handoff of this pass awaited: the run and the windows may have changed meanwhile.
      const fresh = this.db.select().from(runs).where(eq(runs.id, row.id)).get();
      if (
        !fresh ||
        fresh.state !== 'rate_limited' ||
        fresh.cancelledAt ||
        fresh.handedOffTo ||
        this.handingOff.has(fresh.id)
      )
        continue;
      const freshClosed = this.openWindows(fresh.projectId);
      if (!this.laneClosed(laneOf(currentRoute(fresh)), freshClosed)) continue;
      await this.autoHandOff(fresh, freshClosed, reason);
    }
  }

  private busyCount(): number {
    const row = this.db
      .select({ n: sql<number>`count(*)` })
      .from(runs)
      .where(
        and(
          isNull(runs.endedAt),
          onKnownAgent(),
          HOLDS_A_SLOT,
          // A run on the user's own server takes one of that server's places instead.
          sql`coalesce(${runs.model}, '') not like 'local/%'`,
        ),
      )
      .get();
    return row?.n ?? 0;
  }

  private maxConcurrentRuns(): number {
    const row = this.db.select().from(settings).where(eq(settings.key, MAX_CONCURRENCY_KEY)).get();
    return typeof row?.value === 'number' ? row.value : DEFAULT_MAX_CONCURRENCY;
  }

  /** Every lane that is closed for the project, the soonest-resuming first: usage limits, and the monthly cost limits. */
  private openWindows(projectId?: string): WindowRow[] {
    return [...this.storedWindows(), ...this.costWindows(projectId)];
  }

  /** The lanes of work that is billed per token, while a monthly cost limit is reached. */
  private costWindows(projectId?: string): WindowRow[] {
    const hold = costHold(this.db, projectId);
    if (!hold) return [];
    return PAID_AGENTS.map((agent) => ({
      id: `cost-limit:${agent}`,
      agent,
      credential: 'api_key',
      pool: '*',
      startedAt: null,
      exhaustedAt: hold.since,
      resetsAt: hold.until,
      resumeAt: hold.until,
      source: 'cost_limit',
      message: 'monthly cost limit reached',
      runId: null,
      resumedAt: null,
    }));
  }

  /** Every usage window not yet marked resumed, the soonest-resuming first. */
  private storedWindows(): WindowRow[] {
    return this.db
      .select()
      .from(quotaWindows)
      .where(isNull(quotaWindows.resumedAt))
      .orderBy(asc(quotaWindows.resumeAt))
      .all();
  }

  /** Marks windows whose resume time has come; returns the ones still closed. */
  private closeExpired(now: Date): WindowRow[] {
    const open = this.storedWindows();
    const due = open.filter((w) => w.resumeAt.getTime() <= now.getTime());
    for (const w of due)
      this.db.update(quotaWindows).set({ resumedAt: now }).where(eq(quotaWindows.id, w.id)).run();
    return open.filter((w) => w.resumeAt.getTime() > now.getTime());
  }

  /** Whether an open window (resume time still ahead) blocks work on `lane`. */
  private laneClosed(lane: Lane, closed: readonly WindowRow[]): boolean {
    const now = Date.now();
    return closed.some((w) => w.resumeAt.getTime() > now && laneCovers(w, lane));
  }

  /** A fallback route can take work: its lane has quota and, for an API-key route, the key still exists. */
  private routeOpen(runId: string, route: Route, closed: readonly WindowRow[]): boolean {
    // A step an older core stored for an agent that is gone (Gemini CLI) never opens.
    if (!isKnownAgent(route.agent) || this.laneClosed(laneOf(route), closed)) return false;
    if (routeUsable(this.db, route)) return true;
    // Once per run and route: dispatch re-checks queued runs on every pass.
    const key = `${runId}|${route.agent}|${route.model}|${route.credential}`;
    if (!this.skipped.has(key)) {
      this.skipped.add(key);
      this.runs.note(runId, 'route_skipped', {
        route,
        message: `Skipped ${routeName(route)}: ${isLocalModel(route.model) || route.agent === 'opencode' ? 'its server does not offer it' : 'no API key saved'}`,
      });
    }
    return false;
  }

  /** Drops a done, failed or removed run's `route_skipped` memory so the set stays bounded. */
  private forgetSkipped(runId: string): void {
    for (const key of this.skipped) if (key.startsWith(`${runId}|`)) this.skipped.delete(key);
  }

  private async onRateLimited(run: Run, fromHook: RateLimitInfo | undefined): Promise<void> {
    const lane: Lane = { agent: run.agent, credential: run.credential, pool: fromHook?.pool ?? '*' };
    // Synchronously, so no dispatch pass can resume this run before the window exists.
    this.recordLimit(run.id, lane, fromHook, 'hook');
    this.armWake();
    void this.maybeHandOff(run, fromHook).catch(() => undefined);
    if (fromHook?.resetsAt) return;
    // The hook didn't say when; the banner on screen usually does.
    await new Promise((resolve) => setTimeout(resolve, this.options.screenSettleMs));
    if (this.disposed) return;
    const screen = await this.runs.screen(run.id).catch(() => undefined);
    if (this.disposed) return;
    const onScreen = screen
      ? runAdapter(run.agent, run.model).rateLimitFromScreen(screen, {
          timeZone: this.config.timeZone,
          model: run.model,
          cliModel: cliModelOf(run.agent, run.model, providerListRead(this.db, run.agent as AgentId)),
        })
      : undefined;
    if (onScreen?.resetsAt) {
      this.recordLimit(run.id, { ...lane, pool: onScreen.pool }, onScreen, 'screen', lane.pool);
      this.armWake();
    }
  }

  /** Whether the route's agent is installed and signed in; a model server is asked when a run needs it. */
  private agentReady(route: Route): boolean {
    if (!isKnownAgent(route.agent) || !this.options.installed(route.agent)) return false;
    if (isLocalModel(route.model)) return true;
    return getFactorySettings(this.db).providerAuth?.[route.agent].authenticated ?? true;
  }

  /**
   * After a person signed an agent in again: the runs that stopped for want of it go on, each on the
   * same agent and the same way to pay. A sign-in is looked at once, so a run it did not help waits
   * for the next one or for its person.
   */
  private async goOnSignedIn(): Promise<void> {
    const changed = new Map(
      [...watchSignIns(this.db)].filter(([key, at]) => at > (this.signInsSeen.get(key) ?? 0)),
    );
    if (changed.size === 0) return;
    for (const [key, at] of changed) this.signInsSeen.set(key, at);
    // What a restored backup says had stopped may have been done since: that waits for its person.
    const restoredAt = getSetting<{ at: string }>(this.db, LAST_RESTORE_KEY)?.at;
    const stopped = this.db
      .select()
      .from(runs)
      .where(
        and(
          inArray(runs.state, ['failed', 'waiting_input']),
          isNull(runs.cancelledAt),
          isNull(runs.handedOffTo),
          lte(runs.stateChangedAt, new Date(Math.max(...changed.values()))),
          gte(
            runs.stateChangedAt,
            new Date(Math.max(Date.now() - SIGN_IN_WAIT_MS, restoredAt ? Date.parse(restoredAt) : 0)),
          ),
        ),
      )
      .orderBy(asc(runs.stateChangedAt))
      .all();
    for (const row of stopped) {
      const signedInAt = changed.get(signInOf(row.agent, currentRoute(row).credential));
      if (signedInAt === undefined || signedInAt < row.stateChangedAt.getTime()) continue;
      // Closed by a person, or its ticket went on without it.
      if (row.resolvedAt && row.resolvedAt >= row.stateChangedAt) continue;
      if (!this.stillWorksOnTicket(row) || this.handingOff.has(row.id)) continue;
      if (!stoppedWithoutSignIn(this.db, row)) continue;
      await this.runs.goOnSignedIn(row.id).catch(() => null);
    }
    this.emit('signedIn', changed);
  }

  private stillWorksOnTicket(row: typeof runs.$inferSelect): boolean {
    if (!row.ticketId) return true;
    const ticket = this.db
      .select({ status: tickets.status })
      .from(tickets)
      .where(eq(tickets.id, row.ticketId))
      .get();
    if (ticket?.status !== 'in_progress') return false;
    return Boolean(row.contender) || this.runs.latestRunForTicket(row.ticketId)?.id === row.id;
  }

  /** Whether another agent is taking over from this failed run right now, so nobody needs to hear of it. */
  takingOver(runId: string): boolean {
    return this.handingOff.has(runId);
  }

  /**
   * Policy `failed = fallback`: the next agent of the chain goes on in the worktree of a run whose own
   * could not. Only forward in the chain, so a task never goes back to an agent that failed at it.
   * Marked synchronously: the listeners after this one can already ask {@link takingOver}.
   */
  private takeOverFailed(run: Run): void {
    if (!run.lastEvent || !AGENT_FAILURES.has(run.lastEvent) || getQuotaPolicy(this.db).failed !== 'fallback')
      return;
    const row = this.db.select().from(runs).where(eq(runs.id, run.id)).get();
    if (
      !row ||
      row.cancelledAt ||
      row.handedOffTo ||
      row.handoffCount >= MAX_HANDOFFS ||
      this.handingOff.has(row.id) ||
      this.notTakenOver.has(row.id) ||
      !existsSync(row.worktreePath)
    )
      return;
    const closed = this.openWindows(row.projectId);
    const next = runRoutes(row)
      .slice(row.routeIndex + 1)
      .find((r) => this.agentReady(r) && this.routeOpen(row.id, r, closed));
    if (!next) return;
    this.handingOff.add(row.id);
    void (async () => {
      try {
        const reason = this.runs.getRun(row.id).status.detail ?? 'it stopped with an error';
        await this.runs.handOff(row.id, next, { reason, source: 'system', automatic: true });
        this.handingOff.delete(row.id);
      } catch (error) {
        this.handingOff.delete(row.id);
        this.notTakenOver.add(row.id);
        if (this.disposed) return;
        this.runs.note(row.id, 'handoff_failed', { message: (error as Error).message });
        // Nobody took over after all: the failure is news again.
        this.runs.announceFailure(row.id);
      }
      this.kick();
    })().catch(() => undefined);
  }

  /** Policy `inFlight = fallback`: move the limited run to the first route whose lane is open. */
  private async maybeHandOff(run: Run, info: RateLimitInfo | undefined): Promise<void> {
    if (getQuotaPolicy(this.db).inFlight !== 'fallback') return;
    const row = this.db.select().from(runs).where(eq(runs.id, run.id)).get();
    if (
      !row ||
      row.cancelledAt ||
      row.handedOffTo ||
      row.handoffCount >= MAX_HANDOFFS ||
      this.handingOff.has(row.id)
    )
      return;
    await this.autoHandOff(row, this.openWindows(row.projectId), info?.message ?? 'usage limit reached');
  }

  /**
   * Hands `row` off to the first other route of its chain whose lane is open (none: it keeps
   * waiting). Marked synchronously, so the hook and a dispatch pass never race for the same run.
   */
  private async autoHandOff(
    row: typeof runs.$inferSelect,
    closed: readonly WindowRow[],
    reason: string,
  ): Promise<void> {
    const current = currentRoute(row);
    const next = runRoutes(row).find((r) => !sameRoute(r, current) && this.routeOpen(row.id, r, closed));
    if (!next) return;
    this.handingOff.add(row.id);
    try {
      await this.runs.handOff(row.id, next, { reason, source: 'system', automatic: true });
    } catch (error) {
      this.runs.note(row.id, 'handoff_failed', { message: (error as Error).message });
    } finally {
      this.handingOff.delete(row.id);
    }
    this.kick();
  }

  /** Opens (or refines / re-opens) the quota window of `lane` for a limit hit. */
  private recordLimit(
    runId: string,
    lane: Lane,
    info: RateLimitInfo | undefined,
    source: ResetSource,
    /** Pool of the window the hook opened, when the screen refines it (possibly to a narrower pool). */
    refinePool?: string,
  ): void {
    const now = new Date();
    const known = info?.resetsAt && info.resetsAt.getTime() > now.getTime() ? info.resetsAt : undefined;
    const effectiveSource: ResetSource = known ? source : 'probe';
    const resumeAt = known
      ? new Date(known.getTime() + this.jitter())
      : new Date(now.getTime() + this.options.probeMs);
    const fields = {
      resetsAt: known ?? null,
      startedAt: known ? new Date(known.getTime() - 5 * 3_600_000) : null,
      resumeAt,
      source: effectiveSource,
      message: info?.message ?? null,
    };

    const sameLane = and(
      eq(quotaWindows.agent, lane.agent),
      eq(quotaWindows.credential, lane.credential),
      eq(quotaWindows.pool, lane.pool),
    );
    const open = this.db
      .select()
      .from(quotaWindows)
      .where(and(sameLane, isNull(quotaWindows.resumedAt)))
      .get();
    if (!open && known && refinePool !== undefined && refinePool !== lane.pool) {
      // The hook opened a window without a reset; the banner names another pool. Only a `*` window is narrowed; any other keeps its pool and just gets the reset.
      const probe = this.db
        .select()
        .from(quotaWindows)
        .where(
          and(
            eq(quotaWindows.agent, lane.agent),
            eq(quotaWindows.credential, lane.credential),
            eq(quotaWindows.pool, refinePool),
            isNull(quotaWindows.resumedAt),
            isNull(quotaWindows.resetsAt),
          ),
        )
        .get();
      if (probe) {
        this.db
          .update(quotaWindows)
          .set({ ...fields, pool: refinePool === '*' ? lane.pool : refinePool })
          .where(eq(quotaWindows.id, probe.id))
          .run();
        this.publish(true);
        return;
      }
    }
    if (open) {
      // Already paused: only a better (known) reset time changes anything.
      if (known && !open.resetsAt) {
        this.db.update(quotaWindows).set(fields).where(eq(quotaWindows.id, open.id)).run();
      }
      this.publish(true);
      return;
    }

    const latest = this.db
      .select()
      .from(quotaWindows)
      .where(sameLane)
      .orderBy(desc(quotaWindows.exhaustedAt))
      .get();
    if (latest?.resumedAt && now.getTime() - latest.resumedAt.getTime() < this.options.reopenWithinMs) {
      // The resume (or probe) came too early: same window, try again later.
      this.db
        .update(quotaWindows)
        .set({ ...fields, resumedAt: null })
        .where(eq(quotaWindows.id, latest.id))
        .run();
    } else {
      this.db
        .insert(quotaWindows)
        .values({
          id: randomUUID(),
          exhaustedAt: now,
          runId,
          agent: lane.agent,
          credential: lane.credential,
          pool: lane.pool,
          ...fields,
        })
        .run();
    }
    this.publish(true);
  }

  private jitter(): number {
    const { jitterMinMs, jitterMaxMs } = this.options;
    return jitterMinMs + Math.random() * Math.max(0, jitterMaxMs - jitterMinMs);
  }

  private publish(force = false): SchedulerState {
    const state = this.state();
    const json = JSON.stringify(state);
    if (force || json !== this.lastPublished) {
      this.lastPublished = json;
      this.emit('state', state);
    }
    return state;
  }
}
