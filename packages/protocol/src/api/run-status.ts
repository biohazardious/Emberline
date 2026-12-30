/**
 * API contract: the one status a person sees for a run, a task or a project. `RunState` stays the
 * internal state machine; every surface and notification reads this instead (docs/DESIGN.md §3.4).
 */
import { z } from 'zod';

/** Most urgent first: the order a task or project takes its status from its runs, and Home its groups. */
export const RUN_STATUS_KINDS = ['needs_you', 'ready', 'working', 'waiting', 'done'] as const;
export const RunStatusKind = z.enum(RUN_STATUS_KINDS);
export type RunStatusKind = z.infer<typeof RunStatusKind>;

export const RunStatusReason = z.enum([
  // needs_you: only a person can go on
  'question',
  'permission',
  'stalled',
  'token_limit',
  'held',
  'blocked',
  'failed',
  // ready
  'finished',
  'compare',
  // working
  'starting',
  'running',
  'checks',
  // waiting: what for
  'slot',
  /** Nothing new starts until a person allows it again. */
  'finishing',
  /** The server's disk is almost full; it starts by itself once there is room. */
  'disk',
  'usage_limit',
  /** The monthly cost limit is reached, and it works on an API key. */
  'cost_limit',
  'server_away',
  'server_busy',
  'retry',
  /** It was cut off by a restart, or its agent is signed in again, and it goes on by itself. */
  'goes_on',
  /** Its checks could not run and are tried again. */
  'checks_retry',
  'dependency',
  'first_message',
  /** A person asked to be reminded of its question later. */
  'reminder',
  'other_agent',
  // done
  'merged',
  'merged_automatically',
  'dismissed',
  /** It looked for ideas or wrote the plan, and changed no other file: its work is in Plan. */
  'planned',
  'undone',
  'stopped',
  'handed_off',
  'superseded',
  'not_kept',
  'closed',
  'failed_earlier',
]);
export type RunStatusReason = z.infer<typeof RunStatusReason>;

/**
 * Why an agent could not work, where Emberline knows what a person can do about it: its sign-in is
 * missing or expired, its CLI is not on the runner, its account has nothing left, the chosen model is
 * not offered, or the person's own model server cannot be used.
 */
export const RunCause = z.enum(['sign_in', 'not_installed', 'no_usage_left', 'model_gone', 'model_server']);
export type RunCause = z.infer<typeof RunCause>;

/** The detail of a run that waits for the cost limit of its project, not the one for all work. */
export const PROJECT_COST_LIMIT = 'project';

export const RunStatus = z.object({
  kind: RunStatusKind,
  reason: RunStatusReason,
  /** The question, permission text, hold label, blockers or failure; what a waiting run waits for. */
  detail: z.string().nullable(),
  /** What kept the agent from working, when it is one a person can solve. */
  cause: RunCause.optional(),
  /** ISO time the run got this status. */
  since: z.string(),
  /** ISO time a waiting run goes on by itself; null when nobody knows. */
  until: z.string().nullable(),
  /** Whether a person has looked at the run since it finished. */
  seen: z.boolean(),
});
export type RunStatus = z.infer<typeof RunStatus>;

/** The words for each status, the same on every surface and in every notification. */
export const RUN_STATUS_LABELS: Readonly<Record<RunStatusKind, string>> = {
  needs_you: 'Needs you',
  ready: 'Ready to review',
  working: 'Working',
  waiting: 'Waiting',
  done: 'Done',
};

/** The one action a status asks for; working, waiting and done ask for none. */
export function runStatusAction(
  status: Pick<RunStatus, 'kind' | 'reason'>,
): 'answer' | 'fix' | 'review' | null {
  if (status.kind === 'ready') return 'review';
  if (status.kind !== 'needs_you') return null;
  return status.reason === 'question' || status.reason === 'permission' ? 'answer' : 'fix';
}

/** The status of several runs or tasks together: the most urgent one; null without any. */
export function rollupStatus(kinds: Iterable<RunStatusKind>): RunStatusKind | null {
  const present = new Set(kinds);
  return RUN_STATUS_KINDS.find((kind) => present.has(kind)) ?? null;
}
