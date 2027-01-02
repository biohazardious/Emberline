import { randomUUID } from 'node:crypto';
import {
  type AgentId,
  type CreateScheduledJobBody,
  CreateScheduledJobBody as CreateScheduledJobBodySchema,
  type CronOverlapPolicy,
  CronPreviewBody,
  type CronPreviewResponse,
  isKnownAgent,
  type PermissionMode,
  resolvePersona,
  type Run,
  type ScheduledJob,
  type ScheduledJobStart,
  type UpdateScheduledJobBody,
  UpdateScheduledJobBody as UpdateScheduledJobBodySchema,
} from '@emberline/protocol';
import { and, asc, desc, eq, notInArray } from 'drizzle-orm';
import type { Db } from '../db/index.js';
import { isArchived } from '../project-archive.js';
import { projects, runs as runsTable, scheduledJobs, scheduledJobStarts } from '../db/schema.js';
import { plainReason } from '../disk.js';
import { badRequest, notFound } from '../errors.js';
import { refuseUnknownRunModel } from '../factory/settings.js';
import { assertTimeZone, computeNextCronDate, previewCronRuns } from './schedule.js';
import { successorChain } from '../runs/handoff-chain.js';
import type { RunService } from '../runs/service.js';
import type { Scheduler } from '../scheduler/service.js';

export type ScheduledJobRow = typeof scheduledJobs.$inferSelect;

export { computeNextCronDate, parseCronExpression } from './schedule.js';

/** Nobody watches a scheduled run, so it may only use a mode that never stops on a permission prompt (R5). */
export const isUnattendedMode = (mode: string) => mode === 'auto' || mode === 'bypassPermissions';

/** The starts kept of each job. */
const STARTS_KEPT = 50;

export const UNATTENDED_MODE_REQUIRED =
  'Scheduled runs need Autonomous or Never ask; re-enable the job with one of them';

/** The job's own agent and model; one stored for an agent that is gone follows the persona again. */
function jobRoute(row: Pick<ScheduledJobRow, 'agent' | 'model'>): { agent: AgentId; model: string } | null {
  return row.agent && isKnownAgent(row.agent) ? { agent: row.agent, model: row.model } : null;
}

function toScheduledJob(row: ScheduledJobRow, defaultTimeZone: string): ScheduledJob {
  const route = jobRoute(row);
  return {
    id: row.id,
    projectId: row.projectId,
    name: row.name,
    cronExpr: row.cronExpr,
    prompt: row.prompt,
    permissionMode: row.permissionMode as PermissionMode,
    enabled: row.enabled,
    timeZone: row.timeZone ?? defaultTimeZone,
    overlapPolicy: row.overlapPolicy as CronOverlapPolicy,
    agent: route?.agent ?? null,
    model: route?.model ?? 'auto',
    persona: row.persona,
    onSchedule: row.onSchedule,
    hookEnabled: row.hookSecretHash !== null,
    hookLastUsedAt: row.hookLastUsedAt?.toISOString() ?? null,
    lastRunId: row.lastRunId,
    lastRunAt: row.lastRunAt?.toISOString() ?? null,
    lastError: row.lastError,
    nextRunAt: row.nextRunAt.toISOString(),
    createdAt: row.createdAt.toISOString(),
    pausedReason: !row.enabled && !isUnattendedMode(row.permissionMode) ? UNATTENDED_MODE_REQUIRED : null,
  };
}

export class CronService {
  private timer?: NodeJS.Timeout;
  private ticking = false;
  /** Jobs whose run is being created, each with its project: their `lastRunId` is still the run before. */
  private readonly starting = new Map<string, string>();

  constructor(
    private readonly db: Db,
    private readonly runs: RunService,
    private readonly scheduler?: Scheduler,
    /** Zone for jobs without their own (core's EMBERLINE_TIMEZONE / TZ). */
    private readonly defaultTimeZone = 'UTC',
    /** A job could not start and nobody was there to see it: once for each reason, until it worked again. */
    private readonly couldNotStart?: (job: ScheduledJob) => void,
  ) {}

  private zoneOf(row: Pick<ScheduledJobRow, 'timeZone'>): string {
    return row.timeZone ?? this.defaultTimeZone;
  }

  private next(row: Pick<ScheduledJobRow, 'cronExpr' | 'timeZone'>, from: Date): Date {
    return computeNextCronDate(row.cronExpr, from, this.zoneOf(row));
  }

  /** The next fire times of an expression, for the editor's preview. */
  preview(rawBody: unknown, now: Date = new Date()): CronPreviewResponse {
    const parsed = CronPreviewBody.safeParse(rawBody);
    if (!parsed.success) throw badRequest(parsed.error.issues.map((i) => i.message).join('; '));
    const timeZone = parsed.data.timeZone ?? this.defaultTimeZone;
    return {
      timeZone,
      nextRuns: previewCronRuns(parsed.data.cronExpr, timeZone, 5, now).map((d) => d.toISOString()),
    };
  }

  /**
   * Re-plans upcoming occurrences, e.g. after an upgrade changed how expressions are evaluated.
   * Occurrences already due are left alone so the next tick still fires them.
   */
  replan(now: Date = new Date()): void {
    for (const row of this.db.select().from(scheduledJobs).where(eq(scheduledJobs.enabled, true)).all()) {
      if (row.nextRunAt.getTime() <= now.getTime()) continue;
      try {
        const nextRunAt = this.next(row, now);
        if (nextRunAt.getTime() !== row.nextRunAt.getTime()) {
          this.db.update(scheduledJobs).set({ nextRunAt }).where(eq(scheduledJobs.id, row.id)).run();
        }
      } catch {
        // An expression that no longer parses keeps its old time; editing the job fixes it.
      }
    }
  }

  /**
   * Pauses enabled jobs stored with a prompting mode (older versions allowed any). They are not
   * raised to `auto`: a "Plan only" job must not start editing files after an upgrade. The job
   * list shows why each one is paused.
   */
  pauseJobsNeedingAttendance(): void {
    this.db
      .update(scheduledJobs)
      .set({ enabled: false })
      .where(
        and(
          eq(scheduledJobs.enabled, true),
          notInArray(scheduledJobs.permissionMode, ['auto', 'bypassPermissions']),
        ),
      )
      .run();
  }

  start(intervalMs = 30_000): void {
    if (this.timer) return;
    this.pauseJobsNeedingAttendance();
    this.replan();
    this.timer = setInterval(() => {
      void this.tick();
    }, intervalMs);
    this.timer.unref();
  }

  stop(): void {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = undefined;
    }
  }

  list(projectId?: string): ScheduledJob[] {
    const rows = projectId
      ? this.db
          .select()
          .from(scheduledJobs)
          .where(eq(scheduledJobs.projectId, projectId))
          .orderBy(asc(scheduledJobs.createdAt))
          .all()
      : this.db.select().from(scheduledJobs).orderBy(asc(scheduledJobs.createdAt)).all();
    return rows.map((row) => toScheduledJob(row, this.defaultTimeZone));
  }

  create(rawBody: unknown, now: Date = new Date()): ScheduledJob {
    const parsed = CreateScheduledJobBodySchema.safeParse(rawBody);
    if (!parsed.success) {
      throw badRequest(parsed.error.issues.map((i) => i.message).join('; '));
    }
    const body: CreateScheduledJobBody = parsed.data;
    const project = this.db.select().from(projects).where(eq(projects.id, body.projectId)).get();
    if (!project) throw notFound('no such project');

    if (body.timeZone) assertTimeZone(body.timeZone);
    const timeZone = body.timeZone ?? null;
    const agent = body.agent ?? null;
    const model = agent ? (body.model ?? 'auto') : 'auto';
    if (agent) refuseUnknownRunModel(this.db, { agent, model });
    const nextRunAt = computeNextCronDate(body.cronExpr, now, timeZone ?? this.defaultTimeZone);
    const id = randomUUID();
    const row: ScheduledJobRow = {
      id,
      projectId: body.projectId,
      name: body.name,
      cronExpr: body.cronExpr,
      prompt: body.prompt,
      permissionMode: body.permissionMode ?? 'auto',
      enabled: body.enabled ?? true,
      timeZone,
      overlapPolicy: body.overlapPolicy ?? 'skip',
      agent,
      model,
      persona: resolvePersona(body.persona ?? 'coder'),
      onSchedule: body.onSchedule ?? true,
      hookSecretHash: null,
      hookLastUsedAt: null,
      lastRunId: null,
      lastRunAt: null,
      lastError: null,
      nextRunAt,
      createdAt: now,
    };
    this.db.insert(scheduledJobs).values(row).run();
    return toScheduledJob(row, this.defaultTimeZone);
  }

  update(id: string, rawBody: unknown, now: Date = new Date()): ScheduledJob {
    const existing = this.db.select().from(scheduledJobs).where(eq(scheduledJobs.id, id)).get();
    if (!existing) throw notFound('no such scheduled job');

    const parsed = UpdateScheduledJobBodySchema.safeParse(rawBody);
    if (!parsed.success) {
      throw badRequest(parsed.error.issues.map((i) => i.message).join('; '));
    }
    const body: UpdateScheduledJobBody = parsed.data;
    const nextCron = body.cronExpr ?? existing.cronExpr;
    const nextEnabled = body.enabled ?? existing.enabled;
    const nextMode = body.permissionMode ?? existing.permissionMode;
    if (nextEnabled && !isUnattendedMode(nextMode)) {
      throw badRequest('Scheduled runs need Autonomous or Never ask; choose one to re-enable this job');
    }
    if (body.timeZone) assertTimeZone(body.timeZone);
    const timeZone = body.timeZone ?? existing.timeZone;
    const agent = body.agent === undefined ? existing.agent : body.agent;
    const keptModel = agent === existing.agent ? existing.model : 'auto';
    const model = agent ? (body.model ?? keptModel) : 'auto';
    if (agent && (agent !== existing.agent || model !== existing.model)) {
      refuseUnknownRunModel(this.db, { agent, model });
    }
    const onSchedule = body.onSchedule ?? existing.onSchedule;

    let nextRunAt = existing.nextRunAt;
    if (
      body.cronExpr !== undefined ||
      body.timeZone !== undefined ||
      (body.enabled === true && !existing.enabled) ||
      (onSchedule && !existing.onSchedule)
    ) {
      nextRunAt = this.next({ cronExpr: nextCron, timeZone }, now);
    }

    const patch: Partial<ScheduledJobRow> = {
      name: body.name ?? existing.name,
      cronExpr: nextCron,
      prompt: body.prompt ?? existing.prompt,
      permissionMode: nextMode,
      enabled: nextEnabled,
      timeZone,
      overlapPolicy: body.overlapPolicy ?? existing.overlapPolicy,
      agent,
      model,
      persona: body.persona ? resolvePersona(body.persona) : existing.persona,
      onSchedule,
      nextRunAt,
    };

    this.db.update(scheduledJobs).set(patch).where(eq(scheduledJobs.id, id)).run();
    const updated = this.db.select().from(scheduledJobs).where(eq(scheduledJobs.id, id)).get()!;
    return toScheduledJob(updated, this.defaultTimeZone);
  }

  remove(id: string): void {
    const existing = this.db.select().from(scheduledJobs).where(eq(scheduledJobs.id, id)).get();
    if (!existing) throw notFound('no such scheduled job');
    this.db.delete(scheduledJobs).where(eq(scheduledJobs.id, id)).run();
  }

  /** The stored job, or undefined. */
  find(id: string): ScheduledJobRow | undefined {
    return this.db.select().from(scheduledJobs).where(eq(scheduledJobs.id, id)).get();
  }

  /** Stores what a job's web address needs (see JobHookService). */
  setHook(
    id: string,
    patch: Partial<Pick<ScheduledJobRow, 'hookSecretHash' | 'hookLastUsedAt'>>,
  ): ScheduledJob {
    if (!this.find(id)) throw notFound('no such scheduled job');
    this.db.update(scheduledJobs).set(patch).where(eq(scheduledJobs.id, id)).run();
    return toScheduledJob(this.find(id)!, this.defaultTimeZone);
  }

  /** Runs of the project's jobs that are being created and may not count as runs yet. */
  startingIn(projectId: string): number {
    return [...this.starting.values()].filter((p) => p === projectId).length;
  }

  async triggerNow(id: string, now: Date = new Date()): Promise<{ job: ScheduledJob; run: Run }> {
    const row = this.db.select().from(scheduledJobs).where(eq(scheduledJobs.id, id)).get();
    if (!row) throw notFound('no such scheduled job');
    if (!isUnattendedMode(row.permissionMode)) {
      this.pause(row.id);
      throw badRequest(UNATTENDED_MODE_REQUIRED);
    }
    const run = await this.dispatchJobRun(row, now, { watched: true });
    // Deleted while its run started: the answer still tells of the run.
    const updated = this.find(id) ?? { ...row, lastRunId: run.id, lastRunAt: now, lastError: null };
    return { job: toScheduledJob(updated, this.defaultTimeZone), run };
  }

  /**
   * Evaluates all enabled scheduled jobs whose `nextRunAt <= now` and submits their runs. Quota is
   * the scheduler's business: a run whose lane is exhausted waits queued there (other providers
   * keep running), and the `skip` overlap policy sees that queued run as still going.
   */
  async tick(now: Date = new Date()): Promise<Run[]> {
    if (this.ticking) return [];
    this.ticking = true;
    const spawned: Run[] = [];
    try {
      const rows = this.db
        .select()
        .from(scheduledJobs)
        .where(and(eq(scheduledJobs.enabled, true), eq(scheduledJobs.onSchedule, true)))
        .orderBy(asc(scheduledJobs.nextRunAt))
        .all();

      for (const { id } of rows) {
        // Read again: a person may have changed, paused or deleted it while the jobs before it started.
        const row = this.find(id);
        if (!row?.enabled || !row.onSchedule || row.nextRunAt.getTime() > now.getTime()) continue;
        if (!isUnattendedMode(row.permissionMode)) {
          this.pause(row.id);
          continue;
        }
        // One job that cannot start never keeps the others from starting.
        let nextRunAt: Date;
        try {
          nextRunAt = this.next(row, now);
        } catch (error) {
          // Without a next time it would start again and again: it waits for a person.
          this.tell(this.failed(row.id, error, { enabled: false }));
          continue;
        }
        try {
          // Before the run starts, so that one that fails (e.g. a missing repo) is not tried every tick.
          this.db.update(scheduledJobs).set({ nextRunAt }).where(eq(scheduledJobs.id, row.id)).run();
        } catch {
          // A full disk, say: the job is still due, and nothing of it has started.
          continue;
        }
        if (isArchived(this.db, row.projectId)) continue;
        // B13: a long run must not pile up new worktrees every interval.
        if (row.overlapPolicy === 'skip' && this.previousRunStillGoing(row)) {
          this.note(row.id, { outcome: 'skipped', at: now });
          continue;
        }
        try {
          spawned.push(await this.dispatchJobRun(row, now));
        } catch {
          // The job keeps why (see dispatchJobRun).
        }
      }
    } finally {
      this.ticking = false;
    }
    return spawned;
  }

  /**
   * The job's last run is queued or its agent is still working (not ended, not finished), or the agent
   * that took it over is, or one is about to.
   */
  previousRunStillGoing(row: ScheduledJobRow): boolean {
    if (this.starting.has(row.id)) return true;
    if (!row.lastRunId) return false;
    const lastId = successorChain(this.db, row.lastRunId).at(-1)!;
    if (this.scheduler?.takingOver(lastId)) return true;
    const last = this.db.select().from(runsTable).where(eq(runsTable.id, lastId)).get();
    // One that waits for its limit goes on by itself, also after its agent's program ended.
    const waits = last?.state === 'rate_limited' && !last.cancelledAt;
    return Boolean(last && (waits || !last.endedAt) && last.state !== 'done' && last.state !== 'failed');
  }

  /** What came of the job's last starts, the newest first. */
  starts(id: string): ScheduledJobStart[] {
    if (!this.find(id)) throw notFound('no such scheduled job');
    return this.db
      .select()
      .from(scheduledJobStarts)
      .where(eq(scheduledJobStarts.jobId, id))
      .orderBy(desc(scheduledJobStarts.at))
      .limit(STARTS_KEPT)
      .all()
      .map(({ id: start, at, outcome, reason, runId }) => {
        const last = runId && successorChain(this.db, runId).at(-1);
        return {
          id: start,
          at: at.toISOString(),
          outcome,
          reason,
          run: last ? { id: last, status: this.runs.getRun(last).status } : null,
        };
      });
  }

  /** Keeps one start of a job; that it cannot be kept changes nothing for the job. */
  note(jobId: string, start: Omit<typeof scheduledJobStarts.$inferInsert, 'id' | 'jobId'>): void {
    try {
      this.db
        .insert(scheduledJobStarts)
        .values({ id: randomUUID(), jobId, ...start })
        .run();
      const kept = this.db
        .select({ id: scheduledJobStarts.id })
        .from(scheduledJobStarts)
        .where(eq(scheduledJobStarts.jobId, jobId))
        .orderBy(desc(scheduledJobStarts.at))
        .limit(STARTS_KEPT);
      this.db
        .delete(scheduledJobStarts)
        .where(and(eq(scheduledJobStarts.jobId, jobId), notInArray(scheduledJobStarts.id, kept)))
        .run();
    } catch {
      // A full disk, or a job deleted while its run started.
    }
  }

  private pause(id: string): void {
    this.db.update(scheduledJobs).set({ enabled: false }).where(eq(scheduledJobs.id, id)).run();
  }

  private tell(news: ScheduledJobRow | undefined): void {
    if (news) this.couldNotStart?.(toScheduledJob(news, this.defaultTimeZone));
  }

  /** Keeps why a job did not start, for its row on the page. The job, when that reason is a new one. */
  private failed(
    id: string,
    error: unknown,
    patch: Partial<ScheduledJobRow> = {},
  ): ScheduledJobRow | undefined {
    this.note(id, { outcome: 'failed', at: new Date(), reason: plainReason(error) });
    try {
      const before = this.find(id)?.lastError;
      this.db
        .update(scheduledJobs)
        .set({ ...patch, lastError: plainReason(error) })
        .where(eq(scheduledJobs.id, id))
        .run();
      const row = this.find(id);
      return row?.lastError !== before ? row : undefined;
    } catch {
      // A disk that is full keeps nothing; the page says so itself.
      return undefined;
    }
  }

  /**
   * Submits the job's run; `prompt` replaces the job's own when a caller's text goes with it.
   * `watched`: a person started it and sees the answer.
   */
  async dispatchJobRun(
    row: ScheduledJobRow,
    now: Date,
    { prompt = row.prompt, watched = false }: { prompt?: string; watched?: boolean } = {},
  ): Promise<Run> {
    this.starting.set(row.id, row.projectId);
    try {
      return await this.submitJobRun(row, now, prompt);
    } catch (error) {
      const news = this.failed(row.id, error);
      if (!watched) this.tell(news);
      throw error;
    } finally {
      this.starting.delete(row.id);
    }
  }

  private async submitJobRun(row: ScheduledJobRow, now: Date, prompt: string): Promise<Run> {
    const input = {
      projectId: row.projectId,
      prompt,
      ...jobRoute(row),
      persona: row.persona,
      permissionMode: row.permissionMode as PermissionMode,
    };
    const origin = { unattended: 'cron' } as const;
    const run = this.scheduler
      ? await this.scheduler.submit(input, origin)
      : await this.runs.enqueue(input, origin);
    this.note(row.id, { outcome: 'started', at: now, runId: run.id });
    // Its schedule may have changed while the run started.
    const current = this.find(row.id);
    if (current)
      this.db
        .update(scheduledJobs)
        .set({
          lastRunId: run.id,
          lastRunAt: now,
          lastError: null,
          nextRunAt: this.next(current, now),
        })
        .where(eq(scheduledJobs.id, row.id))
        .run();
    return run;
  }
}
