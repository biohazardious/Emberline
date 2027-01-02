/** API contracts: scheduled / cron agent jobs (Phase 2.2). */
import { z } from 'zod';
import { AgentPersona } from './personas.js';
import { PermissionMode } from './projects.js';
import { AgentId, AgentModelId } from './runs.js';
import { RunStatus } from './run-status.js';

/**
 * What a due job does while its previous run is still going: `skip` this occurrence (default) or
 * `queue` another run anyway.
 */
export const CronOverlapPolicy = z.enum(['skip', 'queue']);
export type CronOverlapPolicy = z.infer<typeof CronOverlapPolicy>;

/** Nobody watches a scheduled run, so it may never stop on a permission prompt. */
export const CronPermissionMode = z.enum(['auto', 'bypassPermissions']);
export type CronPermissionMode = z.infer<typeof CronPermissionMode>;

const TimeZoneName = z.string().trim().min(1).max(64);

export const ScheduledJob = z.object({
  id: z.string(),
  projectId: z.string(),
  name: z.string(),
  cronExpr: z.string(),
  prompt: z.string(),
  permissionMode: PermissionMode,
  enabled: z.boolean(),
  /** IANA zone the expression is evaluated in. */
  timeZone: z.string(),
  overlapPolicy: CronOverlapPolicy,
  /** The agent its runs use, and no other; null follows Settings → Agent per persona. */
  agent: AgentId.nullable(),
  /** `auto` unless `agent` is set. */
  model: AgentModelId,
  /** Whose instructions, and agents, its runs follow. */
  persona: AgentPersona,
  /** False: only its web address (or a person) starts it; `cronExpr` and `nextRunAt` then mean nothing. */
  onSchedule: z.boolean(),
  /** Its web address starts it (`POST /api/hooks/jobs/:id` with the secret). */
  hookEnabled: z.boolean(),
  /** When the web address last started it. */
  hookLastUsedAt: z.string().nullable(),
  lastRunId: z.string().nullable(),
  lastRunAt: z.string().nullable(),
  /** Why its last start failed; null once one worked again. */
  lastError: z.string().nullable(),
  nextRunAt: z.string(),
  createdAt: z.string(),
  /**
   * Set when the job is paused because its stored permission mode is not allowed for scheduled runs
   * (older versions allowed any mode). Re-enabling it needs `auto` or `bypassPermissions`.
   */
  pausedReason: z.string().nullable(),
});
export type ScheduledJob = z.infer<typeof ScheduledJob>;

export const CreateScheduledJobBody = z.object({
  projectId: z.string().min(1),
  name: z.string().trim().min(1).max(200),
  cronExpr: z.string().trim().min(1).max(100),
  prompt: z.string().trim().min(1).max(20_000),
  permissionMode: CronPermissionMode.default('auto'),
  enabled: z.boolean().default(true),
  /** Defaults to core's zone (`EMBERLINE_TIMEZONE` / `TZ`). */
  timeZone: TimeZoneName.optional(),
  overlapPolicy: CronOverlapPolicy.default('skip'),
  agent: AgentId.nullable().default(null),
  model: AgentModelId.default('auto'),
  persona: AgentPersona.default('coder'),
  onSchedule: z.boolean().default(true),
});
export type CreateScheduledJobBody = z.input<typeof CreateScheduledJobBody>;

export const UpdateScheduledJobBody = z
  .object({
    name: z.string().trim().min(1).max(200),
    cronExpr: z.string().trim().min(1).max(100),
    prompt: z.string().trim().min(1).max(20_000),
    permissionMode: CronPermissionMode,
    enabled: z.boolean(),
    timeZone: TimeZoneName,
    overlapPolicy: CronOverlapPolicy,
    /** Without a `model` beside it, the model goes back to `auto`. */
    agent: AgentId.nullable(),
    model: AgentModelId,
    persona: AgentPersona,
    onSchedule: z.boolean(),
  })
  .partial();
export type UpdateScheduledJobBody = z.input<typeof UpdateScheduledJobBody>;

/** GET /api/cron/:id/starts: one time a job was due or started by hand, the newest first. */
export const ScheduledJobStart = z.object({
  id: z.string(),
  at: z.string(),
  /** `skipped`: the run before was still going. */
  outcome: z.enum(['started', 'skipped', 'failed']),
  /** Why it could not start. */
  reason: z.string().nullable(),
  /** What it started, or the agent that took over from it; null also when it was cleaned up since. */
  run: z.object({ id: z.string(), status: RunStatus }).nullable(),
});
export type ScheduledJobStart = z.infer<typeof ScheduledJobStart>;

/** Something that starts by itself, at its next time. */
export const UpcomingStart = z.object({
  kind: z.enum(['schedule', 'task', 'analysis']),
  id: z.string(),
  title: z.string(),
  /** The task's key; null for a schedule. */
  key: z.string().nullable(),
  projectId: z.string(),
  projectName: z.string(),
  at: z.string(),
});
export type UpcomingStart = z.infer<typeof UpcomingStart>;

export const CronPreviewBody = z.object({
  cronExpr: z.string().trim().min(1).max(100),
  timeZone: TimeZoneName.optional(),
});
export type CronPreviewBody = z.input<typeof CronPreviewBody>;

export const CronPreviewResponse = z.object({
  timeZone: z.string(),
  nextRuns: z.array(z.string()),
});
export type CronPreviewResponse = z.infer<typeof CronPreviewResponse>;

/** Path of a job's web address; the job's id follows. */
export const JOB_HOOK_PATH = '/api/hooks/jobs/';

/** Answer to turning a job's web address on or renewing its secret: the only time the secret is shown. */
export const JobHookSecret = z.object({ job: ScheduledJob, secret: z.string() });
export type JobHookSecret = z.infer<typeof JobHookSecret>;
