import {
  DEFAULT_QUIET_HOURS,
  type EmberlineRelease,
  type NotificationSettings,
  NotificationSettings as NotificationSettingsSchema,
  type QuotaWindow,
  type Run,
  RUN_STATUS_LABELS,
  type ScheduledJob,
  type SchedulerState,
  type TestNotificationResponse,
  type UpdateNotificationSettingsBody,
  UpdateNotificationSettingsBody as UpdateNotificationSettingsBodySchema,
} from '@emberline/protocol';
import { and, eq, isNotNull, lt, max } from 'drizzle-orm';
import { secondPlaceFails } from '../backups/second-place.js';
import { BACKUP_STATE_KEY, type ScheduleState } from '../backups/service.js';
import { type Db, getSetting, setSetting } from '../db/index.js';
import { notificationsMuted } from '../db/project-settings.js';
import { notificationLog, runEvents, runs, scheduledJobs } from '../db/schema.js';
import { badRequest } from '../errors.js';
import { speakerOf } from '../i18n.js';
import { providerAdapter } from '../runs/providers.js';
import type { CostNews } from '../usage/costs.js';
import { minutesOf, type RunService, WAITING_INPUT_TIMEOUT_MS } from '../runs/service.js';
import type { Scheduler } from '../scheduler/service.js';
import type { PresenceRegistry } from './presence.js';
import { PushDevices } from './push-devices.js';
import { HeldPages, isQuiet, type NotificationSwitch, quietSummary } from './quiet-hours.js';

const SETTINGS_KEY = 'notifications.config';

/** The address without what makes it secret (the ntfy topic, the webhook's path and query); '' without one. */
export function shownAddress(url: string): string {
  const parsed = url.trim() ? httpUrl(url) : null;
  if (!parsed) return url.trim() ? '…' : '';
  return parsed.pathname === '/' && !parsed.search ? parsed.origin : `${parsed.origin}/…`;
}

/**
 * HTTP header values must be Latin-1 (fetch throws otherwise). ntfy accepts RFC 2047
 * encoded-words, so anything outside printable ASCII is sent as `=?UTF-8?B?...?=`.
 */
export function encodeHeaderValue(value: string): string {
  const flat = value.replace(/[\r\n]+/g, ' ');
  if (/^[\x20-\x7e]*$/.test(flat)) return flat;
  return `=?UTF-8?B?${Buffer.from(flat, 'utf8').toString('base64')}?=`;
}

export interface NotificationMessage {
  event:
    | 'rate_limited'
    | 'quota_resumed'
    | 'waiting_input'
    | 'run_finished'
    | 'factory_paused'
    | 'all_finished'
    | 'git_pull_stopped'
    | 'release_finished'
    | 'schedule_failed'
    | 'backup_failed'
    | 'cost_limit'
    | 'new_version'
    | 'quiet_hours_over'
    | 'test';
  title: string;
  body: string;
  priority?: 'default' | 'high';
  tags?: string[];
  /** The page in Emberline this is about; a click on the notification opens it. */
  path?: string;
}

/** How a message leaves: the ntfy or webhook address, and the browsers that asked for it. */
type Channel = 'webhook' | 'push';

/** A page quotes the start of the agent's text; Home shows all of it. */
export const PAGE_BODY_MAX = 300;

/**
 * The page text for a run that needs a person, from its attention, at most PAGE_BODY_MAX characters.
 * Translated before it is cut: a cut text is no longer one the catalog knows.
 */
function waitingBody(
  label: string,
  run: Run,
  attention: NonNullable<Run['attention']>,
  say: (message: string) => string,
): string {
  const body = say(waitingText(label, run, attention));
  return body.length > PAGE_BODY_MAX ? `${body.slice(0, PAGE_BODY_MAX - 1)}…` : body;
}

function waitingText(label: string, run: Run, attention: NonNullable<Run['attention']>): string {
  const detail = attention.detail;
  switch (attention.reason) {
    case 'stalled':
      return `Run "${label}" has shown no progress for a long time and may be stuck. Have a look at its terminal.`;
    case 'token_limit':
      return `Run "${label}" is paused at the token limit of its task. Decide whether it goes on.`;
    case 'blocked': {
      const items = (detail ?? '').split('\n').filter(Boolean);
      return `Run "${label}" cannot finish its ticket and needs you:${items.length > 0 ? items.map((b) => `\n- ${b}`).join('') : ' no details given.'}`;
    }
    case 'held':
      return `Run "${label}" is held for you${detail ? `: ${detail}` : ''}. The ticket stays in Review until you answer it.`;
    default:
      return `Run "${label}" (${run.lastEvent ?? 'prompt'}) is waiting for your input or permission.${detail ? `\n${detail}` : ''}`;
  }
}

const laneKey = (w: QuotaWindow) => `${w.agent}|${w.credential}|${w.pool}`;

/** E.g. "Antigravity (all models)", "Claude API key (opus)". */
function laneLabel(w: QuotaWindow): string {
  const adapter = providerAdapter(w.agent);
  const name = adapter.id === w.agent ? adapter.displayName : w.agent;
  return `${name}${w.credential === 'api_key' ? ' API key' : w.credential === 'credits' ? ' AI credits' : ''} (${w.pool === '*' ? 'all models' : w.pool})`;
}

/** A failed page is tried once more after this long, then dropped. */
export const PAGE_RETRY_MS = 60_000;
/** `notification_log` rows older than this are pruned. */
export const LOG_RETENTION_MS = 30 * 24 * 60 * 60_000;
const PRUNE_EVERY_MS = 24 * 60 * 60_000;
/** How often to look whether quiet hours are over. */
const HELD_CHECK_MS = 30_000;

export interface NotificationServiceOptions {
  /** Who is looking at which run; a page for a run someone is looking at is suppressed. */
  presence?: Pick<PresenceRegistry, 'isWatched'>;
  /** Sends to a browser's push service; tests replace it. */
  pushFetch?: typeof fetch;
  retryDelayMs?: number;
  now?: () => number;
  /** Where a failure inside a listener goes (core's logger); console by default. */
  log?: (message: string, error: unknown) => void;
}

/**
 * The part of a page that depends on what happened; the rest (log, presence, retry) is shared. Plain
 * data: quiet hours store it.
 */
export interface Page {
  occurrence: string;
  /** The run the page is about; absent for a project's page (a pull, a release), which presence never hides. */
  runId?: string;
  /** The project the page is about; one a person silenced sends none. */
  projectId?: string;
  message: NotificationMessage;
  /** ISO time the attention began; a page older than this service's start is not sent. */
  since?: string;
  /** The switch this page is under (checked again before it is sent late); none for a summary. */
  on?: NotificationSwitch;
  /** Set when `occurrence` is the run's `attention.occurrence`: a retry then needs it to be current. */
  attention?: boolean;
  /** The schedule the page is about. */
  scheduleId?: string;
  /** The page says that a scheduled backup failed. */
  backup?: boolean;
  /** The usage limit the page is about. */
  quota?: { window: string; lane: string };
}

const REMINDED = ':reminded:';
/** Whether the run still asks what the page says, and the person did not let it rest. */
const stillAsks = (run: Run | undefined, page: Page): boolean =>
  run?.status.kind === 'needs_you' && run.attention?.occurrence === page.occurrence.split(REMINDED)[0];

const wanted = (cfg: NotificationSettings, page: Page) => page.on === undefined || cfg[page.on];

function httpUrl(text: string): URL | null {
  const url = URL.canParse(text) ? new URL(text) : null;
  return url && (url.protocol === 'http:' || url.protocol === 'https:') ? url : null;
}

export class NotificationService {
  /** Open quota windows as of the last scheduler state. */
  private lastWindows: QuotaWindow[] = [];
  private readonly presence?: Pick<PresenceRegistry, 'isWatched'>;
  private readonly retryDelayMs: number;
  private readonly now: () => number;
  private readonly log: (message: string, error: unknown) => void;
  /** Attention that began before this moment predates this process; see {@link page}. */
  private readonly startedAt: number;
  private readonly retries = new Set<NodeJS.Timeout>();
  private pruneTimer: NodeJS.Timeout | null = null;
  private heldTimer: NodeJS.Timeout | null = null;
  private readonly held: HeldPages;
  readonly push: PushDevices;

  constructor(
    private readonly db: Db,
    private readonly runs?: RunService,
    scheduler?: Scheduler,
    options: NotificationServiceOptions = {},
  ) {
    this.presence = options.presence;
    this.retryDelayMs = options.retryDelayMs ?? PAGE_RETRY_MS;
    this.now = options.now ?? Date.now;
    this.log = options.log ?? ((message, error) => console.error(message, error));
    this.startedAt = this.now();
    this.held = new HeldPages(db, this.now);
    this.push = new PushDevices(db, { fetch: options.pushFetch, now: this.now });
    if (scheduler) {
      this.lastWindows = scheduler.state().windows.filter((w) => w.resetSource !== 'cost_limit');
      scheduler.on('state', (state) => {
        void this.onSchedulerState(state);
      });
      scheduler.on('quiet', (finishing) => this.onQuiet(finishing));
    }
    if (runs) {
      runs.on('run', (emitted) => {
        // Another agent goes on with it: nothing for a person to do, and its own run says how it went.
        if (scheduler?.takingOver(emitted.id)) return;
        // Never throws into the emitter (a DB error must not escape RunService.record).
        try {
          // In-process payloads carry no attention; computed once per emit, shared with the events socket.
          this.onRun(runs.attentionOf(emitted));
        } catch (error) {
          this.log('notification: handling a run event failed', error);
        }
      });
      runs.on('reminder', (run, at) => {
        try {
          this.onNeedsYou(this.getSettings(), run, at);
        } catch (error) {
          this.log('notification: reminding of a question failed', error);
        }
      });
      // A paused factory waits for a person like an agent does: same switch as waiting_input.
      runs.on('note', (run, type, payload) => {
        if (type !== 'factory_chain_paused') return;
        try {
          this.onFactoryPaused(run, payload);
        } catch (error) {
          this.log('notification: handling a factory pause failed', error);
        }
      });
    }
  }

  /** Whether a message would reach anything at all. */
  private anyone(cfg: NotificationSettings): boolean {
    return cfg.enabled || this.push.any();
  }

  /** The last agent is done, as a person asked to be told: under no switch, and quiet hours still hold it. */
  private onQuiet(finishing: { quietAt: string | null; asking: number }): void {
    try {
      const cfg = this.getSettings();
      if (!this.anyone(cfg)) return;
      this.send(cfg, {
        occurrence: `finishing:${finishing.quietAt}`,
        message: {
          event: 'all_finished',
          title: 'All agents have finished',
          body:
            finishing.asking > 0
              ? 'Nothing works and nothing new starts. Some agents still wait for your answer; a restart ends their sessions.'
              : 'Nothing works and nothing new starts. You can update or restart the server now.',
          tags: ['white_check_mark', 'emberline'],
          path: '/running',
        },
      });
    } catch (error) {
      this.log('notification: telling that all agents have finished failed', error);
    }
  }

  private onFactoryPaused(run: Run, payload: unknown): void {
    const cfg = this.getSettings();
    if (!cfg.onWaitingInput || !this.anyone(cfg)) return;
    const label = run.title ?? run.branch ?? run.id.slice(0, 8);
    const message = (payload as { message?: unknown } | null)?.message;
    this.send(cfg, {
      occurrence: `${run.projectId}:factory_paused:${this.latestEventId(run.id)}`,
      runId: run.id,
      projectId: run.projectId,
      on: 'onWaitingInput',
      message: {
        event: 'factory_paused',
        title: `Factory paused: ${label}`,
        body:
          typeof message === 'string' && message
            ? message
            : 'The factory chain paused after failing ticket runs; fix the cause and turn on Start ready tasks automatically.',
        priority: 'high',
        tags: ['pause_button', 'emberline'],
        path: `/runs/${run.id}`,
      },
    });
  }

  /**
   * Pages for something that happened to a project, not to a run (an automatic pull that stopped, a
   * finished release): once per `occurrence`, under the Git switch, never hidden by presence.
   */
  notifyProject(projectId: string, occurrence: string, message: NotificationMessage): void {
    try {
      const cfg = this.getSettings();
      if (!cfg.onGitEvents || !this.anyone(cfg)) return;
      this.send(cfg, {
        occurrence,
        projectId,
        on: 'onGitEvents',
        message: { path: `/projects/${encodeURIComponent(projectId)}/git`, ...message },
      });
    } catch (error) {
      this.log(`notification: paging project ${projectId} failed`, error);
    }
  }

  /** Pages for a request the assistant follows: that it is done, or that it cannot go on. */
  notifyRequest(occurrence: string, message: NotificationMessage): void {
    try {
      const cfg = this.getSettings();
      const on = message.event === 'run_finished' ? 'onRunFinished' : 'onWaitingInput';
      if (cfg[on] && this.anyone(cfg)) this.send(cfg, { occurrence, on, message });
    } catch (error) {
      this.log('notification: paging about a request failed', error);
    }
  }

  /** A schedule could not start; a page kept back is dropped when it started since. */
  notifySchedule(job: ScheduledJob): void {
    try {
      const cfg = this.getSettings();
      if (!cfg.onWaitingInput || !this.anyone(cfg)) return;
      this.send(cfg, {
        occurrence: `schedule:${job.id}:${this.now()}`,
        scheduleId: job.id,
        projectId: job.projectId,
        on: 'onWaitingInput',
        message: {
          event: 'schedule_failed',
          title: `Schedule could not start: ${job.name}`,
          body: job.lastError ?? '',
          priority: 'high',
          tags: ['x', 'emberline'],
          path: `/projects/${encodeURIComponent(job.projectId)}/settings?tab=schedules`,
        },
      });
    } catch (error) {
      this.log('notification: paging about a schedule failed', error);
    }
  }

  /** The scheduled backup failed; a page kept back is dropped when one was made since. */
  /** `copy`: the backup was made, and only its copy in the second place is missing. */
  notifyBackupFailed(reason: string, copy = false): void {
    try {
      const cfg = this.getSettings();
      if (!cfg.onWaitingInput || !this.anyone(cfg)) return;
      this.send(cfg, {
        occurrence: `backup:${this.now()}`,
        backup: true,
        on: 'onWaitingInput',
        message: {
          event: 'backup_failed',
          title: copy ? 'The backup was not copied to its second place' : 'The automatic backup failed',
          body: reason,
          priority: 'high',
          tags: ['x', 'emberline'],
          path: '/settings?tab=backups',
        },
      });
    } catch (error) {
      this.log('notification: paging about a backup failed', error);
    }
  }

  /** The month's estimated cost came near its limit, or reached it: once each for a month and limit. */
  notifyCosts({ kind, month, paidUsd, limitUsd, project }: CostNews): void {
    try {
      const cfg = this.getSettings();
      if (!cfg.onRateLimited || !this.anyone(cfg)) return;
      if (project && notificationsMuted(this.db, project.id)) return;
      const cost = `$${paidUsd.toFixed(2)}`;
      const limit = `$${limitUsd.toFixed(2)}`;
      const reached = project
        ? `This month's work of ${project.name} on API keys cost about ${cost}, and your limit is ${limit}. That work waits until next month, or until you raise the limit. Everything else goes on.`
        : `This month's work on API keys cost about ${cost}, and your limit is ${limit}. That work waits until next month, or until you raise the limit. Everything else goes on.`;
      const near = project
        ? `This month's work of ${project.name} on API keys cost about ${cost} so far, and your limit is ${limit}.`
        : `This month's work on API keys cost about ${cost} so far, and your limit is ${limit}.`;
      this.send(cfg, {
        occurrence: `costs:${project ? `${project.id}:` : ''}${month}:${limitUsd}:${kind}`,
        on: 'onRateLimited',
        message: {
          event: 'cost_limit',
          title: kind === 'reached' ? 'Monthly cost limit reached' : 'The monthly cost limit is near',
          body: kind === 'reached' ? reached : near,
          priority: kind === 'reached' ? 'high' : 'default',
          tags: ['warning', 'emberline'],
          path: project ? `/projects/${project.id}/settings?tab=usage` : '/settings?tab=quota',
        },
      });
    } catch (error) {
      this.log('notification: paging about the cost limit failed', error);
    }
  }

  /** A newer Emberline is out; the caller tells each version once. */
  notifyNewVersion({ version }: Pick<EmberlineRelease, 'version'>): void {
    try {
      const cfg = this.getSettings();
      if (!cfg.onNewVersion || !this.anyone(cfg)) return;
      this.send(cfg, {
        occurrence: `version:${version}`,
        on: 'onNewVersion',
        message: {
          event: 'new_version',
          title: `Emberline ${version} is out`,
          body: 'Open Updates to read what is new and how to update.',
          tags: ['package', 'emberline'],
          path: '/settings?tab=updates',
        },
      });
    } catch (error) {
      this.log('notification: telling of a new version failed', error);
    }
  }

  /** Starts the daily pruning of the page log, and the look for the end of quiet hours. */
  start(): void {
    this.prune();
    this.pruneTimer = setInterval(() => this.prune(), PRUNE_EVERY_MS);
    this.pruneTimer.unref();
    this.heldTimer = setInterval(() => {
      try {
        this.releaseHeld();
      } catch (error) {
        this.log('notification: sending what quiet hours held back failed', error);
      }
    }, HELD_CHECK_MS);
    this.heldTimer.unref();
  }

  stop(): void {
    if (this.pruneTimer) clearInterval(this.pruneTimer);
    this.pruneTimer = null;
    if (this.heldTimer) clearInterval(this.heldTimer);
    this.heldTimer = null;
    for (const timer of this.retries) clearTimeout(timer);
    this.retries.clear();
  }

  /** Drops log rows older than {@link LOG_RETENTION_MS}. */
  prune(): void {
    this.db
      .delete(notificationLog)
      .where(lt(notificationLog.sentAt, new Date(this.now() - LOG_RETENTION_MS)))
      .run();
  }

  /** Id of the run's newest event, the stable part of an occurrence that has no event of its own. */
  private latestEventId(runId: string): number | string {
    try {
      const row = this.db
        .select({ id: max(runEvents.id) })
        .from(runEvents)
        .where(eq(runEvents.runId, runId))
        .get();
      return row?.id ?? `t${this.now()}`;
    } catch {
      return `t${this.now()}`;
    }
  }

  /** Id of the event that moved the run to its current state. */
  private stateEventId(runId: string, state: string, stateChangedAt: string): number | string {
    try {
      const row = this.db
        .select({ id: max(runEvents.id) })
        .from(runEvents)
        .where(and(eq(runEvents.runId, runId), eq(runEvents.state, state)))
        .get();
      return row?.id ?? `t${Date.parse(stateChangedAt)}`;
    } catch {
      return `t${Date.parse(stateChangedAt)}`;
    }
  }

  /**
   * A run changed: page when its status needs you, or when it is ready to review. The switches follow
   * the statuses: `onWaitingInput` is Needs you (failures too), `onRunFinished` is Ready to review.
   */
  private onRun(run: Run): void {
    const { status } = run;
    const planned = status.kind === 'done' && status.reason === 'planned';
    if (status.kind !== 'needs_you' && status.kind !== 'ready' && !planned) return;
    const cfg = this.getSettings();
    if (!this.anyone(cfg)) return;
    const label = run.title ?? run.branch ?? run.id.slice(0, 8);
    const title = `${RUN_STATUS_LABELS[status.kind]}: ${label}`;
    if (planned) {
      if (!cfg.onRunFinished || status.seen) return;
      this.send(cfg, {
        occurrence: `${run.id}:finished:${this.stateEventId(run.id, 'done', run.stateChangedAt)}`,
        runId: run.id,
        projectId: run.projectId,
        since: run.stateChangedAt,
        on: 'onRunFinished',
        message: {
          event: 'run_finished',
          title,
          body: 'The agent finished its work on the plan. Look at Plan for what is new.',
          priority: 'default',
          tags: ['white_check_mark', 'emberline'],
          path: `/projects/${run.projectId}/tasks?view=plan`,
        },
      });
      return;
    }
    if (status.kind === 'ready') {
      if (!cfg.onRunFinished || status.seen) return;
      // Two agents on one task finish as one thing to look at: one page for both.
      if (run.contender && run.ticketId) return this.pageTwoResults(cfg, run, run.ticketId, label);
      this.send(cfg, {
        occurrence: `${run.id}:finished:${this.stateEventId(run.id, 'done', run.stateChangedAt)}`,
        runId: run.id,
        projectId: run.projectId,
        since: status.since,
        on: 'onRunFinished',
        message: {
          event: 'run_finished',
          title,
          body: `Run "${label}" finished its turn. Look at its changes, then merge or send them back.`,
          priority: 'default',
          tags: ['white_check_mark', 'emberline'],
          path: `/runs/${run.id}`,
        },
      });
      return;
    }
    this.onNeedsYou(cfg, run);
  }

  /** `remindedAt`: the person let this question rest until then, so it is told once more. */
  private onNeedsYou(cfg: NotificationSettings, run: Run, remindedAt?: string): void {
    const { status, attention } = run;
    if (!attention || !cfg.onWaitingInput || !this.anyone(cfg)) return;
    const label = run.title ?? run.branch ?? run.id.slice(0, 8);
    const title = `${RUN_STATUS_LABELS.needs_you}: ${label}`;
    const failed = attention.reason === 'failed';
    const timedOut = failed && run.lastEvent === 'waiting_input_timeout';
    this.send(cfg, {
      occurrence: remindedAt ? `${attention.occurrence}${REMINDED}${remindedAt}` : attention.occurrence,
      runId: run.id,
      projectId: run.projectId,
      // A reminder that came due while Emberline was down is still told.
      ...(remindedAt ? {} : { since: attention.since }),
      attention: true,
      on: 'onWaitingInput',
      message: {
        event: failed ? 'run_finished' : 'waiting_input',
        title,
        body: timedOut
          ? `Run "${label}" waited ${minutesOf(WAITING_INPUT_TIMEOUT_MS)} minutes on a permission prompt or a stalled turn with nobody there, so it was stopped.`
          : failed
            ? `Run "${label}" failed${status.detail ? `: ${status.detail.slice(0, 300)}` : '.'}`
            : waitingBody(label, run, attention, speakerOf(this.db).say),
        priority: 'high',
        tags: [failed ? 'x' : 'hourglass_flowing_sand', 'emberline'],
        path: `/runs/${run.id}`,
      },
    });
  }

  private pageTwoResults(cfg: NotificationSettings, run: Run, ticketId: string, label: string): void {
    const last = this.db
      .select({ at: max(runs.stateChangedAt) })
      .from(runs)
      .where(and(eq(runs.ticketId, ticketId), isNotNull(runs.contender)))
      .get();
    this.send(cfg, {
      occurrence: `${ticketId}:two-agents:${last?.at?.getTime() ?? run.stateChangedAt}`,
      runId: run.id,
      projectId: run.projectId,
      since: last?.at?.toISOString() ?? run.status.since,
      on: 'onRunFinished',
      message: {
        event: 'run_finished',
        title: `${RUN_STATUS_LABELS.ready}: ${label}`,
        body: `Both agents on "${label}" are finished. Compare their results and keep one.`,
        priority: 'default',
        tags: ['white_check_mark', 'emberline'],
        path: `/runs/${run.id}`,
      },
    });
  }

  private muted({ projectId }: Page): boolean {
    return projectId !== undefined && notificationsMuted(this.db, projectId);
  }

  /** Fire and forget: a failure is logged, never thrown into the run's event flow. */
  private send(cfg: NotificationSettings, page: Page): void {
    if (this.muted(page)) return;
    this.page(cfg, page).catch((error) => this.log('notification: paging failed', error));
  }

  /**
   * Sends one page unless its occurrence is logged already (sent, suppressed or failed: never twice,
   * restarts included), someone is looking at that run, or the attention began before this process
   * started (an upgrade or restart does not re-announce old waits; hooks and holds only arise while
   * core runs, so nothing real is lost). The row is written BEFORE the send: at-most-once, a crash can
   * lose a page but never double it. A failed send is retried once after {@link PAGE_RETRY_MS}, if it
   * is still wanted by then. In quiet hours the page is kept back; see {@link releaseHeld}.
   */
  private async page(cfg: NotificationSettings, page: Page): Promise<void> {
    const old = page.since !== undefined && Date.parse(page.since) < this.startedAt;
    const hidden = old || (page.runId !== undefined && (this.presence?.isWatched(page.runId) ?? false));
    const quiet = !hidden && isQuiet(cfg.quietHours, this.now());
    const inserted = this.db
      .insert(notificationLog)
      .values({
        occurrence: page.occurrence,
        event: page.message.event,
        sentAt: new Date(this.now()),
        outcome: hidden ? 'suppressed' : quiet ? 'held' : 'sent',
      })
      .onConflictDoNothing()
      .run();
    if (inserted.changes === 0 || hidden) return;
    if (quiet) this.held.add(page);
    else await this.deliverPage(cfg, page);
  }

  /**
   * Once quiet hours are over (or turned off), sends what they kept back and still holds: a question
   * answered meanwhile or a run someone has seen is left out. One page goes as it is, more become one
   * summary.
   */
  releaseHeld(): void {
    if (!this.held.any()) return;
    const cfg = this.getSettings();
    if (isQuiet(cfg.quietHours, this.now())) return;
    const anyone = this.anyone(cfg);
    const due: Page[] = [];
    for (const page of this.held.take()) {
      const send = anyone && wanted(cfg, page) && !this.muted(page) && this.stillTrue(page);
      if (send) due.push(page);
      this.setOutcome(page.occurrence, send ? 'sent' : 'suppressed');
    }
    if (due.length === 0) return;
    const page =
      due.length === 1
        ? due[0]!
        : { occurrence: `quiet:${this.now()}`, message: quietSummary(due, speakerOf(this.db).say) };
    this.deliverPage(cfg, page).catch((error) => this.log('notification: paging failed', error));
  }

  /** Whether what a page kept back says still holds, and nobody is looking at its run. */
  private stillTrue(page: Page): boolean {
    if (page.quota) {
      const { window, lane } = page.quota;
      const limited = this.lastWindows.some((w) => w.id === window || laneKey(w) === lane);
      return limited === (page.message.event === 'rate_limited');
    }
    if (page.scheduleId !== undefined) return this.scheduleFails(page.scheduleId);
    if (page.backup) return this.backupFails();
    if (page.runId === undefined) return true;
    if (this.presence?.isWatched(page.runId)) return false;
    let run: Run | undefined;
    try {
      run = this.runs?.getRun(page.runId);
    } catch {
      return false; // the run is gone
    }
    if (page.attention) return stillAsks(run, page);
    if (page.on === 'onRunFinished')
      return (run?.status.kind === 'ready' || run?.status.reason === 'planned') && !run.status.seen;
    return true;
  }

  private scheduleFails(id: string): boolean {
    const job = this.db.select().from(scheduledJobs).where(eq(scheduledJobs.id, id)).get();
    return Boolean(job?.lastError);
  }

  private backupFails(): boolean {
    return (
      Boolean(getSetting<ScheduleState>(this.db, BACKUP_STATE_KEY)?.lastError) || secondPlaceFails(this.db)
    );
  }

  /** Sends a page now, and once more after {@link PAGE_RETRY_MS} over the ways that failed. */
  private async deliverPage(cfg: NotificationSettings, page: Page): Promise<void> {
    const failed = await this.deliver(cfg, page.message);
    if (failed.length === 0) return;
    this.setOutcome(page.occurrence, 'failed');
    const timer = setTimeout(() => {
      this.retries.delete(timer);
      try {
        this.retry(page, failed);
      } catch (error) {
        this.log('notification: retry failed', error);
      }
    }, this.retryDelayMs);
    timer.unref();
    this.retries.add(timer);
  }

  /** The message in the language chosen in Settings. */
  private translated<T extends { title: string; body: string }>(message: T): T {
    const { say } = speakerOf(this.db);
    return { ...message, title: say(message.title), body: say(message.body) };
  }

  /** Sends over every way that is set up and returns the ones that failed. */
  private async deliver(
    cfg: NotificationSettings,
    english: NotificationMessage,
    only: readonly Channel[] = ['webhook', 'push'],
  ): Promise<Channel[]> {
    const message = this.translated(english);
    const attempts: Promise<Channel | null>[] = [];
    if (cfg.enabled && only.includes('webhook')) {
      attempts.push(this.dispatch(cfg, message).then((r) => (r.ok ? null : 'webhook')));
    }
    if (only.includes('push') && this.push.any()) {
      const path = message.path ?? '/';
      attempts.push(
        this.push
          .sendAll({
            title: message.title,
            body: message.body,
            path,
            tag: path === '/' ? message.event : path,
            urgent: message.priority === 'high',
          })
          .then((ok) => (ok ? null : 'push')),
      );
    }
    return (await Promise.all(attempts)).filter((c) => c !== null);
  }

  /**
   * The one retry, over the ways that failed: sends only if the page is still wanted, still current
   * and nobody is looking.
   */
  private retry(page: Page, failed: readonly Channel[]): void {
    const current = this.getSettings();
    if (!wanted(current, page) || !this.anyone(current)) return;
    if (isQuiet(current.quietHours, this.now())) {
      this.setOutcome(page.occurrence, 'held');
      this.held.add(page);
      return;
    }
    if (page.scheduleId !== undefined && !this.scheduleFails(page.scheduleId)) return;
    if (page.backup && !this.backupFails()) return;
    if (page.attention && page.runId !== undefined) {
      try {
        if (!stillAsks(this.runs?.getRun(page.runId), page)) return;
      } catch {
        return; // the run is gone
      }
    }
    if (page.runId !== undefined && this.presence?.isWatched(page.runId)) {
      this.setOutcome(page.occurrence, 'suppressed');
      return;
    }
    void this.deliver(current, page.message, failed)
      .then((still) => {
        if (still.length === 0) this.setOutcome(page.occurrence, 'sent');
      })
      .catch((error) => this.log('notification: retry failed', error));
  }

  private setOutcome(occurrence: string, outcome: 'sent' | 'suppressed' | 'failed' | 'held'): void {
    this.db.update(notificationLog).set({ outcome }).where(eq(notificationLog.occurrence, occurrence)).run();
  }

  /**
   * One page per quota lane that runs out, and one when it is back; other lanes keep running
   * meanwhile. A window is the same limit while its id or its lane lives on: a window refined in
   * place to one model pool (same id, other lane) or replaced on its lane (new id) pages nothing.
   */
  private async onSchedulerState(state: SchedulerState): Promise<void> {
    const prev = this.lastWindows;
    // The cost limit has a message of its own (notifyCosts), one for all agents.
    const next = state.windows.filter((w) => w.resetSource !== 'cost_limit');
    this.lastWindows = next;
    const known = (windows: QuotaWindow[]) => {
      const ids = new Set(windows.map((w) => w.id));
      const lanes = new Set(windows.map(laneKey));
      return (w: QuotaWindow) => ids.has(w.id) || lanes.has(laneKey(w));
    };
    const wasOpen = known(prev);
    const isOpen = known(next);

    const cfg = this.getSettings();
    if (!this.anyone(cfg)) return;
    const { say, locale } = speakerOf(this.db);

    for (const window of next) {
      if (wasOpen(window) || !cfg.onRateLimited) continue;
      const resumeAt = new Date(window.resumeAt).toLocaleTimeString(locale);
      const resetNote = window.resetsAt
        ? `Resets at ${new Date(window.resetsAt).toLocaleTimeString(locale)}.`
        : `Reset time unknown; probing again at ${resumeAt}.`;
      await this.quotaPage(cfg, 'onRateLimited', window, {
        path: '/settings?tab=quota',
        event: 'rate_limited',
        title: `${laneLabel(window)} quota reached`,
        // The provider's own words stay as they are, so only the rest is translated.
        body: `${window.message ? `${window.message}\n` : ''}${say(`Its runs wait until ${resumeAt}; other providers keep running. ${resetNote}`)}`,
        priority: 'default',
        tags: ['warning', 'emberline'],
      });
    }
    for (const window of prev) {
      if (isOpen(window) || !cfg.onQuotaResumed) continue;
      await this.quotaPage(cfg, 'onQuotaResumed', window, {
        path: '/settings?tab=quota',
        event: 'quota_resumed',
        title: `${laneLabel(window)} quota is back`,
        body: `Its runs resume. Active slots: ${state.busy}/${state.maxConcurrentRuns}, queued: ${state.queued}.`,
        priority: 'default',
        tags: ['rocket', 'emberline'],
      });
    }
  }

  /** Sends a usage limit's page, or keeps it back in quiet hours. A limit that came and went in them is no news. */
  private async quotaPage(
    cfg: NotificationSettings,
    on: NotificationSwitch,
    window: QuotaWindow,
    message: NotificationMessage,
  ): Promise<void> {
    const quota = { window: window.id, lane: laneKey(window) };
    if (!isQuiet(cfg.quietHours, this.now())) {
      await this.page(cfg, { occurrence: `quota:${on}:${window.id}:${this.now()}`, on, message, quota });
      return;
    }
    const opposite = this.held.remove(
      (page) =>
        page.quota !== undefined && (page.quota.window === quota.window || page.quota.lane === quota.lane),
    );
    if (!opposite) this.held.add({ occurrence: `quota:${on}:${window.id}`, on, message, quota });
  }

  getSettings(): NotificationSettings {
    const stored = getSetting<unknown>(this.db, SETTINGS_KEY);
    const defaultUrl = process.env.EMBERLINE_NOTIFY_URL?.trim() ?? '';
    const defaultProvider = process.env.EMBERLINE_NOTIFY_PROVIDER === 'webhook' ? 'webhook' : 'ntfy';
    const defaultToken = process.env.EMBERLINE_NOTIFY_TOKEN?.trim() || null;

    const defaults: NotificationSettings = {
      enabled: Boolean(defaultUrl),
      provider: defaultProvider,
      url: defaultUrl,
      token: defaultToken,
      onRateLimited: true,
      onQuotaResumed: true,
      onWaitingInput: true,
      onRunFinished: false,
      onGitEvents: true,
      onNewVersion: true,
      baseUrl: '',
      quietHours: DEFAULT_QUIET_HOURS,
    };

    if (typeof stored !== 'object' || stored === null) return defaults;
    const parsed = NotificationSettingsSchema.safeParse({ ...defaults, ...stored });
    if (!parsed.success) return defaults;
    // An address that could not be decrypted any more was cleared: nothing is sent without one.
    return { ...parsed.data, enabled: parsed.data.enabled && Boolean(parsed.data.url.trim()) };
  }

  updateSettings(input: UpdateNotificationSettingsBody): NotificationSettings {
    const parsed = UpdateNotificationSettingsBodySchema.safeParse(input);
    if (!parsed.success) {
      throw badRequest(parsed.error.issues[0]?.message ?? 'invalid notification settings');
    }
    const current = this.getSettings();
    const next: NotificationSettings = {
      ...current,
      ...parsed.data,
    };
    // The shortened address the API shows, sent back: the saved one stays.
    if (current.url && parsed.data.url === shownAddress(current.url)) next.url = current.url;
    if (next.enabled && !next.url.trim()) {
      throw badRequest('notification URL is required when notifications are enabled');
    }
    if (next.url.trim() && !httpUrl(next.url)) {
      throw badRequest('notification URL must be a valid http(s) URL');
    }
    if (parsed.data.baseUrl) {
      const own = httpUrl(parsed.data.baseUrl);
      if (!own) throw badRequest('the address of Emberline must be a valid http(s) URL');
      next.baseUrl = own.origin;
    }
    setSetting(this.db, SETTINGS_KEY, next);
    return next;
  }

  async sendTest(): Promise<TestNotificationResponse> {
    const cfg = this.getSettings();
    if (!cfg.url.trim()) {
      throw badRequest('configure a notification URL first');
    }
    return this.dispatch(
      cfg,
      this.translated<NotificationMessage>({
        event: 'test',
        title: 'Emberline test notification',
        body: 'Notifications are connected and working.',
        priority: 'default',
        tags: ['fire', 'emberline'],
      }),
    );
  }

  /** A test message to one browser, so the person sees that it arrives. */
  testDevice(id: string): Promise<TestNotificationResponse> {
    return this.push.sendTo(
      id,
      this.translated({
        title: 'Emberline notifications work',
        body: 'You get one here when an agent needs you.',
        path: '/',
        tag: 'test',
        urgent: false,
      }),
    );
  }

  async dispatch(cfg: NotificationSettings, msg: NotificationMessage): Promise<TestNotificationResponse> {
    if (!cfg.url.trim()) {
      return { ok: false, status: null, error: 'empty URL' };
    }
    const headers: Record<string, string> = {};
    const link = cfg.baseUrl && msg.path ? `${cfg.baseUrl}${msg.path}` : null;
    if (cfg.token) {
      headers.Authorization = `Bearer ${cfg.token}`;
    }

    try {
      let body: string;
      if (cfg.provider === 'ntfy') {
        headers.Title = encodeHeaderValue(msg.title);
        headers.Priority = msg.priority ?? 'default';
        if (msg.tags?.length) headers.Tags = encodeHeaderValue(msg.tags.join(','));
        if (link) headers.Click = encodeHeaderValue(link);
        body = msg.body;
      } else {
        headers['Content-Type'] = 'application/json';
        body = JSON.stringify({
          event: msg.event,
          title: msg.title,
          message: msg.body,
          // Discord & Slack webhook compatibility fields
          content: `**${msg.title}**\n${msg.body}${link ? `\n${link}` : ''}`,
          text: `*${msg.title}*\n${msg.body}${link ? `\n${link}` : ''}`,
          ...(link ? { url: link } : {}),
          timestamp: new Date().toISOString(),
        });
      }

      const res = await fetch(cfg.url, {
        method: 'POST',
        headers,
        body,
        signal: AbortSignal.timeout(8_000),
      });

      if (!res.ok) {
        return {
          ok: false,
          status: res.status,
          error: `HTTP ${res.status}`,
        };
      }
      return { ok: true, status: res.status, error: null };
    } catch (error) {
      return {
        ok: false,
        status: null,
        error: error instanceof Error ? error.message : String(error),
      };
    }
  }
}
