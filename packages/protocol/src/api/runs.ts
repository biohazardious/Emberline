/** API contracts: runs. */
import { z } from 'zod';
import { AgentPersona } from './personas.js';
import { PermissionMode } from './projects.js';
import { MODEL_ID_RE } from './model-catalog.js';
import { RunStatus } from './run-status.js';

export * from './model-catalog.js';
export * from './provider-registry.js';

/** A run's prompt limit (CreateRunBody): a ticket prompt with its context, a successor's with the handoff context. */
export const RUN_PROMPT_MAX = 20_000;

/**
 * Mirrors `AgentState` in @emberline/adapter-sdk. `queued` waits for a free slot (and quota);
 * `rate_limited` waits for the usage window to reset.
 */
export const RunState = z.enum([
  'queued',
  'starting',
  'working',
  'waiting_input',
  'rate_limited',
  'done',
  'failed',
]);
export type RunState = z.infer<typeof RunState>;

/** Supported CLI coding agent adapters. */
export const AgentId = z.enum(['claude', 'antigravity', 'copilot', 'codex', 'aider', 'opencode']);
export type AgentId = z.infer<typeof AgentId>;

/**
 * A run row keeps the agent it ran on as a plain string, and an older core may have stored one that
 * is gone now (Gemini CLI). Every lookup keyed by a run's agent checks it here first.
 */
export function isKnownAgent(agent: string): agent is AgentId {
  return AgentId.safeParse(agent).success;
}

/** A model id: `auto` or a CLI-reported id. The pattern keeps ids safe to pass as one shell word. */
export const AgentModelId = z.union([z.literal('auto'), z.string().regex(MODEL_ID_RE)]);
export type AgentModelId = string;

/** Capability tier and 1-5 star rank for the multi-provider model matrix. */
export const ModelCapabilityTier = z.enum(['high', 'medium', 'low']);
export type ModelCapabilityTier = z.infer<typeof ModelCapabilityTier>;

export const RunTelemetry = z.object({
  runId: z.string(),
  inputTokens: z.number().int().nonnegative(),
  outputTokens: z.number().int().nonnegative(),
  cachedTokens: z.number().int().nonnegative(),
  totalTokens: z.number().int().nonnegative(),
  toolCalls: z.number().int().nonnegative(),
  durationSec: z.number().int().nonnegative(),
  isEstimated: z.boolean(),
  /** How fast a local model wrote, where its CLI times it. */
  tokensPerSecond: z.number().nonnegative().nullable().default(null),
});
export type RunTelemetry = z.infer<typeof RunTelemetry>;

/** Why a run needs a person, in the order core checks them (apps/core/src/runs/attention.ts). */
export const RunAttentionReason = z.enum([
  'question',
  'permission',
  'stalled',
  'token_limit',
  'held',
  'blocked',
  'failed',
  'rate_limited',
]);
export type RunAttentionReason = z.infer<typeof RunAttentionReason>;

export const RunAttention = z.object({
  reason: RunAttentionReason,
  /** The question/permission message, hold label, blockers joined or failure reason. */
  detail: z.string().nullable(),
  /** ISO time of the triggering event. */
  since: z.string(),
  /** `${runId}:${reason}:${eventId}`: the same for every read of the same occurrence. */
  occurrence: z.string(),
});
export type RunAttention = z.infer<typeof RunAttention>;

/** Labels of the pipeline notes that hold a finished run for a person (HOLD_EVENTS, minus the nudge). */
export const HOLD_LABELS: Readonly<Record<string, string>> = {
  merge_failed: 'Merge failed',
  secret_guard_blocked: 'Secret found in the diff',
  slop_guard_blocked: 'Quality guard blocked',
  critic_blocked: 'Code audit asked for changes',
  build_gate_error: 'Build checks could not run',
  build_gate_failed: 'Build checks failed',
  build_unchecked: 'Nothing was checked',
  pull_request_failed: 'Pull request not opened',
  completion_missing: 'No completion signal',
  completion_blocked: 'Blocked',
  review_blocked: 'Blocking review comments',
  no_changes: 'Finished without changes',
  browser_check: 'The check gave no result',
  group_plan_ready: 'The plan is ready',
  group_plan_missing: 'No plan came out',
  pipeline_interrupted: 'Checks cut off by an update',
};

/** The first line of the worktree.yml check's `build_gate_failed` note (`output`), before the errors. */
export const WORKTREE_YML_INVALID = '.emberline/worktree.yml is not valid:';
/** What the worktree-commands check's note (`output`) says it asks for, in every release that wrote one. */
const WORKTREE_COMMANDS_ASK =
  'this ticket asks for the setup, build, lint and test commands and the preview service';

/**
 * Which worktree check a `build_gate_failed` note is about; null for an ordinary failed build and
 * other notes. Notes from before 0.5.0 named no check: those are told apart by their output.
 */
export function worktreeCheckOf(type: string, payload: unknown): 'worktree_yml' | 'worktree_commands' | null {
  if (type !== 'build_gate_failed') return null;
  const p = (payload ?? null) as { check?: unknown; output?: unknown } | null;
  if (p?.check === 'worktree_yml' || p?.check === 'worktree_commands') return p.check;
  if (p?.check !== undefined || typeof p?.output !== 'string') return null;
  if (p.output.startsWith(WORKTREE_YML_INVALID)) return 'worktree_yml';
  if (p.output.includes(WORKTREE_COMMANDS_ASK)) return 'worktree_commands';
  return null;
}

/**
 * Why a `browser_check` note holds a run; `no_result`: the agent ended without saying how the check went,
 * `left_files`: it passed, but its agent changed files, which nobody asked for.
 */
export type BrowserCheckHold = 'problems' | 'not_tested' | 'no_result' | 'left_files';
const BROWSER_CHECK_LABELS: Readonly<Record<string, string>> = {
  problems: 'Problems found',
  not_tested: 'The app was not tested',
  left_files: 'The check changed files',
};

/** The labels of every hold by a browser check: they say how the check went, not what stopped a merge. */
export const BROWSER_CHECK_HOLDS: ReadonlySet<string> = new Set([
  ...Object.values(BROWSER_CHECK_LABELS),
  HOLD_LABELS.browser_check!,
]);

/** The labels of the holds of a plan for a group: there is nothing to merge. */
export const GROUP_PLAN_HOLDS: ReadonlySet<string> = new Set([
  HOLD_LABELS.group_plan_ready!,
  HOLD_LABELS.group_plan_missing!,
]);

/** The label of a run that was started to plan only and has: it may not change anything yet. */
export const PLAN_ONLY_HOLD = 'Planned, nothing changed yet';

/**
 * A hold's label: the worktree config checks (both are `build_gate_failed` notes) and the outcomes of a
 * browser check have their own; every other hold uses HOLD_LABELS.
 */
export function holdLabelOf(type: string, payload: unknown): string {
  const check = worktreeCheckOf(type, payload);
  if (check === 'worktree_yml') return 'Worktree config is not valid';
  if (check === 'worktree_commands') return 'Worktree commands are missing';
  if (type === 'no_changes' && (payload as { planOnly?: unknown } | null)?.planOnly === true)
    return PLAN_ONLY_HOLD;
  if (type === 'secret_guard_blocked' && (payload as { unread?: unknown } | null)?.unread === true)
    return 'The changes could not be checked for secrets';
  if (type === 'critic_blocked' && (payload as { unread?: unknown } | null)?.unread === true)
    return 'The review by another agent failed';
  if (type === 'browser_check') {
    const outcome = String((payload as { outcome?: unknown } | null)?.outcome);
    if (Object.hasOwn(BROWSER_CHECK_LABELS, outcome)) return BROWSER_CHECK_LABELS[outcome]!;
  }
  return HOLD_LABELS[type] ?? 'Held for review';
}

/** First line of the request that goes to an agent whose work failed the project's checks. */
export const CHECKS_FAILED_REQUEST =
  "Emberline ran the project's checks (build, lint and tests) on your work, and they failed:";

/** Openings of the requests Emberline writes to an agent by itself. */
const EMBERLINE_REQUESTS = [
  CHECKS_FAILED_REQUEST,
  'The plan is accepted. You may change files and run commands now',
  '[Worktree config check]',
  '[Worktree commands]',
  'You stopped without calling `ticket_complete`.',
  'Autonomous Factory Mode: ',
  '🚨 [PRE-COMMIT SECRET & CREDENTIAL GUARD BLOCK',
  '[Anti-AI-Slop & Code Hygiene Gate',
  '[Cross-Provider Review ',
  '[Code Audit ',
  '[Review by ',
  'You were cut off in the middle of this task because Emberline restarted',
];

/** How a prompt begins that carries a task over to a new session, and to another agent. */
export const HANDOFF_SAME_AGENT = 'Your previous session on this task ended';
export const HANDOFF_OTHER_AGENT = 'You are taking over a task from another agent';
/** The last paragraph of such a prompt; what a person asked for comes after it. */
export const HANDOFF_CLOSING =
  'Check the current state of the files first, keep the work that is already done, do not redo finished steps, and complete the task.';

/** What follows the handoff in such a prompt, empty when nothing does; any other prompt as it is. */
export function successorExtra(prompt: string): string {
  if (!prompt.startsWith(HANDOFF_SAME_AGENT) && !prompt.startsWith(HANDOFF_OTHER_AGENT)) return prompt;
  const closing = prompt.lastIndexOf(HANDOFF_CLOSING);
  return closing < 0 ? prompt : prompt.slice(closing + HANDOFF_CLOSING.length).trim();
}

/** Whether Emberline wrote this message to the agent, not the person. */
export function isEmberlineRequest(prompt: string): boolean {
  const words = successorExtra(prompt);
  return (!words && prompt !== '') || EMBERLINE_REQUESTS.some((opening) => words.startsWith(opening));
}

/** One way out of a hold, best first (apps/core/src/runs/recovery.ts). */
export const RecoverySuggestion = z.object({
  /** Stable per kind, e.g. `resolve_conflicts`. */
  id: z.string(),
  kind: z.enum(['prompt', 'discard', 'merge', 'manual', 'open_review', 'run_checks', 'start_work']),
  /** Button text. */
  label: z.string(),
  /** One line under the button. */
  detail: z.string().nullable(),
  /** Kind `prompt`: the prefilled, editable text for the agent. */
  prompt: z.string().nullable(),
  /** Files the suggestion is about (conflicts, for `manual`). */
  files: z.array(z.string()),
  /** Kind `manual`: copyable git commands. */
  commands: z.array(z.string()),
});
export type RecoverySuggestion = z.infer<typeof RecoverySuggestion>;

/** How a recovery prompt reaches an agent: the run's own session, a successor on the same branch, or not at all. */
export const RecoveryDelivery = z.enum(['session', 'successor', 'none']);
export type RecoveryDelivery = z.infer<typeof RecoveryDelivery>;

/** Why a held run is held and what a person can do about it (`GET /api/runs/:id/recovery`). */
export const RunRecovery = z.object({
  /** The hold note's type (HOLD_EVENTS); not shown to people. */
  hold: z.string(),
  /** HOLD_LABELS text. */
  label: z.string(),
  /** One plain sentence. */
  why: z.string(),
  /** What the failed checks printed, shortened around their errors. */
  output: z.string().optional(),
  /** The branch a merge goes into, as `why` names it. */
  mainBranch: z.string().optional(),
  delivery: RecoveryDelivery,
  /** At most three, best first. */
  suggestions: z.array(RecoverySuggestion).max(3),
});
export type RunRecovery = z.infer<typeof RunRecovery>;

/** Recovery suggestions that are a form for the person to fill in (an empty answer), never sent as they are. */
export const NEEDS_PERSON_INPUT: ReadonlySet<string> = new Set(['answer_blockers']);

/** `POST /api/runs/:id/recover`: the prompt to deliver. */
export const RecoverRequest = z.object({ text: z.string().trim().min(1).max(RUN_PROMPT_MAX) });
export type RecoverRequest = z.input<typeof RecoverRequest>;

/** One of the two agents on the same task. */
export const Contender = z.enum(['a', 'b']);
export type Contender = z.infer<typeof Contender>;

/** A message kept for a working agent until it has finished its turn. */
export const NextMessage = z.object({
  id: z.string(),
  text: z.string(),
  at: z.string(),
  /** Why it could not be delivered; it then waits for a person. */
  error: z.string().nullable(),
  /**
   * Set right before it is handed over, to the run's newest event then. Still there with nobody handing
   * it over, it may have reached the agent: it is never sent again without a person.
   */
  handedOverAfter: z.number().optional(),
});
export type NextMessage = z.infer<typeof NextMessage>;

export const NextMessageBody = z.object({
  text: z.string().trim().min(1).max(20_000),
  /** The id of the waiting message this one is the new text of; refused once that one was sent. */
  replaces: z.string().optional(),
});
export type NextMessageBody = z.infer<typeof NextMessageBody>;

/** When a run's question should come back. */
export const RunReminderBody = z.object({ at: z.iso.datetime() });
export type RunReminderBody = z.infer<typeof RunReminderBody>;

/** The waiting message to send now or to remove. */
export const NextMessageRef = z.object({ id: z.string() });

export const Run = z.object({
  id: z.string(),
  projectId: z.string(),
  /** Ticket this run works on; null for ad-hoc runs. */
  ticketId: z.string().nullable(),
  /** Display title ("DP-1 Fix login" for a ticket run, else the prompt's first line); null without either. */
  title: z.string().nullable(),
  agent: z.string(),
  persona: AgentPersona,
  state: RunState,
  prompt: z.string(),
  permissionMode: PermissionMode,
  /** Null when the project is not a git repository (the run works in the project directory). */
  branch: z.string().nullable(),
  worktreePath: z.string(),
  terminalId: z.string().nullable(),
  agentSessionId: z.string().nullable(),
  /** Last hook / system event type, for display. */
  lastEvent: z.string().nullable(),
  stateChangedAt: z.string(),
  createdAt: z.string(),
  endedAt: z.string().nullable(),
  /** True when an ended run can be continued with `claude --resume` (a session id is known). */
  resumable: z.boolean(),
  /**
   * Set while its CLI works through one prompt, after which it exits: a message reaches it only once
   * the run has ended.
   */
  oneShot: z.literal(true).optional(),
  /** What a person wrote for its next turn, until the agent gets it. */
  nextMessage: NextMessage.optional(),
  /** The user stopped this run; it ended as `failed` (or `done` if its work was finished) and never resumes. */
  cancelled: z.boolean(),
  /**
   * Set while the run waits (as `rate_limited`) to retry a turn that died on a temporary provider
   * error: the attempt number (1-based), the most attempts made and when it retries. Attempt 0: no error,
   * it goes on by itself after a restart or once its agent is signed in again.
   */
  autoRetry: z
    .object({ attempt: z.number().int(), max: z.number().int(), at: z.string() })
    .nullable()
    .optional(),
  /** Model the run was started with; null on runs from before 0.2.0 without a route tag. */
  model: z.string().nullable().default(null),
  credential: z.enum(['login', 'api_key', 'credits']).default('login'),
  /** The run's fallback chain (snapshot at enqueue) and the step it is on. */
  routes: z
    .array(
      z.object({ agent: z.string(), model: z.string(), credential: z.enum(['login', 'api_key', 'credits']) }),
    )
    .default([]),
  routeIndex: z.number().int().default(0),
  /** Run this one continues after a handoff, and the run that took over from this one. */
  predecessorRunId: z.string().nullable().default(null),
  handedOffTo: z.string().nullable().default(null),
  /** Which of the two agents on one task it is; set until a person keeps one result (api/two-agents.ts). */
  contender: Contender.nullable().default(null),
  /** What the run needs from a person, or null; computed by core per read. */
  attention: RunAttention.nullable().default(null),
  /** Done, its ticket waits in Review and nothing holds it. */
  reviewReady: z.boolean().default(false),
  /** How many open tasks wait for this one's task, directly or through others; only while a person can move it on. */
  holdsUp: z.number().int().optional(),
  /** The one status people see, derived from everything above; computed by core per read. */
  status: RunStatus,
  /** Token & tool execution telemetry (no monetary pricing). */
  telemetry: RunTelemetry.optional(),
});
export type Run = z.infer<typeof Run>;

/** Where a recovery prompt went; `run` is the run that got it (the successor when continued). */
export const RecoverResponse = z.object({
  delivery: z.enum(['session', 'successor']),
  run: Run,
});
export type RecoverResponse = z.infer<typeof RecoverResponse>;

export const CreateRunBody = z.object({
  projectId: z.string().min(1),
  agent: AgentId.default('claude'),
  model: AgentModelId.default('auto'),
  persona: AgentPersona.default('coder'),
  prompt: z.string().trim().max(RUN_PROMPT_MAX).default(''),
  permissionMode: PermissionMode.default('default'),
});
export type CreateRunBody = z.input<typeof CreateRunBody>;

export const HandoffBody = z.object({
  route: z.object({
    agent: AgentId,
    model: AgentModelId,
    credential: z.enum(['login', 'api_key', 'credits']).default('login'),
  }),
});
export type HandoffBody = z.input<typeof HandoffBody>;

export const RunEvent = z.object({
  id: z.number().int(),
  runId: z.string(),
  ts: z.string(),
  source: z.enum(['hook', 'transcript', 'screen', 'user', 'system']),
  type: z.string(),
  state: RunState.nullable(),
  payload: z.unknown(),
});
export type RunEvent = z.infer<typeof RunEvent>;

export const RunDetail = Run.extend({
  events: z.array(RunEvent),
  /** The agent's last answer in full (from the transcript when the hook copy was truncated). */
  finalMessage: z.string().nullable().default(null),
  /** The terminal's last screen, kept when its session closed; null while it is still open. */
  lastScreen: z.string().nullable().default(null),
  /** The run's work was merged into main (by the factory or a person) at least once. */
  mergedIntoMain: z.boolean().optional(),
});
export type RunDetail = z.infer<typeof RunDetail>;

/** Continue a rate-limited or ended run; defaults to a generic "continue" prompt. */
export const ResumeRunBody = z.object({ text: z.string().trim().max(20_000).optional() });
export type ResumeRunBody = z.input<typeof ResumeRunBody>;

export const PruneWorktreeBody = z.object({
  /** Remove the worktree even when it holds uncommitted changes or commits not in the default branch. */
  force: z.boolean().default(false),
});
export type PruneWorktreeBody = z.input<typeof PruneWorktreeBody>;

export const GarbageCollectRunsBody = z.object({
  projectId: z.string().min(1).optional(),
  /** Number of most-recent completed runs to retain (0 = purge all completed/failed runs). */
  keepRecent: z.number().int().min(0).max(500).default(0),
  /** Whether to also delete failed runs. Defaults to true. */
  includeFailed: z.boolean().default(true),
  /** Whether to prune git worktrees of removed runs. Defaults to true. */
  pruneWorktrees: z.boolean().default(true),
});
export type GarbageCollectRunsBody = z.input<typeof GarbageCollectRunsBody>;

export const GarbageCollectRunsResponse = z.object({
  removedRuns: z.number().int(),
  closedSessions: z.number().int(),
  prunedWorktrees: z.number().int(),
  /**
   * Finished runs whose worktree (and run row) were kept because removing it could lose work.
   * `archive_pending`: its build outputs could not be archived within the request's time budget.
   * `archive_failed`: some of them could not be copied; it is tried for a day.
   * `archive_no_room`: the disk or the project's quota had no room for some of them.
   * `teardown_running`: its worktree.yml teardown outlasted the request's time budget; the worktree
   * is pruned and the run removed in the background once it ends.
   * `prune_running`: a prune of its worktree was running; the prune removes the worktree, and the next
   * clean-up removes the run. `prune_failed`: its folder could not be deleted; both stay until it can.
   */
  keptWorktrees: z
    .array(
      z.object({
        runId: z.string(),
        reason: z.enum([
          'uncommitted_changes',
          'unmerged_commits',
          'in_review',
          'archive_pending',
          'archive_failed',
          'archive_no_room',
          'teardown_running',
          'prune_running',
          'prune_failed',
        ]),
      }),
    )
    .default([]),
  remainingRuns: z.number().int(),
});
export type GarbageCollectRunsResponse = z.infer<typeof GarbageCollectRunsResponse>;
