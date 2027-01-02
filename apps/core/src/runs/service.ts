import { createHash, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import { EventEmitter } from 'node:events';
import { existsSync } from 'node:fs';
import { rm } from 'node:fs/promises';
import { availableParallelism } from 'node:os';
import path from 'node:path';
import type { Readable } from 'node:stream';
import { stripVTControlCharacters } from 'node:util';
import { isPermissionNotification, type PermissionPrompt, type RateLimitInfo } from '@emberline/adapter-sdk';
import { CONTINUE_PROMPT, personaBrief } from '@emberline/adapter-claude';
import { withCurrentGroupContext } from '../project-groups/context.js';
import { refuseArchived } from '../project-archive.js';
import { currentInstructions, instructionsText } from '../project-groups/guidance.js';
import {
  type Contender,
  type AgentId,
  isKnownAgent,
  AgentPreviewBody,
  type AgentPreviewResponse,
  type AgentModelId,
  type AgentPersona,
  findPersona,
  resolvePersona,
  type BrowserAgentAction,
  type AgentTestAccounts,
  BrowserCheckResult,
  isBrowserCheck,
  type RunBrowser,
  type ComposePreviewEnvironment,
  type ComposePreviewEnvironmentsResponse,
  type CreateRunBody,
  type Credential,
  CreateRunBody as CreateRunBodySchema,
  type DiffScope,
  COMPOSE_SERVICE_NAME,
  type DockerCleanupResponse,
  type DockerOverview,
  type DockerProjectActionResponse,
  type DockerProjectLogsResponse,
  type GarbageCollectRunsBody,
  GarbageCollectRunsBody as GarbageCollectRunsBodySchema,
  type GarbageCollectRunsResponse,
  type GitCommitBody,
  type GitCommitResponse,
  type GitPushResponse,
  type GitStageBody,
  type HookEnvelope,
  type PermissionMode,
  PROVIDER_RUNTIME,
  type PruneWorktreeBody,
  PruneWorktreeBody as PruneWorktreeBodySchema,
  type PruneWorktreeResponse,
  type Route,
  type Run,
  type RunArtifact,
  type RunBuildOutput,
  type RunBuildOutputsResponse,
  type RunDetail,
  type RunDiffSummary,
  type RunEvent,
  type RunFileDiff,
  type RunPreviewStatus,
  type RunState,
  sameRoute,
  withoutGroupContext,
  type SessionInfo,
  type RunTelemetry,
  type StartPreviewBody,
  StartPreviewBody as StartPreviewBodySchema,
  type ProjectUsageDay,
  TicketCompleteBody,
  type TicketCompletion,
  type TokenLimitPause,
  UNSEEN_CHECK_SUMMARY,
  isComposeService,
  type WorktreeComposeService,
  DOCKER_ENGINE_NOT_ANSWERED_TEXT,
  DOCKER_ENGINE_UNREACHABLE_HINT,
  dockerEngineOffText,
  withHint,
  type AskUserQuestionSummary,
  isLocalModel,
  localModelName,
} from '@emberline/protocol';
import {
  and,
  asc,
  desc,
  eq,
  gt,
  gte,
  inArray,
  isNotNull,
  isNull,
  lt,
  lte,
  ne,
  notInArray,
  or,
  type SQL,
  sql,
} from 'drizzle-orm';
import type { CoreConfig } from '../config.js';
import { usesTypeScript } from '../factory/typescript.js';
import {
  composeDownArgs,
  composeLogsArgs,
  engineHostName,
  isCoreJobComposeProject,
  isEmberlineComposeProject,
} from '../docker/compose.js';
import {
  CLEANUP_DOWN,
  type ComposePreviewTiming,
  composeDown,
  composeProjects,
  composeServiceStatus,
  DEFAULT_COMPOSE_PREVIEW_TIMING,
  dockerQuery,
  pruneImages,
  reclaimFiles,
  runComposePreview,
  settlesWithin,
} from '../docker/compose-preview.js';
import { composeValuesEnv } from '../docker/compose-values.js';
import {
  composeProjectName,
  DOCKER_PROMPT_PARAGRAPH,
  DockerEngine,
  mainComposeProjectName,
  mainPreviewComposeProjectName,
  previewComposeProjectName,
} from '../docker/engine.js';
import { dockerAllowed, NO_DOCKER_PROMPT } from '../docker/allowed.js';
import { MAX_LISTED_ENVIRONMENTS, toComposeEnvironment } from './compose-environments.js';
import {
  buildDockerProjects,
  composeProjectsInUse,
  gatherDockerInventory,
  type OwnershipFacts,
  type OwnershipRun,
  resolveDockerOwner,
} from '../docker/inventory.js';
import { LinkedPreviews, type PreviewRoom, serverMemory, shortOfMemory } from './linked-previews.js';
import { chosenPage, composeEngineOffMessage, composePreviewLabel, MainPreviews } from './main-preview.js';
import { previewUrl } from './preview-url.js';
import { type AttentionFacts, attachAttention, loadAttentionFacts } from './attention.js';
import { BRANCH_NOTE } from './branching.js';
import {
  CUT_OFF_DELAYS_MS,
  CUT_OFF_EVENTS,
  CUT_OFF_PROMPT,
  endedOnError,
  GAVE_UP_STUCK_EVENT,
  goesOnPayload,
  goOnAs,
  PROGRAM_ENDED_EVENT,
  PROGRAMS_ENDED_MAX,
  SIGNED_IN_EVENT,
  SIGN_IN_TRIES,
  startedOnRequest,
  STUCK_EVENT,
  STUCK_PROMPT,
  STUCK_TRIES,
  stuckHow,
  TERMINAL_CLOSED_EVENT,
  terminalClosed,
  timesGoneOn,
  unreadRequest,
  waitsAfterCutOff,
  type CutOffEvent,
} from './cut-off.js';
import { endProcesses, listRunProcesses, programName, type RunProcess } from './processes.js';
import { StuckWatch } from './stuck.js';
import { TimelineService } from './timeline-service.js';
import { refuseContender } from './contender.js';
import { type RunPoint, RunPoints } from './points.js';
import { copySession } from './session-copy.js';
import { closingLines, computeStatus } from './status.js';
import type { Db } from '../db/index.js';
import { projects, removedRuns, runEvents, type RunResolution, runs, tickets } from '../db/schema.js';
import { deleteRunRow } from './removed-runs.js';
import {
  allCompactions,
  compactionOf,
  compactExpiredRunEvents,
  type CompactionResult,
  type RunEventCompaction,
  storedUsage,
} from './event-retention.js';
import { refuseAtCostLimit } from '../usage/cost-hold.js';
import { BEING_DELETED, badRequest, conflict, HttpError, notFound } from '../errors.js';
import { writingInstruction } from '../i18n.js';
import { accountForGitRemote } from '../forge/account-store.js';
import { currentSkills, placeSkills, skillsText } from '../skills/store.js';
import { gatewayRemoteFor } from '../ssh-keys/remote.js';
import { execGitFile } from '../git-exec.js';
import { GitGateway } from '../git-gateway/gateway.js';
import { stripControlChars } from '../text/control-chars.js';
import { KeyedMutex } from '../keyed-mutex.js';
import { BuildOutputArchive } from '../outputs/archive.js';
import { listBuildOutputs } from '../outputs/find.js';
import { openFileUnder, realDirUnder, streamOpenedFile } from '../outputs/safe-fs.js';
import { browserFilesFor, ensureRunnerBrowserDaemon, RUNNER_BROWSER_DIR } from '../factory/browser-daemon.js';
import {
  BROWSER_AGENT_EVENTS,
  BROWSER_AGENT_WINDOW_MS,
  type BrowserAgentActivity,
  browserAgentActivity,
  browserAppOf,
  isBrowserToolCall,
  NAVIGATE_TOOL,
  navigateUrl,
  runBrowserMode,
} from './browser-agents.js';
import {
  effectiveFactorySettings,
  getFactorySettings,
  defaultCredentialFor,
  getProviderEnvFromSettings,
  resolveMcpServersForPersona,
  personaModelFor,
  refuseUnknownRunModel,
  resolveRunRoutes,
  resolveSkillPluginPromptForPersona,
} from '../factory/service.js';
import { commitIdentityFor, gitIdentityEnv } from '../factory/commit-identity.js';
import { snapshotRunOutput } from '../factory/merge.js';
import { predecessorChain } from './handoff-chain.js';
import { assertCommitSecretFree } from './gates.js';
import {
  applyRunEvent,
  atPrompt,
  AUTO_RETRY_DELAYS_MS,
  exitTransition,
  hookTransition,
  isPaused,
  isPausedForCosts,
  minutesOf,
  openRunStep,
  type RunEventInput,
  STARTING_WATCHDOG_MS,
  stopTransition,
  WAITING_INPUT_TIMEOUT_MS,
} from './lifecycle.js';
import { accountsForRun, projectPasswordMask } from '../test-accounts/store.js';
import {
  assertNothingToLose,
  KeptWorktrees,
  lazyMergeTarget,
  type PreparedRunWorkspace,
  prepareRunWorkspace,
  runWorktreePath,
  pruneWithReclaim,
  runStillActive,
  type TeardownOwner,
  WorktreeTeardowns,
  worktreeSharedWith,
} from './worktree.js';
import { DemoTokens } from '../demo-token.js';
import { agentDemoUrl } from '../factory/demo-target.js';
import { AGENT_PREVIEW_COOLDOWN_MS, AGENT_PREVIEW_WAIT_MS, agentPreview } from './agent-preview.js';
import {
  appPort,
  assertPreviewsGuarded,
  openPort,
  previewRange,
  previewsHavePassword,
  unguardedPorts,
} from '../previews/password.js';
import { resolveBrowserUrl, runnerPreviewUrl } from './browser-url.js';
import { askUserQuestionOf, openPicker, openPlan } from './question.js';
import { PreviewFramingCache } from './preview-framing.js';
import type { PtydBridge } from '../ptyd-bridge.js';
import { homeOf, signInFor } from '../sign-ins.js';
import {
  commitWorktree,
  git,
  inspectDiff,
  inspectFileDiff,
  hashWorktreeFile,
  reviewFileHashes,
  readReviewSide,
  listWorktreeArtifacts,
  pruneWorktree,
  pushWorktreeBranch,
  readWorktreeArtifact,
  resolveSafeWorktreePath,
  runsGetWorktrees,
  stageWorktreeFiles,
} from './git.js';
import { newTasksWaitForDisk } from '../scheduler/disk-hold.js';
import { plainReason } from '../disk.js';
import { doneStarting, startingWorktrees } from './starting.js';
import {
  buildHandoffPrompt,
  type HandoffPromptInput,
  successorPrompt,
  summarizeRecentTools,
} from './handoff.js';
import { latestDoneEventId, STARTED_BY_HAND_EVENT } from './hold-outcome.js';
import { CHECKS_RERUN_EVENT, CHECKS_RETRY_EVENT, HOLD_ENDING_EVENTS, HOLD_EVENTS } from './hold-events.js';
import { providerAdapter, runAdapter } from './providers.js';
import { routeName } from './route.js';
import { adapterEndpoint, localOnlyRoutes, projectIsLocalOnly } from '../endpoints/local-only.js';
import { localRoute } from '../endpoints/store.js';
import { detectPreviewCommand } from './preview-command.js';
import { cancelCommand, isRunnerGone } from '../command-exec.js';
import {
  type CopyOutcome,
  runWorktreeCommand,
  SETUP_TIMEOUT_MS,
  SETUP_TOTAL_MS,
  setupFailurePrefix,
  setupSkippedPrefix,
  TEARDOWN_TIMEOUT_MS,
  unignoredSecretsNote,
} from '../worktree-config/lifecycle.js';
import { TARGET_SYSTEM_PROMPT } from '../factory/target-system.js';
import { customSdkPrompt } from '../toolchain/custom-sdks.js';
import { sdkVersionsPrompt } from '../toolchain/sdk-versions.js';
import { ensureSetupPackageManager, type ProvisionOutcome } from '../toolchain/package-manager.js';
import { approvedPreviewService, loadApprovedWorktreeConfig } from '../worktree-config/load.js';
import {
  cliModelOf,
  currentRoute as routeOfRow,
  launchModel,
  promptTitle,
  routingTag,
  ROUTE_TAG,
  runModel,
  runRoutes,
} from './route.js';
import { providerListRead } from '../models/catalog.js';
import {
  isAcceptableTranscriptPath,
  readLastAssistantText,
  readingTranscripts,
  readTranscriptUsage,
  transcriptsRead,
  transcriptUsage,
} from './transcript-usage.js';

type RunRow = typeof runs.$inferSelect;
/** The part of a pino/fastify logger the run service uses. */
export interface RunServiceLogger {
  warn(obj: object, msg: string): void;
}
/** A project delete waits this long at most for worktree.yml teardowns. */
export const PROJECT_DELETE_TEARDOWN_BUDGET_MS = 30_000;
/** A per-run prune or a manual GC waits this long in all for teardowns; the rest finish in the background. */
export const REQUEST_TEARDOWN_BUDGET_MS = 60_000;
/** The GC sweep of the Docker engine's compose projects runs this often. */
export const DOCKER_GC_INTERVAL_MS = 30 * 60_000;
/** The first sweep runs this long after start (leftovers from before a restart), then every 30 min. */
export const DOCKER_GC_FIRST_DELAY_MS = 60_000;
/** A sweep takes down at most this many leftover compose projects; the next sweep takes the rest. */
export const DOCKER_GC_MAX_DOWNS = 10;
/** Dangling images (older than 72 h) are pruned at most this often. */
const DOCKER_IMAGE_PRUNE_INTERVAL_MS = 24 * 3_600_000;
/** A cleanup runs this many `compose down` at a time (each is capped at 2 min). */
const COMPOSE_DOWN_CONCURRENCY = 4;
/**
 * The `preview_failed` error of a compose preview whose `down` failed (a person's Stop or a
 * clean-up): its containers may still run, so its port stays taken while its worktree exists
 * (activeComposePreviewPorts) and its status offers Stop again (`downFailed`) until a `down` works.
 */
const PREVIEW_DOWN_FAILED =
  'the preview could not be taken down: its containers may still be running; stop it again';
interface RemoveRunOptions {
  /** The caller took the run's compose projects down already. */
  composeDone?: boolean;
  /** Of those, the ones whose `down` failed: tried again. */
  failedDowns?: ReadonlySet<string>;
  /** The clean-up of old runs removes it, not a person: the away report still tells about it. */
  automatic?: boolean;
}
interface StopPreviewOptions {
  /** Also remove the preview project's volumes and built images (CLEANUP_DOWN). */
  volumes?: boolean;
  /** Told about the preview project's `down` when the stop ran one. */
  onDown?: (project: string, down: Awaited<ReturnType<typeof composeDown>>) => void;
  /** The caller takes the preview project down itself (a project delete's teardown): no `down` here. */
  skipDown?: boolean;
  /** Who stopped it, for the `preview_stopped` event (default `user`). */
  source?: EventSource;
}
/** The id a run's setup commands run under, so a stop can kill the one that runs. */
const setupExecId = (runId: string) => `setup-${runId}`;
/** A copy entry left out whole because it is over the copy caps. */
const overCopyCap = (entry: CopyOutcome) =>
  entry.status === 'skipped' &&
  /^(more than \d+ files and directories|larger than \d+ MB)$/.test(entry.reason ?? '');
type EventSource = RunEvent['source'];

interface RunServiceEvents {
  /** `stateChanged` is true when this update moved the run to a new state. */
  run: [run: Run, stateChanged: boolean];
  removed: [id: string];
  /** A question a person let rest until `at` stands there again. */
  reminder: [run: Run, at: string];
  /** A hook put the run into `rate_limited`; `info` is what the hook revealed about the limit. */
  rateLimited: [run: Run, info: RateLimitInfo | undefined];
  /** {@link RunService.note} added an informational event to the run's timeline. */
  note: [run: Run, type: string, payload: unknown];
  /**
   * {@link RunService.sendPrompt} typed a prompt into the live session and the run has not changed
   * state since: the agent is about to take it. Not emitted when the CLI took it and stopped again
   * before the prompt was recorded; those state changes decided (`run` events) then.
   */
  prompted: [run: Run];
}

/** Extra context when a run is started for a ticket or specialized background job. */
export interface RunOrigin {
  ticketId?: string;
  /** Branch name to use (made unique if taken). */
  branch?: string;
  title?: string;
  /** Continue in an existing worktree (quota handoff) instead of creating one. */
  worktree?: { path: string; branch: string | null };
  /** Explicit chain and position (handoff); otherwise taken from the persona settings. */
  routes?: Route[];
  routeIndex?: number;
  /** Nobody watches this run (cron job or factory dispatch); recorded on its `queued` event. */
  unattended?: 'cron' | 'factory';
  /** The run this one takes over from. */
  predecessor?: { id: string; handoffCount: number };
  /** One of two agents on the same task; a successor stands for whatever its predecessor does by then. */
  contender?: Contender;
  /** Start with the files of this point of another run, on a branch of its own. */
  point?: RunPoint;
  /** Go on in a copy of that run's conversation up to the point, instead of a new one. */
  conversationOf?: RunRow;
  /** Hears of the run once it is on record, before the scheduler can start it. */
  queued?: (run: Run) => void;
}

/** Delay between pasting a prompt and pressing Enter, so the TUI has consumed the paste. */
const SUBMIT_DELAY_MS = 150;

/** A run was queued without its files, for the disk was almost full, and got them later. */
const FILES_LATER = 'worktree_waits_for_disk';
const FILES_READY = 'worktree_made';

const RECONCILE_INTERVAL_MS = 3_000;
/** How often previews that ran for others are checked for whether one still needs them. */
const LINKED_RELEASE_INTERVAL_MS = 30_000;
const AUTO_GC_INTERVAL_MS = 60_000;
const EVENT_PRUNE_INTERVAL_MS = 5 * 60_000;
/** Newest `run_events` rows kept per run; older ones are pruned (R11). */
export const MAX_EVENTS_PER_RUN = 5000;
/**
 * Event kinds that logic reads back later, so pruning never removes them: the one `last_screen`
 * snapshot, the `queued` event (unattended origin, queued prompts), the completion signal, its
 * tool's check-in and the turn boundary it is checked against (`ticket_complete`,
 * `completion_tool_ready`, `UserPromptSubmit`), one-shot markers
 * (`auto_nudged`, `session_lost`, `tickets_imported`), the preview start/stop the status reads, the pipeline hold/merge notes (HOLD_EVENTS,
 * HOLD_ENDING_EVENTS, `conflict_resolution_requested`, `conflict_resolver_started`), `pr_created`, the issue write-back records, and the watchdog outcomes.
 */
export const PRUNE_PROTECTED_EVENT_TYPES = [
  'last_screen',
  'queued',
  'ticket_complete',
  'check_result',
  // The run's agent has the tool; the completion gate applies only then.
  'completion_tool_ready',
  // The turn boundary latestCompletion compares the signal with.
  'UserPromptSubmit',
  'auto_nudged',
  ...CUT_OFF_EVENTS,
  SIGNED_IN_EVENT,
  STUCK_EVENT,
  PROGRAM_ENDED_EVENT,
  // Tickets the run's tickets file created: a later pass of a run without changes is not empty.
  'tickets_imported',
  // Its checks do not merge it, also after a hold (tickets/service.ts).
  STARTED_BY_HAND_EVENT,
  // That Match origin set the run aside (wasSetAside): its old history must not be merged again.
  'stop_requested',
  'cancelled',
  ...HOLD_EVENTS,
  ...HOLD_ENDING_EVENTS,
  CHECKS_RERUN_EVENT,
  CHECKS_RETRY_EVENT,
  // What is left of the run's merges in main is told from these (git-page/merge-line.ts).
  'merge_undone',
  'merge_restored',
  'merge_undo_ticket',
  // The person's merge past open blocking comments; kept like the merge note.
  'review_blocking_overridden',
  // Blocking feedback a fresh run carried: the merge gate counts it until a person verifies.
  'review_carried_blocking',
  // ...and the person's check that ends it.
  'review_carried_verified',
  // Which runs had the project summary (tickets/project-summary.ts compares them).
  'project_summary',
  'conflict_resolution_requested',
  // The ladder counts resolver runs per ticket and main head (conflict-ladder.ts).
  'conflict_resolver_started',
  'pr_created',
  // What was sent to the agent already, and how many rounds in a row (forge/pr-feedback.ts).
  'pr_feedback_sent',
  'pr_feedback_pushed',
  'pr_feedback_stopped',
  'pr_feedback_closed',
  'pr_merged_not_here',
  // The issue write-back reads these back so a comment or a close never repeats.
  'issue_commented',
  'issue_closed',
  'issue_close_failed',
  'issue_close_skipped',
  'stall_detected',
  'token_limit_reached',
  // What a person allowed the task so far (usage/token-limit.ts).
  'token_limit_raised',
  'cost_limit_reached',
  'waiting_input_timeout',
  // previewStatus reads the latest of these.
  'preview_started',
  'preview_stopped',
  'preview_ready',
  'preview_failed',
  // launch reads whether a run still has to get its files.
  FILES_LATER,
  FILES_READY,
  // launch reads the setup a fresh worktree still needs.
  'worktree_setup_pending',
  // The first prompt's note on copied secrets (launch can come long after enqueue), and what a copy skipped.
  'worktree_copied',
  'worktree_copy_skipped',
  // A respawn: the session runs a one-shot CLI (exitsAfterTurn), whose typed input would be lost.
  'respawning',
  // The pipeline runs the critic once per run, also across a restart.
  'critic_reviewed',
  'build_gate_checked',
];
/** Keeps the commit of a reviewed state (`<run id>`) from git's clean-up; never pushed. */
const REVIEW_REF_PREFIX = 'refs/emberline/review/';
type PreviewKind = RunPreviewStatus['kind'];

/** What `preview_started` carries: both kinds have `port`; compose adds where it runs. */
interface PreviewPayload {
  kind?: PreviewKind;
  terminalId?: string;
  command?: string;
  port?: number;
  /** Older events stored the URL; it is now built per request. */
  url?: string;
  project?: string;
  file?: string;
  service?: string;
  containerPort?: number;
  /** Why this is not the configured preview (a missing compose file). */
  note?: string;
}

/** A run preview's start while the projects it uses come up; the preview itself starts after them. */
interface LinkJob {
  cancelled: boolean;
  kind: PreviewKind;
  command: string;
  done: Promise<void>;
}

/** What {@link RunService.previewToStart} found for a run. */
type PreviewToStart =
  | { kind: 'compose'; service: WorktreeComposeService; label: string }
  | { kind: 'command'; command: string; note?: string };

/** A compose preview's background start (`up` and the readiness checks). */
interface ComposeJob {
  execId: string;
  /** Set by a stop or a newer start: the job records nothing more. */
  cancelled: boolean;
  /** The stop stopped waiting for it: when it settles, its project is taken down once more. */
  abandoned: boolean;
  generation: number;
  project: string;
  /** Settles when the job ended (never rejects). */
  done: Promise<void>;
}

/** Runs pruned per pass, so the first pass on a big database cannot block the event loop for long; the rest follow on the next reconcile. */
const PRUNE_RUNS_PER_PASS = 10;
const AUTO_GC_KEEP_RECENT_PER_PROJECT = 10;
/** Time all pre-prune archive passes of one auto-GC pass may take together. */
export const AUTO_GC_ARCHIVE_BUDGET_MS = 60_000;
/** Auto-GC keeps retrying a run whose outputs fail to archive this long (from the first failure), then prunes. */
const AUTO_GC_ARCHIVE_RETRY_MS = 24 * 3_600_000;
/** With less budget left than this, auto-GC stops and prunes the rest on its next pass. */
const AUTO_GC_MIN_ARCHIVE_MS = 5_000;
/**
 * Time all pre-prune archive passes of one manual GC (or "Clean up worktrees") request may take
 * together; runs not archived by then keep their worktree and row, reported as `archive_pending`.
 */
export const MANUAL_GC_ARCHIVE_BUDGET_MS = 60_000;

/** 409 `session_closing`: a one-shot CLI is in its turn or exiting after it; a prompt respawns it once gone. */
const SESSION_CLOSING = 'The agent is finishing its turn; try again in a moment.';
/** 409 `worktree_missing`. */
const WORKTREE_GONE = "this run's worktree was removed; start a new run";
/** 409 `already_continuing`: another request, such as one from a second device, came first. */
const ALREADY_CONTINUING = 'The agent is being continued already.';
/** 409 `agent_removed`: the run's agent is gone from Emberline; only a handoff carries its work on. */
export const AGENT_REMOVED = 'Gemini CLI is no longer supported. Hand this run off to another agent.';
const MAX_EVENTS_IN_DETAIL = 200;
/** Hook payload fields worth keeping; tool inputs/outputs can be huge and are dropped. */
const PAYLOAD_KEYS = [
  'session_id',
  'tool_name',
  'notification_type',
  'message',
  'source',
  'reason',
  'prompt',
  'error',
  'error_details',
  'last_assistant_message',
  // How a step ended, from a CLI's runner script.
  'tool_failed',
  'tool_output',
];

/** The agent's own words are kept in full (within reason); other payload strings stay short. */
const LONG_PAYLOAD_KEYS = new Set(['last_assistant_message', 'prompt', 'message']);
const LONG_PAYLOAD_MAX = 20_000;
const PAYLOAD_MAX = 2_000;
const TOOL_INPUT_SUMMARY_MAX = 2_000;
/** The latest tool events that say whether a run is in the browser now. */
const BROWSER_MODE_EVENTS = 40;
/** Browser steps counted, and how many of them are listed. */
const BROWSER_STEPS_MAX = 500;
const BROWSER_STEPS_RECENT = 8;
/** Scrollback lines kept as a run's last screen when its terminal closes. */
const LAST_SCREEN_LINES = 200;
const LAST_SCREEN_MAX = 64 * 1024;
/** Checks of a run that finished longer ago are over. */
const CHECKS_WITHIN_MS = 24 * 60 * 60_000;
/** An agent that still runs this long after its stop is stopped again. */
const STOP_AGAIN_MS = 5_000;

export { AUTO_RETRY_DELAYS_MS, minutesOf, STALL_WATCHDOG_MS, WAITING_INPUT_TIMEOUT_MS } from './lifecycle.js';

const PLAYWRIGHT_TOOL = 'mcp__playwright__';
/** The agent asked for the test account of its task; the note names what it got. */
const TEST_ACCOUNT_ASKED = 'test_account_asked';

interface RunBrowserSteps {
  /** The newest event that was looked at. */
  through: number;
  count: number;
  /** The agent itself opened a page. */
  looked: boolean;
  recent: (typeof runEvents.$inferSelect)[];
}

/** So many runs are watched at once at most; the one added first makes room. */
const BROWSER_RUNS_KEPT = 100;

function remember<T>(kept: Map<string, T>, runId: string, value: T): void {
  kept.delete(runId);
  kept.set(runId, value);
  for (const oldest of kept.keys()) {
    if (kept.size <= BROWSER_RUNS_KEPT) break;
    kept.delete(oldest);
  }
}

/** The tool of a tool event and the summary of its input. */
function toolCallOf(payload: unknown): { toolName: string; detail: string } {
  const p = (payload ?? {}) as Record<string, unknown>;
  return {
    toolName: typeof p.tool_name === 'string' ? p.tool_name : '',
    detail: typeof p.tool_input_summary === 'string' ? p.tool_input_summary : '',
  };
}

/** The wrapper of a CLI without hooks tells of changed files as edits: that is not the agent leaving the browser. */
const isWorktreeNote = (payload: unknown): boolean =>
  String((payload as { message?: unknown } | null)?.message).startsWith('Worktree updated: ');

/** What {@link RunService.listBrowserAgentActions} keeps of a run up to its event `newest`. */
interface RunBrowserCalls {
  newest: number;
  lastAt: number;
  started: (typeof runEvents.$inferSelect)[];
}

const browserAction = (
  run: Pick<RunRow, 'id' | 'title' | 'persona'>,
  event: typeof runEvents.$inferSelect,
): BrowserAgentAction => {
  const { toolName, detail } = toolCallOf(event.payload);
  return {
    id: event.id,
    runId: run.id,
    runTitle: run.title ?? null,
    persona: (run.persona as AgentPersona) ?? 'coder',
    toolName: toolName.startsWith(PLAYWRIGHT_TOOL)
      ? toolName.slice(PLAYWRIGHT_TOOL.length)
      : 'playwright_cli',
    summary: detail,
    timestamp: event.ts.toISOString(),
  };
};

const clip = (value: string, max: number) => (value.length > max ? `${value.slice(0, max)}…` : value);

/** Scrollback lines read when looking for a limit banner on screen. */
const SCREEN_SCROLLBACK = 200;
/** States in which a person can acknowledge or close a run. */
const FINISHED_STATES: ReadonlySet<string> = new Set(['done', 'failed']);

const sha256 = (value: string) => createHash('sha256').update(value).digest('hex');

const plainRun = (row: RunRow): Omit<Run, 'status'> => ({
  id: row.id,
  projectId: row.projectId,
  ticketId: row.ticketId,
  title: row.title ?? promptTitle(row.prompt),
  agent: row.agent,
  persona: (row.persona as AgentPersona) ?? 'coder',
  state: row.state as RunState,
  prompt: row.prompt,
  permissionMode: row.permissionMode as Run['permissionMode'],
  branch: row.branch,
  worktreePath: row.worktreePath,
  terminalId: row.ptydSessionId,
  agentSessionId: row.agentSessionId,
  lastEvent: row.lastEvent,
  stateChangedAt: row.stateChangedAt.toISOString(),
  createdAt: row.createdAt.toISOString(),
  endedAt: row.endedAt?.toISOString() ?? null,
  // A handed-off run's work continues in its successor; resuming it is refused, and so is resuming a
  // run on an agent this core no longer has (Gemini CLI): only a hand-off carries its work on.
  resumable:
    isKnownAgent(row.agent) &&
    row.endedAt !== null &&
    row.agentSessionId !== null &&
    row.cancelledAt === null &&
    row.handedOffTo === null,
  cancelled: row.cancelledAt !== null,
  autoRetry:
    row.state === 'rate_limited' && row.autoRetryAt
      ? { attempt: row.autoRetryCount, max: AUTO_RETRY_DELAYS_MS.length, at: row.autoRetryAt.toISOString() }
      : null,
  model: runModel(row),
  credential: row.credential as Run['credential'],
  routes: runRoutes(row),
  routeIndex: row.routeIndex,
  predecessorRunId: row.predecessorRunId,
  handedOffTo: row.handedOffTo,
  contender: row.contender,
  ...(row.nextMessage ? { nextMessage: row.nextMessage } : {}),
  attention: null,
  reviewReady: false,
});

/** The run without its attention; `status` is provisional too until {@link RunService.withAttention}. */
export const toRun = (row: RunRow): Run => {
  const run = plainRun(row);
  return { ...run, status: computeStatus(run) };
};

/**
 * A run whose agent this core no longer has (Gemini CLI) cannot be started, resumed, prompted or
 * answered: the adapter lookup would otherwise run it as Claude without a word. A handoff still
 * moves its work to another route.
 */
export function refuseRemovedAgent(row: Pick<RunRow, 'agent'>): void {
  if (!isKnownAgent(row.agent)) throw conflict(AGENT_REMOVED, 'agent_removed');
}

/** `value` with every string in it masked. */
function maskDeep<T>(value: T, mask: (text: string) => string): T {
  if (typeof value === 'string') return mask(value) as T;
  if (Array.isArray(value)) return value.map((v) => maskDeep(v, mask)) as T;
  if (value && typeof value === 'object')
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, maskDeep(v, mask)])) as T;
  return value;
}

function summarizePayload(
  payload: Record<string, unknown>,
  /** Hides passwords; it runs before a text is cut, which could leave half of one. */
  mask: (text: string) => string,
): Record<string, unknown> {
  const summary: Record<string, unknown> = {};
  for (const key of PAYLOAD_KEYS) {
    const value = payload[key];
    if (typeof value === 'string')
      summary[key] = clip(mask(value), LONG_PAYLOAD_KEYS.has(key) ? LONG_PAYLOAD_MAX : PAYLOAD_MAX);
    else if (typeof value === 'number' || typeof value === 'boolean') summary[key] = value;
  }
  if (
    typeof payload.tool_name === 'string' &&
    payload.tool_name.startsWith('mcp__playwright__') &&
    payload.tool_input &&
    typeof payload.tool_input === 'object'
  ) {
    const input = payload.tool_input as Record<string, unknown>;
    const parts: string[] = [];
    for (const k of ['url', 'element', 'text', 'key', 'filename', 'ref']) {
      if (typeof input[k] === 'string' && input[k]) {
        parts.push(`${k}: ${input[k]}`);
      }
    }
    const text = parts.length > 0 ? parts.join(' · ') : JSON.stringify(input);
    summary.tool_input_summary = clip(mask(text), TOOL_INPUT_SUMMARY_MAX);
  } else if (payload.tool_name === 'Bash' && payload.tool_input && typeof payload.tool_input === 'object') {
    const input = payload.tool_input as Record<string, unknown>;
    const cmd = typeof input.command === 'string' ? input.command : '';
    if (/(?:playwright|chromium|chrome|e2e|bot\.tmp)/i.test(cmd)) {
      summary.tool_input_summary = clip(mask(cmd), TOOL_INPUT_SUMMARY_MAX);
    }
  }
  if (payload.tool_name === 'AskUserQuestion') {
    const ask = askUserQuestionOf(payload.tool_input);
    if (ask) summary.ask_user_question = maskDeep(ask, mask);
  }
  const plan = (payload.tool_input as { plan?: unknown } | null | undefined)?.plan;
  if (payload.tool_name === 'ExitPlanMode' && typeof plan === 'string')
    summary.plan = clip(mask(plan), LONG_PAYLOAD_MAX);
  return summary;
}

/** A run that is live, or parked on a quota limit and still going to resume (not cancelled). */

/** The pipeline's own stop of a finished factory step: the only cancel a successor may continue. */
export const FINISHED_STEP_STOP = 'factory_step_finished';

/** Whether a hold note keeps the run in front of a person (a `completion_blocked` hold reads as `blocked`). */
export const isHeldRun = (run: Pick<Run, 'attention'>): boolean =>
  run.attention?.reason === 'held' || run.attention?.reason === 'blocked';

export interface HandOffOptions {
  reason: string;
  source: 'system' | 'user';
  automatic: boolean;
  /** Follows the handoff context in the successor's prompt (a person's recovery prompt). */
  extraPrompt?: string;
  /** Also continue a cancelled run, when it is a held run the pipeline's finished-step stop alone cancelled. */
  allowSystemFinishedCancel?: boolean;
  /** The successor's persona instead of the predecessor's (a conflict resolver run is a `coder`). */
  persona?: AgentPersona;
  /** Mark the successor unattended although its predecessor was not. */
  unattended?: 'factory';
}

/** Why a run cannot be handed off right now, if it cannot. `continuesHeld`: its cancel does not count. */
function handoffBlocker(row: RunRow, continuesHeld = false): string | undefined {
  if (row.cancelledAt && !continuesHeld) return 'this run was stopped';
  if (row.handedOffTo) return 'this run was already handed off';
  if (row.state === 'queued' || row.state === 'starting' || row.state === 'working')
    return `a ${row.state} run cannot be handed off`;
  return undefined;
}

/** A push failure about access (no credentials, refused), not about the branch. */
const ACCESS_FAILURE =
  /could not read (username|password)|authentication|permission denied|access denied|not authorized|\b40[13]\b/i;

/** Said after a failed run push when the project has no connected repository but an account covers its origin. */
export const CONNECT_FOR_ACCOUNT =
  "Connect this project's repository in Project settings → Repository to push with a forge account.";

/**
 * Owns the run lifecycle: worktree + agent spawn, hook ingestion (the primary state signal),
 * and reconciliation with ptyd (process exits, runner restarts).
 */
/** The notes a merge of a run into main leaves (factory/post-merge.ts MERGE_NOTES). */
const RUN_MERGE_NOTES = ['merged_to_main', 'merged_by_person'];

export class RunService extends EventEmitter<RunServiceEvents> {
  private timer?: NodeJS.Timeout;
  /** The reconcile pass running now; resolves (never rejects) when it ends. */
  private reconcilePass: Promise<void> | null = null;
  private lastAutoGcAt = 0;
  private lastEventPruneAt = 0;
  /** The newest run event when the runs over the cap were last looked for (0: not yet). */
  private prunedUpTo = 0;
  /** Garbage collection's verdicts on worktrees it must keep. */
  private readonly keptWorktrees: KeptWorktrees;
  /** Auto-GC's last verdict on a kept worktree, by run id (the keptWorktrees' cache). */
  private readonly keptWorktreeChecks: KeptWorktrees['checks'];
  private readonly handoffLock = new KeyedMutex();
  /** When the last hook of each run happened, on the runner's clock. */
  private readonly lastHookAt = new Map<string, string>();
  /** Projects that are being deleted. */
  private readonly deleting = new Set<string>();
  /** Where a run can be branched. */
  readonly points: RunPoints;
  /** Per run: typing a prompt into its session (and recording it) and closing the session never interleave. */
  private readonly sessionLock = new KeyedMutex();
  /** Runs that are being continued: a second request must not start a second agent in the same folder. */
  private readonly resuming = new Set<string>();
  /** Runs being handed over, each with the worktree its successor is about to take: no clean-up removes that. */
  private readonly handingOver = new Map<string, string>();
  /** Finished runs a clean-up removes right now, with their folder: nothing continues them any more. */
  private readonly clearing = new Set<string>();
  /** Folders a person has removed right now, one entry for each request. */
  private readonly pruning: string[] = [];
  private readonly demoTokens: DemoTokens;
  /** Archived build outputs; passes run when a run ends a turn or fails, and before any worktree prune. */
  readonly outputs: BuildOutputArchive;
  /** Looks at working (or starting) runs for agents that no longer get anywhere (stuck.ts). */
  private readonly stuckWatch: StuckWatch;
  /** Shared by all who read the agents' logs, so that each line is read once. */
  readonly timelines: TimelineService;
  /**
   * Runs whose worktree.yml setup is running (in the runner) before their agent is spawned. They are
   * `starting` without a terminal on purpose, so the starting watchdog leaves them alone.
   */
  private readonly settingUp = new Set<string>();
  /** Queued runs that get their files right now (see {@link prepareLate}). */
  private readonly preparing = new Map<string, Promise<boolean>>();
  /** Runs whose completion pipeline (settle wait, checks, merge) is going; counted, passes can overlap. */
  private readonly pipelineBusyRuns = new Map<string, number>();
  /** Background teardown-then-prune jobs by worktree, and the prune lock (see WorktreeTeardowns). */
  private readonly teardowns = new WorktreeTeardowns({
    teardown: (row, project) => this.teardownWorktree(row, project),
    downComposeProjects: (row) => this.downWorktreeComposeProjects(row),
    prune: (projectPath, worktreePath) => this.pruneRunWorktree(projectPath, worktreePath),
  });
  /** Runs whose worktree is being torn down before it is pruned (the teardowns' set). */
  private readonly tearingDown = this.teardowns.tearingDown;
  /** How long a request waits for worktree.yml teardowns (overridable in tests). */
  readonly teardownBudgets = {
    request: REQUEST_TEARDOWN_BUDGET_MS,
    projectDelete: PROJECT_DELETE_TEARDOWN_BUDGET_MS,
  };
  private log?: RunServiceLogger;
  /**
   * The Docker engine sidecar (on unless `EMBERLINE_DOCKER_ENGINE=0`); runs and worktree.yml commands use it while
   * it answers.
   */
  readonly docker: DockerEngine;
  /** Compose previews' background starts by run id (cancelled by a stop or a new start). */
  private readonly composeJobs = new Map<string, ComposeJob>();
  /** One preview start or stop per run at a time. */
  private readonly previewRunLock = new KeyedMutex();
  /** Counts each run's preview starts, so a late cleanup never touches a newer start. */
  private readonly previewGenerations = new Map<string, number>();
  /** Port allocation and the `preview_started` record happen together, so two starts never share a port. */
  private readonly previewPortLock = new KeyedMutex();
  /** How long compose previews may build and take to answer (shortened in tests; main previews too). */
  composePreviewTiming: ComposePreviewTiming = { ...DEFAULT_COMPOSE_PREVIEW_TIMING };
  /** How long the agent's `preview` tool waits for a container preview to come up (tests shorten it). */
  agentPreviewWaitMs = AGENT_PREVIEW_WAIT_MS;
  /** At most one start per run from the `preview` tool in this long (tests shorten it). */
  agentPreviewCooldownMs = AGENT_PREVIEW_COOLDOWN_MS;
  /** When the `preview` tool last started each run's preview (ms epoch). */
  private readonly agentPreviewStarts = new Map<string, number>();
  /** The container previews of projects' main workspaces; they share the preview port allocator. */
  readonly mainPreviews: MainPreviews;
  private readonly linkedPreviews: LinkedPreviews;
  /** What the server has room for when a preview starts others (public for tests). */
  readonly previewRoom: PreviewRoom & { memory: () => { free: number; total: number } } = {
    parallel: Math.min(4, Math.max(1, Math.floor(availableParallelism() / 2))),
    memory: serverMemory,
    short: async (kind, starting, keep) => {
      const { first, last } = previewRange(this.db, this.config.previewPorts, kind);
      const taken = await this.portsTakenAroundMain(null, kind);
      let free = 0;
      for (let port = first; port <= last; port++) if (!taken.has(port)) free++;
      if (free <= keep) return 'ports';
      // An engine elsewhere has memory of its own.
      if (kind === 'compose' && engineHostName(this.config.dockerHost ?? '') !== 'docker') return null;
      const memory = this.previewRoom.memory();
      return shortOfMemory(memory.free, memory.total, starting) ? 'memory' : null;
    },
  };
  /** Run previews that wait for the projects they use, by run id. */
  private readonly linkJobs = new Map<string, LinkJob>();
  private linkedTimer?: NodeJS.Timeout;
  /** Framing probes of the running previews (main and runs), one per start. */
  readonly framing = new PreviewFramingCache();
  /** Emberline's git with a forge account: the runner's git talks to it, core adds the credential. */
  readonly gitGateway: GitGateway;
  private dockerGcFirst?: NodeJS.Timeout;
  private dockerGcTimer?: NodeJS.Timeout;
  /** Unsubscribes the reconcile of interrupted main previews from the engine's changes (startReconciler). */
  private offDockerChange?: () => void;
  private dockerSweeping = false;
  private lastImagePruneAt = 0;
  /** The last image prune that succeeded (0 = none yet). */
  private lastImagePruneOkAt = 0;
  /** The last sweep that listed the engine, and what it removed (the Docker page shows them). */
  private lastDockerSweep: { at: number; removed: string[] } | null = null;

  constructor(
    private readonly db: Db,
    private readonly config: CoreConfig,
    private readonly ptyd: PtydBridge,
    docker?: DockerEngine,
  ) {
    super();
    this.docker =
      docker ??
      new DockerEngine(config.dockerHost, {
        certPath: config.dockerCertPath,
        cwd: config.workspacesDir,
        switchedOff: config.dockerEngineSwitchedOff,
      });
    this.setMaxListeners(0); // one listener per open UI socket
    this.gitGateway = new GitGateway({
      baseUrl: config.gitGatewayUrl ?? config.hookUrl,
      runnerHosts: config.runnerHosts ?? ['ops'],
      containerNetworks: config.containerNetworks ?? [],
      trustContainerDns: config.trustContainerDns,
      db,
    });
    this.demoTokens = new DemoTokens(db);
    this.keptWorktrees = new KeptWorktrees(db);
    this.points = new RunPoints(db);
    const timelines = (this.timelines = new TimelineService(db, config.transcriptsDir));
    this.stuckWatch = new StuckWatch({
      screen: async (sessionId, lines) => (await this.ptyd.get().snapshot(sessionId, lines)).data ?? '',
      timeline: (runId) => timelines.get(runId),
    });
    this.keptWorktreeChecks = this.keptWorktrees.checks;
    this.mainPreviews = new MainPreviews({
      db,
      config,
      docker: this.docker,
      envForMain: (projectId) => this.dockerEnvForMain(projectId),
      withPorts: (fn) => this.previewPortLock.run('ports', fn),
      allocatePort: (...args) => this.allocateMainPreviewPort(...args),
      ptyd,
      links: () => this.linkedPreviews,
      timing: () => this.composePreviewTiming,
      framing: this.framing,
      log: () => this.log,
    });
    this.linkedPreviews = new LinkedPreviews({
      db,
      main: this.mainPreviews,
      room: this.previewRoom,
      engineHost: () => engineHostName(config.dockerHost ?? ''),
      runStatus: async (id) => (this.hasRun(id) ? this.ownPreviewStatus(id) : null),
      answers: (kind) =>
        kind === 'compose' ? this.docker.status.available : this.ptyd.status === 'connected',
      log: () => this.log,
    });
    this.outputs = new BuildOutputArchive(db, config, {
      note: (runId, type, payload) => this.note(runId, type, payload),
    });
    // End of a turn (`done`) or of the run (`failed`): archive in the background; nothing waits for it.
    this.on('run', (run, stateChanged) => {
      if (stateChanged && (run.state === 'done' || run.state === 'failed')) this.outputs.archiveSoon(run.id);
    });
  }

  /** Where background failures (teardown) are logged besides their run event. */
  setLogger(log: RunServiceLogger): void {
    this.log = log;
  }

  /** Starts periodic reconciliation with ptyd. */
  startReconciler(): void {
    this.cancelOrphanedSetups(this.failOrphanedSpawns());
    this.timer = setInterval(() => void this.reconcile(), RECONCILE_INTERVAL_MS);
    this.timer.unref();
    // Main previews whose start a restart cut short: running if the engine has them, else down and failed;
    // and those stored running whose containers vanished (an engine reset): down and failed, port free.
    // A pass the engine was down for is left alone, so it runs again whenever the engine turns available.
    void this.mainPreviews.reconcileInterrupted().catch(() => undefined);
    // A preview can also end by itself, or with its run: what it used stops soon after.
    this.linkedTimer = setInterval(() => void this.previewsReleased(), LINKED_RELEASE_INTERVAL_MS);
    this.linkedTimer.unref();
    this.offDockerChange ??= this.docker.addChangeListener((status) => {
      if (status.available) void this.mainPreviews.reconcileInterrupted().catch(() => undefined);
    });
    if (this.docker.host) {
      this.dockerGcFirst = setTimeout(() => void this.sweepDockerProjects(), DOCKER_GC_FIRST_DELAY_MS);
      this.dockerGcFirst.unref();
      this.dockerGcTimer = setInterval(() => void this.sweepDockerProjects(), DOCKER_GC_INTERVAL_MS);
      this.dockerGcTimer.unref();
    }
  }

  dispose(): void {
    this.gitGateway.dispose();
    this.offDockerChange?.();
    this.offDockerChange = undefined;
    clearInterval(this.timer);
    clearInterval(this.linkedTimer);
    clearTimeout(this.dockerGcFirst);
    clearInterval(this.dockerGcTimer);
  }

  /**
   * Runs left `starting` without a terminal hold a concurrency slot but are invisible to
   * reconciliation. At boot no spawn can be in flight, so all of them are orphans; later only the
   * ones older than {@link STARTING_WATCHDOG_MS}.
   */
  private failOrphanedSpawns(olderThanMs = 0): RunRow[] {
    const cutoff = Date.now() - olderThanMs;
    const stuck = this.db
      .select()
      .from(runs)
      .where(and(eq(runs.state, 'starting'), isNull(runs.ptydSessionId), isNull(runs.endedAt)))
      .all()
      .filter((row) => row.stateChangedAt.getTime() <= cutoff && !this.settingUp.has(row.id));
    for (const row of stuck)
      this.recordCutOff(row, 'spawn_lost', { reason: 'the agent never got a terminal' });
    return stuck;
  }

  /**
   * Records that a restart took the run's agent away. The run waits and goes on by itself, unless a
   * person ended it, it waited for nothing the agent can go on with, or it was cut off too often.
   */
  private recordCutOff(row: RunRow, type: CutOffEvent, payload: Record<string, unknown>): Run {
    const open =
      row.state === 'starting' ||
      row.state === 'working' ||
      (row.state === 'waiting_input' &&
        !endedOnError(this.db, row.id) &&
        (Boolean(this.waitingReason(row.id)) || !startedOnRequest(this.db, row.id)));
    const before = timesGoneOn(this.db, row.id, CUT_OFF_EVENTS);
    const delay = CUT_OFF_DELAYS_MS[before];
    const closed = terminalClosed(this.db, row.id);
    const next =
      open && delay !== undefined && !closed ? goOnAs(this.db, row, new Date(Date.now() + delay)) : null;
    if (next)
      return this.record(row.id, {
        source: 'system',
        type,
        state: next.state,
        payload: {
          ...payload,
          ...goesOnPayload(
            before + 1,
            CUT_OFF_DELAYS_MS.length,
            'A restart cut this task off. It goes on by itself.',
          ),
        },
        patch: next.patch,
      });
    return this.record(row.id, {
      source: 'system',
      type,
      state: 'failed',
      payload: closed
        ? { ...payload, message: 'You closed its terminal, so the agent stopped.' }
        : open && delay === undefined
          ? {
              ...payload,
              message:
                'Restarts cut this task off several times in a row, so it no longer goes on by itself.',
            }
          : payload,
      patch: { endedAt: new Date(), ptydSessionId: null },
    });
  }

  /**
   * The agent's sign-in works again: a run that stopped without one goes on by itself. Its open
   * session, if any, still has the old sign-in, so it is closed first. Null when the run cannot go on.
   */
  async goOnSignedIn(id: string): Promise<Run | null> {
    return this.sessionLock.run(id, async () => {
      const row = this.row(id);
      const before = timesGoneOn(this.db, id, [SIGNED_IN_EVENT]);
      if (before >= SIGN_IN_TRIES || (row.state !== 'failed' && row.state !== 'waiting_input')) return null;
      const next = goOnAs(this.db, row, new Date());
      if (!next) return null;
      const sessionId = row.ptydSessionId;
      const run = this.record(id, {
        source: 'system',
        type: SIGNED_IN_EVENT,
        state: next.state,
        payload: goesOnPayload(
          before + 1,
          SIGN_IN_TRIES,
          'The agent is signed in again. This task goes on by itself.',
        ),
        // The closing agent's last hooks no longer get in.
        patch: { ...next.patch, hookTokenHash: sha256(randomBytes(32).toString('base64url')) },
      });
      if (sessionId)
        await this.ptyd
          .get()
          .remove(sessionId)
          .catch(() => undefined);
      return run;
    });
  }

  /** A person closed the terminal `sessionId`: a run at work in it does not go on by itself. */
  terminalClosing(sessionId: string): void {
    const row = this.db
      .select({ id: runs.id })
      .from(runs)
      .where(and(eq(runs.ptydSessionId, sessionId), isNull(runs.endedAt)))
      .get();
    if (row) this.note(row.id, TERMINAL_CLOSED_EVENT, {});
  }

  /** Ends terminals of the run that core lost track of, so two agents never share its worktree. */
  private async endStraySessions(id: string): Promise<void> {
    if (this.ptyd.status !== 'connected') return;
    const { sessions } = await this.ptyd.get().list();
    const current = this.row(id).ptydSessionId;
    for (const session of sessions)
      if (session.meta.runId === id && session.meta.kind === 'agent' && session.id !== current)
        await this.ptyd.get().remove(session.id);
  }

  /**
   * At boot: a worktree setup the previous core process started may still run in the runner. Its
   * command is killed once the runner is connected (ptyd protocol 3+; an older runner lets it run
   * until it ends or times out).
   */
  private cancelOrphanedSetups(lost: RunRow[]): void {
    const execIds = lost
      .filter(
        (row) =>
          this.db
            .select({ id: runEvents.id })
            .from(runEvents)
            .where(and(eq(runEvents.runId, row.id), eq(runEvents.type, 'worktree_setup_started')))
            .limit(1)
            .get() !== undefined,
      )
      .map((row) => setupExecId(row.id));
    if (execIds.length === 0) return;
    const cancel = () => {
      for (const execId of execIds) void cancelCommand(execId);
    };
    if (this.ptyd.status === 'connected') {
      cancel();
      return;
    }
    const onStatus = (status: string) => {
      if (status !== 'connected') return;
      this.ptyd.off('status', onStatus);
      cancel();
    };
    this.ptyd.on('status', onStatus);
  }

  /** All runs, or those of one project, the newest first. */
  list(projectId?: string): Run[] {
    return this.listed(projectId === undefined ? undefined : eq(runs.projectId, projectId));
  }

  /** Those of these runs that are still there. */
  listOf(ids: readonly string[]): Run[] {
    return this.listed(inArray(runs.id, [...ids]));
  }

  private listed(which: SQL | undefined): Run[] {
    const rows = this.db.select().from(runs).where(which).orderBy(desc(runs.createdAt)).all();
    const telemetry = this.telemetryOfRows(rows);
    return this.withAttention(rows.map((row) => ({ ...toRun(row), telemetry: telemetry.get(row.id)! })));
  }

  /** The runs that go on and the newest others, newest first and without their telemetry. */
  recent(max: number): Run[] {
    const newest = this.db.select({ id: runs.id }).from(runs).orderBy(desc(runs.createdAt)).limit(max);
    return this.plain(or(isNull(runs.endedAt), inArray(runs.id, newest)));
  }

  /** The runs whose title has these words, newest first and without their telemetry. */
  titled(words: string): Run[] {
    return this.plain(sql`instr(${runs.title}, ${words}) > 0`);
  }

  /** A project's runs, newest first and without their telemetry. */
  ofProject(projectId: string): Run[] {
    return this.plain(eq(runs.projectId, projectId));
  }

  /** Without their telemetry, which takes longer to count than all the rest. */
  plain(which?: SQL): Run[] {
    const rows = this.db.select().from(runs).where(which).orderBy(desc(runs.createdAt)).all();
    return this.withAttention(rows.map((row) => toRun(row)));
  }

  /**
   * Resolves once the long transcripts are read that a list asked for, or after `maxMs`: the first list
   * after an update then has their figures, and no one waits long for it. False when there were none.
   */
  async usageRead(maxMs: number): Promise<boolean> {
    if (!readingTranscripts()) return false;
    let timer: NodeJS.Timeout | undefined;
    const late = new Promise<void>((resolve) => (timer = setTimeout(resolve, maxMs)));
    await Promise.race([transcriptsRead(), late]);
    clearTimeout(timer);
    return true;
  }

  private telemetryOfRows(rows: readonly RunRow[]): Map<string, RunTelemetry> {
    if (rows.length === 0) return new Map();
    // Counted in SQL (indexed by type, run) instead of loading every tool event into memory (B15). A
    // long list is most of the runs there are, and has more names than a statement takes.
    const ids = rows.length <= 500 ? rows.map((row) => row.id) : null;
    const toolCalls = new Map(
      this.db
        .select({ runId: runEvents.runId, n: sql<number>`count(*)` })
        .from(runEvents)
        .where(and(eq(runEvents.type, 'PreToolUse'), ids ? inArray(runEvents.runId, ids) : undefined))
        .groupBy(runEvents.runId)
        .all()
        .map((row) => [row.runId, row.n]),
    );
    const compactions = rows.length === 1 ? undefined : allCompactions(this.db);
    return new Map(
      rows.map((row) => [
        row.id,
        this.computeTelemetryForRow(
          row,
          toolCalls.get(row.id) ?? 0,
          compactions ? compactions.get(row.id) : compactionOf(this.db, row.id),
        ),
      ]),
    );
  }

  /** The usage of these runs, counted together. */
  telemetryOf(ids: string[]): Map<string, RunTelemetry> {
    if (ids.length === 0) return new Map();
    return this.telemetryOfRows(this.db.select().from(runs).where(inArray(runs.id, ids)).all());
  }

  /** How many runs an agent or their checks work on, and how many agents wait for a person's answer. */
  activity(): { working: number; asking: number } {
    const rows = this.db
      .select()
      .from(runs)
      .where(
        or(
          inArray(runs.state, ['starting', 'working', 'waiting_input']),
          // The checks of a finished run.
          and(eq(runs.state, 'done'), gte(runs.stateChangedAt, new Date(Date.now() - CHECKS_WITHIN_MS))),
        ),
      )
      .all();
    const list = this.withAttention(rows.map((row) => toRun(row)));
    return {
      working: list.filter((run) => run.status.kind === 'working').length,
      asking: list.filter((run) => run.state === 'waiting_input' && run.attention).length,
    };
  }

  /** The events behind attention for these runs, in a fixed number of statements (see attention.ts). */
  loadAttentionFacts(ids: string[]): Map<string, AttentionFacts> {
    return loadAttentionFacts(this.db, ids);
  }

  /** `attention`, `reviewReady` and `oneShot` of the given runs, the first two from one batched load of their events. */
  withAttention(list: Run[]): Run[] {
    return attachAttention(this.db, list, (ids) => this.loadAttentionFacts(ids)).map((run) =>
      !run.endedAt && this.exitsAfterTurn(run) ? { ...run, oneShot: true } : run,
    );
  }

  private readonly attentionMemo = new WeakMap<Run, Run>();

  /**
   * The run of an in-process `run` event with its attention (those payloads carry none). Memoised on
   * the emitted object, so every listener of one emit shares a single computation.
   */
  attentionOf(run: Run): Run {
    let hit = this.attentionMemo.get(run);
    if (!hit) {
      hit = this.withAttention([run])[0] as Run;
      this.attentionMemo.set(run, hit);
    }
    return hit;
  }

  /** The newest events of a run, of those after the one with the id `after`. */
  events(id: string, after = 0): RunEvent[] {
    this.row(id);
    return this.db
      .select()
      .from(runEvents)
      .where(and(eq(runEvents.runId, id), gt(runEvents.id, after)))
      .orderBy(desc(runEvents.id))
      .limit(MAX_EVENTS_IN_DETAIL)
      .all()
      .reverse()
      .map((e): RunEvent => ({
        id: e.id,
        runId: e.runId,
        ts: e.ts.toISOString(),
        source: e.source as EventSource,
        type: e.type,
        state: (e.state as RunState | null) ?? null,
        // The saved screen travels once, as `lastScreen`, not with every timeline entry.
        payload: e.type === 'last_screen' ? {} : (e.payload ?? null),
      }));
  }

  get(id: string): RunDetail {
    const row = this.row(id);
    const [withAttention] = this.withAttention([
      { ...toRun(row), telemetry: this.telemetryOfRows([row]).get(id)! },
    ]);
    return {
      ...(withAttention as Run),
      events: this.events(id),
      finalMessage: this.finalMessage(row),
      lastScreen: this.lastScreen(id),
      // Asked of every event, not the tail above: a long run's merge note can be older than it.
      mergedIntoMain:
        this.db
          .select({ id: runEvents.id })
          .from(runEvents)
          .where(and(eq(runEvents.runId, id), inArray(runEvents.type, RUN_MERGE_NOTES)))
          .get() !== undefined,
    };
  }

  /**
   * The agent's last answer: the newest Stop hook message, or the transcript's last assistant
   * message when that copy is missing or was truncated (runs recorded before the limits were raised).
   */
  private finalMessage(row: RunRow): string | null {
    const stop = this.db
      .select()
      .from(runEvents)
      .where(and(eq(runEvents.runId, row.id), eq(runEvents.type, 'Stop')))
      .orderBy(desc(runEvents.id))
      .limit(1)
      .get();
    const payload = (stop?.payload ?? null) as { last_assistant_message?: unknown } | null;
    const fromHook =
      typeof payload?.last_assistant_message === 'string' ? payload.last_assistant_message : null;
    if (fromHook && !fromHook.endsWith('…')) return fromHook;
    const fromTranscript = row.transcriptPath
      ? readLastAssistantText(row.transcriptPath, this.config.transcriptsDir)
      : null;
    // The hook's text was masked when it came in; the transcript is the CLI's own.
    return fromTranscript !== null ? projectPasswordMask(this.db, row.projectId)(fromTranscript) : fromHook;
  }

  private lastScreen(runId: string): string | null {
    const event = this.db
      .select()
      .from(runEvents)
      .where(and(eq(runEvents.runId, runId), eq(runEvents.type, 'last_screen')))
      .orderBy(desc(runEvents.id))
      .limit(1)
      .get();
    const screen = (event?.payload as { screen?: unknown } | null)?.screen;
    return typeof screen === 'string' ? screen : null;
  }

  /**
   * Keeps the last screen of an agent terminal as a run event before ptyd forgets the session, so
   * the agent's closing output stays readable after the terminal is gone.
   */
  private async saveLastScreen(runId: string, sessionId: string): Promise<void> {
    try {
      const snap = await this.ptyd.get().snapshot(sessionId, LAST_SCREEN_LINES);
      const lines = stripVTControlCharacters(snap.data ?? '')
        .replace(/\r\n/g, '\n')
        .split('\n')
        .map((l) => l.trimEnd());
      while (lines.length > 0 && !lines[lines.length - 1]) lines.pop();
      const mask = projectPasswordMask(this.db, this.row(runId).projectId);
      const screen = mask(lines.join('\n')).slice(-LAST_SCREEN_MAX);
      if (screen.trim()) this.record(runId, { source: 'system', type: 'last_screen', payload: { screen } });
    } catch {
      // Snapshot unavailable (session already gone): nothing to keep.
    }
  }

  /** Saves the last screen, removes the ptyd session and ends the run as resumable (no cancel). */
  private async closeIdleSession(
    runId: string,
    sessionId: string,
    payload?: { reason: string },
  ): Promise<Run> {
    await this.saveLastScreen(runId, sessionId);
    await this.ptyd
      .get()
      .remove(sessionId)
      .catch(() => undefined);
    return this.record(runId, {
      source: 'system',
      type: 'idle_session_closed',
      state: 'done',
      payload,
      patch: { endedAt: new Date(), ptydSessionId: null },
    });
  }

  /**
   * Closes the session of a run the pipeline held for a person: the run ends but stays resumable
   * (not cancelled), so a later prompt respawns the agent. No-op when the run already ended, and when
   * its turn is no longer the finished one: a person prompted it since (typed, or already taken by
   * the CLI), so the agent is about to work again.
   */
  async closeHeldSession(id: string): Promise<Run> {
    return this.sessionLock.run(id, async () => {
      const row = this.row(id);
      const promptedSince = this.promptSentSince(id, latestDoneEventId(this.db, id));
      if (row.endedAt || !row.ptydSessionId || row.state !== 'done' || promptedSince) return this.getRun(id);
      return this.closeIdleSession(id, row.ptydSessionId, { reason: 'held' });
    });
  }

  /**
   * When the newest prompt typed into the run's session after the event `afterId` was sent; such a
   * prompt's `UserPromptSubmit` hook may not have arrived yet. Undefined when there is none.
   */
  private promptSentSince(runId: string, afterId: number | undefined): Date | undefined {
    return this.db
      .select({ ts: runEvents.ts })
      .from(runEvents)
      .where(
        and(eq(runEvents.runId, runId), eq(runEvents.type, 'prompt_sent'), gt(runEvents.id, afterId ?? 0)),
      )
      .orderBy(desc(runEvents.id))
      .limit(1)
      .get()?.ts;
  }

  /** What the run's latest respawn was told to do, beyond going on with its task. */
  private lastInstruction(runId: string): string | undefined {
    const payload = this.db
      .select({ payload: runEvents.payload })
      .from(runEvents)
      .where(and(eq(runEvents.runId, runId), eq(runEvents.type, 'respawning')))
      .orderBy(desc(runEvents.id))
      .limit(1)
      .get()?.payload as { instruction?: unknown } | null | undefined;
    return typeof payload?.instruction === 'string' ? payload.instruction : undefined;
  }

  /** Whether the run's CLI works through one prompt and exits, so that its steps are not all told. */
  isOneShot(id: string): boolean {
    return this.exitsAfterTurn(this.row(id));
  }

  /**
   * Pauses a working run whose task passed the token limit. Its session is closed, or the agent would
   * go on; the run stays open with its worktree, and {@link resume} continues it. False when the run
   * is not at work any more.
   */
  async pauseAtTokenLimit(id: string, pause: TokenLimitPause): Promise<boolean> {
    return this.pause(id, { type: 'token_limit_reached', state: 'waiting_input', payload: pause });
  }

  /** The same at the monthly cost limit, only that the scheduler continues the run, or hands it over. */
  async pauseAtCostLimit(id: string): Promise<boolean> {
    return this.pause(id, { type: 'cost_limit_reached', state: 'rate_limited' });
  }

  private async pause(
    id: string,
    event: Pick<RunEventInput, 'type' | 'state' | 'payload'>,
  ): Promise<boolean> {
    return this.sessionLock.run(id, async () => {
      const sessionId = this.row(id).ptydSessionId;
      if (!sessionId || this.ptyd.status !== 'connected') return false;
      await this.saveLastScreen(id, sessionId);
      // The turn may have ended while the screen was read.
      const row = this.row(id);
      if (row.state !== 'working' || row.ptydSessionId !== sessionId || row.endedAt || row.cancelledAt)
        return false;
      this.stuckWatch.forget(id);
      this.record(id, {
        source: 'system',
        ...event,
        // The closing agent's last hooks (SessionEnd) must not finish the run: they no longer get in.
        patch: { ptydSessionId: null, hookTokenHash: sha256(randomBytes(32).toString('base64url')) },
      });
      await this.ptyd
        .get()
        .remove(sessionId)
        .catch(() => undefined);
      return true;
    });
  }

  /** Id of the run's latest state change (an event records `state` only when it changed it). */
  private latestStateEventId(runId: string): number | undefined {
    return this.db
      .select({ id: runEvents.id })
      .from(runEvents)
      .where(and(eq(runEvents.runId, runId), isNotNull(runEvents.state)))
      .orderBy(desc(runEvents.id))
      .limit(1)
      .get()?.id;
  }

  /**
   * Whether the run's CLI exits once its turn is done: a headless CLI (not Claude Code) started with
   * a prompt (`-p`, `exec`, `--message`), as every respawn is. Text typed into it is lost.
   */
  private exitsAfterTurn(row: Pick<RunRow, 'id' | 'agent' | 'prompt'>): boolean {
    if (providerAdapter(row.agent).hooks === 'native') return false;
    return row.prompt.trim() !== '' || this.hasEvent(row.id, 'respawning');
  }

  getTelemetry(id: string): RunTelemetry {
    const row = this.row(id);
    return this.telemetryOfRows([row]).get(id)!;
  }

  /**
   * Token, tool and time usage of a project's runs over the last `days` days, bucketed by local
   * date in core's time zone (oldest first, empty days included).
   */
  usageByDay(projectId: string, days: number): ProjectUsageDay[] {
    const dateOf = (d: Date) =>
      new Intl.DateTimeFormat('en-CA', {
        timeZone: this.config.timeZone,
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
      }).format(d);
    const buckets = new Map<string, ProjectUsageDay>();
    for (let i = days - 1; i >= 0; i--) {
      const date = dateOf(new Date(Date.now() - i * 86_400_000));
      buckets.set(date, {
        date,
        runs: 0,
        inputTokens: 0,
        outputTokens: 0,
        cachedTokens: 0,
        toolCalls: 0,
        durationSec: 0,
        estimatedRuns: 0,
      });
    }
    const since = new Date(Date.now() - days * 86_400_000);
    const rows = this.db
      .select()
      .from(runs)
      .where(and(eq(runs.projectId, projectId), gte(runs.createdAt, since)))
      .all();
    const removed = this.db
      .select()
      .from(removedRuns)
      .where(and(eq(removedRuns.projectId, projectId), gte(removedRuns.createdAt, since)))
      .all();
    const measured = this.telemetryOfRows(rows);
    const used = [
      ...rows.map((row) => ({ createdAt: row.createdAt, telemetry: measured.get(row.id)! })),
      ...removed.map((row) => ({ createdAt: row.createdAt, telemetry: row })),
    ];
    for (const { createdAt, telemetry } of used) {
      const bucket = buckets.get(dateOf(createdAt));
      if (!bucket) continue;
      bucket.runs += 1;
      bucket.inputTokens += telemetry.inputTokens;
      bucket.outputTokens += telemetry.outputTokens;
      bucket.cachedTokens += telemetry.cachedTokens;
      bucket.toolCalls += telemetry.toolCalls;
      bucket.durationSec += telemetry.durationSec;
      if (telemetry.isEstimated) bucket.estimatedRuns += 1;
    }
    return [...buckets.values()];
  }

  /** `liveToolCalls` counts the run's `PreToolUse` events; a compaction adds the ones retention removed. */
  private computeTelemetryForRow(
    row: RunRow,
    liveToolCalls: number,
    compaction?: RunEventCompaction,
  ): RunTelemetry {
    const endMs = row.endedAt ? row.endedAt.getTime() : Date.now();
    const durationSec = Math.max(0, Math.round((endMs - row.createdAt.getTime()) / 1000));
    const toolCalls = liveToolCalls + (compaction?.toolCalls ?? 0);

    const measured = row.transcriptPath
      ? readTranscriptUsage(row.transcriptPath, this.config.transcriptsDir, {
          db: this.db,
          runId: row.id,
          ended: row.endedAt !== null,
        })
      : null;
    const usage = measured ?? storedUsage(compaction);
    if (usage && usage.inputTokens + usage.outputTokens > 0) {
      return {
        runId: row.id,
        ...usage,
        tokensPerSecond: isLocalModel(row.model) ? (measured?.tokensPerSecond ?? null) : null,
        totalTokens: usage.inputTokens + usage.outputTokens + usage.cachedTokens,
        toolCalls,
        durationSec,
        isEstimated: false,
      };
    }

    if (row.state === 'queued') {
      return {
        runId: row.id,
        inputTokens: 0,
        outputTokens: 0,
        cachedTokens: 0,
        totalTokens: 0,
        toolCalls: 0,
        durationSec: 0,
        isEstimated: true,
        tokensPerSecond: null,
      };
    }

    const promptTokens = Math.max(40, Math.ceil((row.prompt?.length ?? 0) / 4));
    const inputTokens = promptTokens + 920 + toolCalls * 760;
    const outputTokens = (row.state === 'done' ? 640 : 260) + toolCalls * 290;
    return {
      runId: row.id,
      inputTokens,
      outputTokens,
      cachedTokens: 0,
      totalTokens: inputTokens + outputTokens,
      toolCalls,
      durationSec,
      isEstimated: true,
      tokensPerSecond: null,
    };
  }

  /** Plain run (no slot/quota checks); `queued` until {@link launch}. The scheduler owns dispatch. */
  getRun(id: string): Run {
    return this.withAttention([toRun(this.row(id))])[0] as Run;
  }

  /** Publishes the run again when something outside its own row changed its status (its checks ended). */
  republish(id: string): void {
    const row = this.db.select().from(runs).where(eq(runs.id, id)).get();
    if (row) this.emit('run', toRun(row), false);
  }

  /** A person looked at the finished run. A run that is not finished has nothing to acknowledge. */
  markSeen(id: string): Run {
    const run = this.getRun(id);
    if (run.status.seen || !FINISHED_STATES.has(run.state)) return run;
    this.db.update(runs).set({ seenAt: new Date() }).where(eq(runs.id, id)).run();
    this.republish(id);
    return this.getRun(id);
  }

  /** A person is done with a finished run that is not merged: ready to review, or failed. */
  dismiss(id: string): Run {
    const run = this.getRun(id);
    refuseContender(run);
    if (run.status.kind === 'done') return this.markSeen(id);
    if (run.status.kind !== 'ready' && run.status.reason !== 'failed')
      throw conflict('only a finished or failed run can be dismissed', 'not_dismissable');
    return this.resolve(id, 'dismissed');
  }

  /** Closes a finished run that only worked on the plan. Not seen by that: the person is told of it. */
  closePlanned(id: string): void {
    this.db.update(runs).set({ resolvedAt: new Date(), resolution: 'planned' }).where(eq(runs.id, id)).run();
    this.republish(id);
  }

  /** Records how a person closed the finished run; its next turn opens it again. */
  resolve(id: string, resolution: RunResolution): Run {
    const now = new Date();
    this.db.update(runs).set({ seenAt: now, resolvedAt: now, resolution }).where(eq(runs.id, id)).run();
    this.republish(id);
    return this.getRun(id);
  }

  /** The route the run uses now (a legacy run's model comes from its prompt's route tag). */
  currentRoute(id: string): Route {
    return routeOfRow(this.row(id));
  }

  /**
   * Refuses (409 `headless_needs_auto`) a new run whose first lane is a headless CLI in a mode that
   * would ask. Callers that change state before {@link enqueue} check first; a lane picked later (a
   * fallback, a handoff) is checked when it spawns.
   */
  assertStartable(input: CreateRunBody, origin?: RunOrigin): void {
    if (origin?.routes) return;
    const body = CreateRunBodySchema.parse(input);
    const { route, prompt } = this.startRoute(input, body, origin);
    this.refuseWithoutLocalModel(route);
    this.refuseHeadlessAsk(route.agent, body.permissionMode, prompt);
  }

  private refuseHeadlessAsk(agent: string, mode: PermissionMode, prompt: string): void {
    const problem = this.modeProblem(agent, mode, prompt.length > 0);
    if (problem) throw conflict(problem, 'headless_needs_auto');
  }

  /** Why `agent` cannot run in `mode`, or null. */
  private modeProblem(agent: string, mode: PermissionMode, hasPrompt: boolean): string | null {
    const provider = providerAdapter(agent);
    if (mode === 'plan' && provider.planNeedsLock && this.ptyd.cannotConfine)
      return `${provider.displayName} can't be kept from changing files on this server, so it can't start in Plan only. Start it in Autonomous mode, or pick another agent.`;
    return provider.headlessProblem(mode, hasPrompt);
  }

  /** A new run's persona, lane chain, starting lane and prompt (without its route tag). */
  private startRoute(
    input: CreateRunBody,
    body: ReturnType<typeof CreateRunBodySchema.parse>,
    origin?: RunOrigin,
  ): { persona: AgentPersona; routes: Route[]; routeIndex: number; route: Route; prompt: string } {
    // A successor keeps its predecessor's persona, also one deleted meanwhile; new work goes to its stand-in.
    const persona = origin?.predecessor ? body.persona : resolvePersona(body.persona);
    const tag = routingTag(body.prompt ?? '');
    const explicitAgent = tag?.agent ?? input.agent;
    const explicitModel = (body.model && body.model !== 'auto' ? body.model : undefined) ?? tag?.model;
    // An agent picked by hand (no tag) runs only there.
    const resolved = (): Route[] => {
      const chain = resolveRunRoutes(
        this.db,
        persona,
        explicitAgent || explicitModel ? { agent: explicitAgent, model: explicitModel } : undefined,
        body.projectId,
      );
      return input.agent && !tag ? chain.slice(0, 1) : chain;
    };
    let routes = origin?.routes ?? resolved();
    let routeIndex = origin?.routeIndex ?? 0;
    if (projectIsLocalOnly(this.db, body.projectId)) {
      const picked = Boolean(origin?.routes) || (!tag && Boolean(input.agent ?? explicitModel));
      ({ routes, routeIndex } = localOnlyRoutes(this.db, routes, routeIndex, picked));
    }
    const route = routes[routeIndex] ?? routes[0]!;
    const prompt = (body.prompt ?? '').replaceAll(new RegExp(ROUTE_TAG.source, 'gi'), '').trim();
    return { persona, routes, routeIndex, route, prompt };
  }

  /** OpenCode without a model it can use could only fail, and the reason is known before it starts. */
  private refuseWithoutLocalModel(route: Route): void {
    if (route.agent === 'opencode' && !isLocalModel(route.model))
      throw conflict(
        'OpenCode works with a model on your own server, and none is ready. Connect one in Settings, under Local models.',
        'no_local_model',
      );
  }

  /** Refuses (400) a run asked for with a model its agent does not offer; see refuseUnknownRunModel. */
  refuseUnknownModel(body: unknown): void {
    if (body && typeof body === 'object') refuseUnknownRunModel(this.db, body);
  }

  /**
   * The project is being deleted: nothing new starts in it until the returned function is called. A
   * start that is under way ends first, so that its worktree is not left behind.
   */
  async deletionBegins(projectId: string, mainPath: string): Promise<() => void> {
    if (this.deleting.has(projectId)) throw conflict(BEING_DELETED, 'project_deleting');
    this.deleting.add(projectId);
    for (let i = 0; i < 100 && startingWorktrees(mainPath).length > 0; i += 1)
      await new Promise((resolve) => setTimeout(resolve, 100));
    return () => this.deleting.delete(projectId);
  }

  isBeingDeleted(projectId: string): boolean {
    return this.deleting.has(projectId);
  }

  private refuseWhileDeleted(projectId: string): void {
    if (this.isBeingDeleted(projectId)) throw conflict(BEING_DELETED, 'project_deleting');
  }

  /**
   * Prepares the worktree and records the run as `queued`. Nothing is spawned yet; the
   * scheduler calls {@link launch} once a slot and quota are available.
   */
  async enqueue(input: CreateRunBody, origin?: RunOrigin): Promise<Run> {
    const body = CreateRunBodySchema.parse(input);
    const project = this.db.select().from(projects).where(eq(projects.id, body.projectId)).get();
    if (!project) throw notFound('no such project');
    this.refuseWhileDeleted(project.id);
    refuseArchived(project);
    const { persona, routes, routeIndex, route, prompt } = this.startRoute(input, body, origin);
    // Before the worktree exists, so a refused start leaves nothing behind.
    if (!origin?.routes) {
      this.refuseWithoutLocalModel(route);
      this.refuseHeadlessAsk(route.agent, body.permissionMode, prompt);
    }
    this.ptyd.assertCanStart(); // fail fast (503: unreachable or outdated) before touching git

    const id = randomUUID();
    const short = id.slice(0, 8);
    // From the worktree's creation to the row's insert the run counts as starting (runs/starting.ts);
    // once the row exists, or the start failed, it is judged by its row alone.
    const worktree = runWorktreePath(this.config.workspacesDir, project.slug, short);
    // First: without the conversation there is nothing to branch, and no worktree to take back.
    const conversation =
      origin?.point && origin.conversationOf
        ? await this.copyConversation(origin.conversationOf, origin.point, worktree, project.path)
        : null;
    try {
      // Its files would take the room it waits for: it gets them when it starts (see launch).
      const filesLater =
        newTasksWaitForDisk(this.db) &&
        !origin?.worktree &&
        !origin?.point &&
        (await runsGetWorktrees(project.path));
      const prepared: PreparedRunWorkspace = filesLater
        ? {
            workspace: { path: worktree, branch: origin?.branch ?? `emberline/run-${short}` },
            lifecycle: null,
            copied: null,
            notIgnored: null,
          }
        : await prepareRunWorkspace({
            db: this.db,
            workspacesDir: this.config.workspacesDir,
            project,
            runShort: short,
            ...(origin?.branch ? { branch: origin.branch } : {}),
            ...(origin?.worktree ? { shared: origin.worktree } : {}),
            ...(origin?.point ? { point: origin.point } : {}),
          });
      const { workspace } = prepared;

      this.refuseWhileDeleted(project.id);
      // A person may have chosen between two agents while the worktree was prepared.
      const before = origin?.predecessor ? this.row(origin.predecessor.id) : undefined;
      if (before?.resolution === 'not_kept') throw conflict('the result of this run was not kept');
      const now = new Date();
      this.db
        .insert(runs)
        .values({
          id,
          projectId: project.id,
          ticketId: origin?.ticketId ?? null,
          contender: before ? before.contender : (origin?.contender ?? null),
          agent: route.agent,
          model: route.model,
          credential: route.credential,
          routes,
          routeIndex,
          predecessorRunId: origin?.predecessor?.id ?? null,
          handoffCount: origin?.predecessor ? origin.predecessor.handoffCount : 0,
          persona,
          state: 'queued',
          prompt,
          permissionMode: body.permissionMode,
          branch: workspace.branch,
          worktreePath: workspace.path,
          title: origin?.title ?? promptTitle(prompt),
          ...conversation,
          // Replaced with the real token's hash at launch; nothing can authenticate before that.
          hookTokenHash: sha256(randomBytes(32).toString('base64url')),
          stateChangedAt: now,
          createdAt: now,
        })
        .run();
      // Synchronous with the insert: no dispatch can launch the run before its setup is on record.
      if (filesLater) this.note(id, FILES_LATER);
      this.notePrepared(id, prepared);
      const run = this.record(id, {
        source: 'system',
        type: 'queued',
        state: 'queued',
        ...(origin?.unattended ? { payload: { unattended: origin.unattended } } : {}),
      });
      origin?.queued?.(run);
      return run;
    } finally {
      doneStarting(project.path, worktree);
    }
  }

  /** What was copied into a new worktree, and the setup that runs in it at the start. */
  private notePrepared(id: string, { lifecycle, copied, notIgnored }: PreparedRunWorkspace): void {
    if (lifecycle && copied) {
      this.note(id, 'worktree_copied', {
        sha256: lifecycle.sha256,
        entries: copied,
        ...(notIgnored ? { notIgnored } : {}),
      });
      for (const entry of copied.filter(overCopyCap)) {
        this.note(id, 'worktree_copy_skipped', { path: entry.path, reason: entry.reason });
      }
    }
    if (lifecycle && lifecycle.config.setup.length > 0) {
      this.note(id, 'worktree_setup_pending', { sha256: lifecycle.sha256, setup: lifecycle.config.setup });
    }
  }

  /**
   * The files of a run that was put into the queue while the disk was almost full. False when it was
   * stopped, or its project deleted, meanwhile; a failure ends the run and says why.
   */
  private async prepareLate(row: RunRow): Promise<boolean> {
    const project = this.db.select().from(projects).where(eq(projects.id, row.projectId)).get();
    if (!project) throw notFound('no such project');
    try {
      // What a try that was cut off left.
      if (existsSync(row.worktreePath)) await pruneWorktree(project.path, row.worktreePath);
      const prepared = await prepareRunWorkspace({
        db: this.db,
        workspacesDir: this.config.workspacesDir,
        project,
        runShort: row.id.slice(0, 8),
        ...(row.branch ? { branch: row.branch } : {}),
      });
      const { workspace } = prepared;
      const now = this.db.select().from(runs).where(eq(runs.id, row.id)).get();
      if (now?.state !== 'queued' || now.cancelledAt || this.isBeingDeleted(project.id)) {
        if (workspace.path !== project.path) {
          await pruneWorktree(project.path, workspace.path).catch(() => undefined);
          if (workspace.branch)
            await git(project.path, ['branch', '-D', workspace.branch]).catch(() => undefined);
        }
        return false;
      }
      this.db
        .update(runs)
        .set({ branch: workspace.branch, worktreePath: workspace.path })
        .where(eq(runs.id, row.id))
        .run();
      this.notePrepared(row.id, prepared);
      this.note(row.id, FILES_READY);
      return true;
    } catch (error) {
      // Without the runner it stays in the queue.
      const now = this.db.select().from(runs).where(eq(runs.id, row.id)).get();
      if (now?.state === 'queued' && !isRunnerGone(error))
        this.record(row.id, {
          source: 'system',
          type: 'spawn_failed',
          state: 'failed',
          payload: { message: plainReason(error) },
          patch: { endedAt: new Date() },
        });
      throw error;
    } finally {
      doneStarting(project.path, row.worktreePath);
    }
  }

  /** Claude Code's conversation up to the point, as the session a new run opens (runs/session-copy.ts). */
  private async copyConversation(
    of: RunRow,
    point: RunPoint,
    worktree: string,
    cwd: string,
  ): Promise<{ agentSessionId: string; transcriptPath: string }> {
    const session = randomUUID();
    const transcriptPath = await copySession({
      log: of.transcriptPath ?? '',
      transcriptsDir: this.config.transcriptsDir,
      until: point.at,
      session,
      worktree: { from: of.worktreePath, to: worktree },
      cwd,
      signIn: signInFor(of.agent, runModel(of)),
    });
    return { agentSessionId: session, transcriptPath };
  }

  /** Whether no one watches the run: started by a cron job or a factory dispatch (its `queued` event says so). */
  unattendedOrigin(id: string): 'cron' | 'factory' | undefined {
    const event = this.db
      .select({ payload: runEvents.payload })
      .from(runEvents)
      .where(and(eq(runEvents.runId, id), eq(runEvents.type, 'queued')))
      .orderBy(asc(runEvents.id))
      .limit(1)
      .get();
    const origin = (event?.payload as { unattended?: unknown } | null | undefined)?.unattended;
    return origin === 'cron' || origin === 'factory' ? origin : undefined;
  }

  /**
   * Why a `waiting_input` run waits, if it is on a permission prompt or was found stalled (R6). Read
   * from the event that moved it into its current state and the hooks after it, not from
   * `lastEvent`: notes such as `auto_nudged` or `prompt_sent` overwrite that without changing state.
   */
  private waitingReason(id: string): 'Notification' | 'stall_detected' | undefined {
    const entered = this.db
      .select({ id: runEvents.id })
      .from(runEvents)
      .where(and(eq(runEvents.runId, id), isNotNull(runEvents.state)))
      .orderBy(desc(runEvents.id))
      .limit(1)
      .get();
    if (!entered) return undefined;
    const reason = this.db
      .select({ type: runEvents.type })
      .from(runEvents)
      .where(
        and(
          eq(runEvents.runId, id),
          gte(runEvents.id, entered.id),
          inArray(runEvents.type, ['Notification', 'stall_detected']),
        ),
      )
      .orderBy(asc(runEvents.id))
      .limit(1)
      .get();
    return reason?.type === 'Notification' || reason?.type === 'stall_detected' ? reason.type : undefined;
  }

  /** The run's open AskUserQuestion picker, if any (see {@link openPicker}), among its newest 200 events. */
  openPicker(id: string): AskUserQuestionSummary | null {
    return openPicker(this.newestEvents(id));
  }

  /** The plan the run's agent wants accepted, if any (see {@link openPlan}). */
  openPlan(id: string): string | null {
    return openPlan(this.newestEvents(id));
  }

  private newestEvents(id: string) {
    return this.db
      .select({ type: runEvents.type, payload: runEvents.payload })
      .from(runEvents)
      .where(eq(runEvents.runId, id))
      .orderBy(desc(runEvents.id))
      .limit(200)
      .all();
  }

  /** The permission prompt on the agent's screen, or null when there is none or its CLI's are not readable. */
  async permissionPrompt(id: string): Promise<PermissionPrompt | null> {
    const row = this.row(id);
    const read = providerAdapter(row.agent).permissionFromScreen;
    if (!read || !row.ptydSessionId || row.endedAt) return null;
    try {
      return read((await this.ptyd.get().snapshot(row.ptydSessionId, 0)).data) ?? null;
    } catch {
      return null;
    }
  }

  /** Whether the run already has an event of this type (e.g. a one-shot nudge that was sent). */
  hasEvent(id: string, type: string): boolean {
    return Boolean(
      this.db
        .select({ id: runEvents.id })
        .from(runEvents)
        .where(and(eq(runEvents.runId, id), eq(runEvents.type, type)))
        .limit(1)
        .get(),
    );
  }

  /** Spawns a queued run's agent with its initial prompt. */
  async launch(id: string): Promise<Run> {
    let row = this.row(id);
    if (row.state !== 'queued') throw conflict(`run is ${row.state}, not queued`);
    refuseRemovedAgent(row);
    if (this.hasEvent(id, FILES_LATER) && !this.hasEvent(id, FILES_READY)) {
      this.ptyd.assertCanStart();
      // A person can start it while the scheduler does.
      let preparing = this.preparing.get(id);
      if (!preparing) {
        preparing = this.prepareLate(row).finally(() => this.preparing.delete(id));
        this.preparing.set(id, preparing);
      }
      if (!(await preparing)) return this.getRun(id);
      row = this.row(id);
      if (row.state !== 'queued') return this.getRun(id);
    }
    if (waitsAfterCutOff(this.db, id)) await this.endStraySessions(id);
    // A branch opens its copy of the conversation (see enqueue); any other run has none before its start.
    const branched = row.agentSessionId !== null;
    return this.spawnAgent(row, {
      prompt: branched ? `${row.prompt}\n\n${BRANCH_NOTE}` : row.prompt || undefined,
      ...(row.agentSessionId ? { resumeSessionId: row.agentSessionId } : {}),
      type: 'spawned',
    });
  }

  /**
   * Continues a run after a limit reset (or on the user's request): types `text` into the live
   * session, or respawns `claude --resume <session>` in the same worktree when the process is
   * gone. The run counts as `starting` until the agent's next hook arrives.
   */
  async resume(id: string, text: string = CONTINUE_PROMPT): Promise<Run> {
    this.refuseWhileCleared(this.row(id));
    if (this.resuming.has(id)) throw conflict(ALREADY_CONTINUING, 'already_continuing');
    this.resuming.add(id);
    try {
      return await this.resumeOnce(id, text);
    } finally {
      this.resuming.delete(id);
    }
  }

  /** A clean-up checked that nobody works in the run's folder, and removes both. */
  private refuseWhileCleared(row: Pick<RunRow, 'id' | 'worktreePath'>): void {
    if (
      this.clearing.has(row.id) ||
      this.pruning.includes(row.worktreePath) ||
      this.teardowns.removing(row.id, row.worktreePath)
    )
      throw conflict('the clean-up is removing this run; start a new run', 'run_removing');
  }

  /**
   * `work` removes a finished run or its folder. Null, with nothing done, when the run was continued
   * since the clean-up listed it; and once `work` has begun, it cannot be continued.
   */
  private async clearIfFinished<T>(id: string, work: () => Promise<T>): Promise<T | null> {
    if (!this.stillFinished(id)) return null;
    return this.whileClearing(id, work);
  }

  private async whileClearing<T>(id: string, work: () => Promise<T>): Promise<T> {
    if (this.clearing.has(id)) return work();
    this.clearing.add(id);
    try {
      return await work();
    } finally {
      this.clearing.delete(id);
    }
  }

  private async resumeOnce(id: string, text: string): Promise<Run> {
    let row = this.row(id);
    if (row.cancelledAt) throw conflict('this run was stopped; start a new run');
    const cutOff = !row.ptydSessionId && waitsAfterCutOff(this.db, id);
    if (row.handedOffTo)
      throw conflict(`this run was handed off to run ${row.handedOffTo.slice(0, 8)}; continue that one`);
    // After those two: a stopped or handed-off run cannot be handed off, so it is not told to.
    refuseRemovedAgent(row);
    refuseAtCostLimit(this.db, { ...row, model: runModel(row) }, row.projectId);
    if (this.settingUp.has(id))
      throw conflict('the worktree is still being set up; the agent starts once setup is done');
    // A pending automatic retry is taken now (by the scheduler or the user's own resume).
    if (row.autoRetryAt) this.db.update(runs).set({ autoRetryAt: null }).where(eq(runs.id, id)).run();
    if (row.state === 'queued') return this.launch(id);
    row = await this.afterOneShotExit(row);
    if (row.ptydSessionId && !row.endedAt) {
      // Typed into a CLI that is starting or mid-turn, it would be taken as part of that turn (R9).
      if (!atPrompt(row.state)) throw conflict(`the agent is ${row.state}; continue it once it is waiting`);
      if (this.exitsAfterTurn(row)) throw conflict(SESSION_CLOSING, 'session_closing');
      const live = await this.sessionLock.run(id, async () => {
        await this.points.settled(id);
        const current = this.row(id);
        // A held run's close got there first: the agent is respawned below instead.
        if (!current.ptydSessionId || current.endedAt) return null;
        await this.typePrompt(current.ptydSessionId, text);
        return this.record(id, {
          source: 'system',
          type: 'resumed',
          state: 'starting',
          payload: { live: true, text: clip(text, LONG_PAYLOAD_MAX) },
        });
      });
      if (live) return live;
      row = this.row(id);
    }
    const costPaused = isPausedForCosts(row) && !cutOff;
    const paused = isPaused(row) || costPaused;
    let mode = PROVIDER_RUNTIME[row.agent as AgentId]?.resumeMode ?? 'session';
    // agy notes a conversation as the folder's latest only when it ends, and a pause cut it off.
    if ((paused || cutOff) && mode === 'continue_latest') mode = 'fresh';
    let instruction = text === CONTINUE_PROMPT ? undefined : text;
    const stuck = cutOff ? stuckHow(this.db, id) : null;
    // The conversation is what the agent repeats itself from.
    if (stuck === 'repeats') mode = 'fresh';
    const goOnPrompt = stuck ? STUCK_PROMPT : CUT_OFF_PROMPT;
    if (cutOff) {
      await this.endStraySessions(id);
      instruction ??= unreadRequest(this.db, id);
      // The person's words come first: the page and the search tell by its opening whose message it is.
      if (mode === 'session') text = [instruction, goOnPrompt].filter(Boolean).join('\n\n');
    }
    if (!row.agentSessionId && mode === 'session') {
      if (row.state === 'done') {
        // B19: a finished run's result stands; only this follow-up is impossible.
        this.note(id, 'resume_failed', { reason: 'no session' });
      } else {
        // E.g. rate limited without a session: it can never continue, so end it (or the scheduler retries forever).
        this.record(id, {
          source: 'system',
          type: 'resume_failed',
          state: 'failed',
          payload: { reason: 'no session' },
        });
      }
      throw conflict('this run has no agent session to resume; start a new run');
    }
    await this.points.settled(id);
    const previous = row.ptydSessionId;
    // Providers without session resume start a new conversation: it gets the handoff context first,
    // then the text (a bare "continue" adds nothing to it).
    let respawnPrompt = text;
    if (mode === 'fresh') {
      const reason = paused
        ? `it was paused at ${costPaused ? 'the monthly cost limit' : 'its token limit'}`
        : stuck
          ? 'it got stuck'
          : cutOff
            ? 'it was cut off by a restart or an ended sign-in'
            : 'the session ended';
      const context = buildHandoffPrompt(await this.handoffContext(row, reason, true));
      // The turn that was cut off may have been a follow-up, which the ticket does not tell.
      if (paused || cutOff) instruction ??= this.lastInstruction(id);
      respawnPrompt = [context, instruction, cutOff && goOnPrompt].filter(Boolean).join('\n\n');
    }
    const run = await this.spawnAgent(row, {
      prompt: respawnPrompt,
      resumeSessionId: mode === 'fresh' ? undefined : (row.agentSessionId ?? undefined),
      type: 'resumed',
      instruction,
    });
    if (previous) {
      // The exited terminal is superseded by the new one.
      await this.ptyd
        .get()
        .remove(previous)
        .catch(() => undefined);
    }
    return run;
  }

  /**
   * Ends `id` and continues its work as a new run on `route`, in the same worktree and branch, with
   * a prompt that hands over what was done. The successor is inserted first, so every listener that
   * sees the predecessor turn `done` also sees `handedOffTo` and does not treat it as finished work.
   */
  async handOff(id: string, route: Route, opts: HandOffOptions): Promise<Run> {
    // One handoff per run at a time: the guards are re-read inside the lock, so a second caller sees `handedOffTo`.
    return this.handoffLock.run(id, async () => {
      this.handingOver.set(id, this.row(id).worktreePath);
      try {
        return await this.handOffLocked(id, route, opts);
      } finally {
        this.handingOver.delete(id);
      }
    });
  }

  private beingHandedOver(worktreePath: string): boolean {
    return [...this.handingOver.values()].includes(worktreePath);
  }

  private async handOffLocked(id: string, route: Route, opts: HandOffOptions): Promise<Run> {
    const continuesHeld = () =>
      Boolean(opts.allowSystemFinishedCancel) && this.continuesInSuccessor(this.getRun(id));
    const row = this.row(id);
    const blocked = handoffBlocker(row, continuesHeld());
    if (blocked) throw conflict(blocked);
    this.refuseWhileCleared(row);
    if (row.worktreePath && !existsSync(row.worktreePath)) throw conflict(WORKTREE_GONE, 'worktree_missing');
    // Gemini CLI is gone: a successor cannot run there (it would wait in the queue for ever), and a
    // step on it in the predecessor's chain is not carried over.
    refuseRemovedAgent(route);
    const routes = runRoutes(row).filter((r) => isKnownAgent(r.agent));
    let routeIndex = routes.findIndex((r) => sameRoute(r, route));
    if (routeIndex < 0) {
      routes.push(route);
      routeIndex = routes.length - 1;
    }
    // Within the run prompt limit: the person's text whole, the context shortened (400 when it cannot fit).
    const prompt = successorPrompt(
      await this.handoffContext(row, opts.reason, false),
      opts.extraPrompt?.trim() ?? '',
    );
    // A person's handoff to a headless lane that would ask is refused before the run is retired; an
    // automatic one is checked when the successor spawns, as before (no mode is raised).
    if (opts.source === 'user')
      this.refuseHeadlessAsk(route.agent, row.permissionMode as PermissionMode, prompt);
    // A stop or a resume may have landed while the context was built: re-read before creating the
    // successor, so no orphan successor is left and the kill below reaches the current terminal.
    const current = this.row(id);
    const changed =
      handoffBlocker(current, continuesHeld()) ??
      (current.state !== row.state ? `the run is ${current.state} now` : undefined);
    if (changed) throw conflict(changed);
    const successor = await this.enqueue(
      {
        projectId: row.projectId,
        prompt,
        persona: opts.persona ?? (row.persona as AgentPersona),
        permissionMode: row.permissionMode as Run['permissionMode'],
      },
      {
        ticketId: row.ticketId ?? undefined,
        title: row.title ?? promptTitle(row.prompt) ?? undefined,
        worktree: { path: row.worktreePath, branch: row.branch },
        routes,
        routeIndex,
        predecessor: { id: row.id, handoffCount: row.handoffCount + (opts.automatic ? 1 : 0) },
        unattended: opts.unattended ?? this.unattendedOrigin(row.id),
      },
    );
    this.note(successor.id, 'handoff_from', {
      fromRunId: row.id,
      reason: opts.reason,
      message: `Took over from ${routeName({ agent: row.agent, model: runModel(row) ?? 'auto' })}: ${opts.reason}`,
    });
    const latest = this.row(id);
    // What a person wrote for the next turn goes to the run that has it.
    if (latest.nextMessage) {
      this.db
        .update(runs)
        // One the agent may already have still waits for a person.
        .set({
          nextMessage:
            latest.nextMessage.handedOverAfter === undefined
              ? { ...latest.nextMessage, error: null }
              : latest.nextMessage,
        })
        .where(eq(runs.id, successor.id))
        .run();
      this.db.update(runs).set({ nextMessage: null }).where(eq(runs.id, id)).run();
    }
    const sessionId = latest.ptydSessionId && !latest.endedAt ? latest.ptydSessionId : null;
    this.record(row.id, {
      source: opts.source,
      type: 'handed_off',
      state: 'done',
      payload: {
        toRunId: successor.id,
        route,
        reason: opts.reason,
        message: `Handed off to ${routeName(route)}: ${opts.reason}`,
      },
      patch: { endedAt: latest.endedAt ?? new Date(), handedOffTo: successor.id, autoRetryAt: null },
    });
    if (sessionId) {
      await this.ptyd
        .get()
        .kill(sessionId)
        .catch(() => undefined);
    }
    return this.getRun(successor.id);
  }

  /**
   * Whether a held run continues in a successor on its worktree: it was cancelled by the pipeline's
   * finished-step stop alone (before held runs stayed resumable), was not handed off, and its worktree
   * still exists. A person's stop stays final.
   */
  continuesInSuccessor(run: Run): boolean {
    return (
      isHeldRun(run) &&
      run.cancelled &&
      !run.handedOffTo &&
      Boolean(run.worktreePath) &&
      existsSync(run.worktreePath) &&
      this.cancelledOnlyByFinishedStep(run.id)
    );
  }

  /**
   * Whether the run was cancelled by the pipeline's finished-step stop alone. Only stop decisions
   * count: every `stop_requested`, and a `cancelled` that carries a reason or came from a person
   * (stop() of a queued or setting-up run). Reconcile's `cancelled` that only notes the exit
   * (`{exitCode, signal}`, source system) follows a stop_requested and decides nothing.
   */
  cancelledOnlyByFinishedStep(runId: string): boolean {
    const decisions = this.db
      .select({ type: runEvents.type, source: runEvents.source, payload: runEvents.payload })
      .from(runEvents)
      .where(and(eq(runEvents.runId, runId), inArray(runEvents.type, ['stop_requested', 'cancelled'])))
      .all()
      .map((e) => ({ ...e, reason: (e.payload as { reason?: unknown } | null)?.reason }))
      .filter((e) => e.type === 'stop_requested' || e.source !== 'system' || e.reason !== undefined);
    return (
      decisions.length > 0 && decisions.every((e) => e.source === 'system' && e.reason === FINISHED_STEP_STOP)
    );
  }

  /** Re-points a queued run at another route of its own chain (the scheduler's fallback for new runs). */
  bindRoute(id: string, routeIndex: number): Run {
    const row = this.row(id);
    if (row.state !== 'queued') throw conflict(`run is ${row.state}, not queued`);
    if (row.cancelledAt) throw conflict('this run was stopped');
    const route = runRoutes(row)[routeIndex];
    if (!route) throw conflict('no such route');
    return this.record(id, {
      source: 'system',
      type: 'route_bound',
      payload: {
        route,
        routeIndex,
        message: `Starting on ${routeName(route)} because the agent chosen first cannot take work now`,
      },
      patch: { agent: route.agent, model: route.model, credential: route.credential, routeIndex },
    });
  }

  /** Says once more that a run failed, after another agent was to take over and could not. */
  announceFailure(id: string): void {
    const run = this.getRun(id);
    if (run.state === 'failed') this.emit('run', run, true);
  }

  /** Ticket, last answer, worktree state and recent tool calls for a handoff prompt. */
  private async handoffContext(row: RunRow, reason: string, sameAgent: boolean): Promise<HandoffPromptInput> {
    const ticket = row.ticketId
      ? this.db.select().from(tickets).where(eq(tickets.id, row.ticketId)).get()
      : undefined;
    const [gitStatus, diffStat] = await Promise.all([
      git(row.worktreePath, ['status', '--short']).catch(() => ''),
      git(row.worktreePath, ['diff', '--stat', 'HEAD']).catch(() => ''),
    ]);
    const toolEvents = this.db
      .select()
      .from(runEvents)
      .where(and(eq(runEvents.runId, row.id), eq(runEvents.type, 'PreToolUse')))
      .orderBy(desc(runEvents.id))
      .limit(20)
      .all()
      .reverse();
    const recentTools = summarizeRecentTools(
      toolEvents.map((e) => {
        const p = (e.payload ?? {}) as {
          tool_name?: unknown;
          tool_input_summary?: unknown;
          message?: unknown;
        };
        const detail =
          typeof p.tool_input_summary === 'string'
            ? p.tool_input_summary
            : typeof p.message === 'string'
              ? p.message
              : '';
        return { name: typeof p.tool_name === 'string' ? p.tool_name : 'tool', detail: detail.slice(0, 200) };
      }),
    );
    return {
      ticket: ticket
        ? {
            key: ticket.key,
            title: ticket.title,
            body: ticket.body.replace(new RegExp(ROUTE_TAG.source, 'gi'), '').trim(),
          }
        : null,
      originalPrompt: withoutGroupContext(row.prompt),
      from: { agent: row.agent, model: runModel(row) },
      reason,
      finalMessage: this.finalMessage(row),
      gitStatus,
      diffStat,
      recentTools,
      sameAgent,
    };
  }

  /** Visible screen + recent scrollback of a run's terminal (serialized ANSI), if it has one. */
  async screen(id: string): Promise<string | undefined> {
    const row = this.row(id);
    if (!row.ptydSessionId || this.ptyd.status !== 'connected') return undefined;
    try {
      return (await this.ptyd.get().snapshot(row.ptydSessionId, SCREEN_SCROLLBACK)).data;
    } catch {
      return undefined;
    }
  }

  private async spawnAgent(
    row: RunRow,
    options: {
      prompt?: string;
      resumeSessionId?: string;
      type: 'spawned' | 'resumed';
      /** What the respawned agent is told apart from the context in `prompt`. */
      instruction?: string;
    },
  ): Promise<Run> {
    // Every way in checks this first; here it keeps an unknown agent from ever starting as Claude.
    refuseRemovedAgent(row);
    const project = this.db.select().from(projects).where(eq(projects.id, row.projectId)).get();
    if (!project) throw notFound('no such project');
    // Without a login Claude Code would sit at its sign-in screen in the run's terminal, which looks
    // like a hang. Say so instead (the tests' fake CLI needs no login).
    if (
      row.agent === 'claude' &&
      !isLocalModel(runModel(row)) &&
      (this.config.claudeCommand ?? 'claude') === 'claude'
    ) {
      const auth = getFactorySettings(this.db).providerAuth?.claude;
      if (auth && !auth.authenticated) {
        const message =
          'Claude Code is not signed in. Log in under Settings → Agents or add an Anthropic API key there, then start the run again.';
        return this.record(row.id, {
          source: 'system',
          type: 'agent_not_signed_in',
          state: 'failed',
          payload: { reason: 'not_signed_in', message },
          patch: { endedAt: new Date() },
        });
      }
    }
    // Enqueue refuses this for the first lane; a lane picked later (a fallback, a handoff) or a run
    // from before that check would deny every command that needs approval, without telling anyone.
    const headless = this.modeProblem(
      row.agent,
      row.permissionMode as PermissionMode,
      Boolean(options.prompt),
    );
    if (headless) {
      // A finished run's result stands; only this follow-up is refused.
      if (row.state === 'done') throw conflict(headless, 'headless_needs_auto');
      return this.record(row.id, {
        source: 'system',
        type: 'headless_needs_auto',
        state: 'failed',
        payload: { reason: 'headless_needs_auto', message: headless },
        patch: { endedAt: row.endedAt ?? new Date() },
      });
    }
    this.ptyd.assertCanStart(); // fail fast (503: unreachable or outdated) before the run is marked
    // `row` was read before the handover text was put together: the run may have moved on since.
    const now = this.row(row.id);
    if (now.cancelledAt && !row.cancelledAt) throw conflict('this run was stopped; start a new run');
    if (now.handedOffTo && !row.handedOffTo) throw conflict('this run was handed off; continue that one');
    if (now.state === 'starting' && row.state !== 'starting')
      throw conflict(ALREADY_CONTINUING, 'already_continuing');
    this.refuseWhileCleared(now);
    const hookToken = randomBytes(32).toString('base64url');
    // Mark as starting first so concurrent ticks never launch the same run twice.
    const starting = this.record(row.id, {
      source: 'system',
      type: options.type === 'spawned' ? 'launching' : 'respawning',
      state: 'starting',
      ...(options.type === 'resumed' && options.prompt
        ? {
            payload: {
              text: clip(options.prompt, LONG_PAYLOAD_MAX),
              ...(options.instruction ? { instruction: options.instruction } : {}),
            },
          }
        : {}),
      patch: { hookTokenHash: sha256(hookToken), endedAt: null, autoRetryAt: null },
    });

    // A fresh worktree's approved setup runs first, in the background: the caller (the scheduler's
    // dispatch, an API request) is not held for it, and the run stays `starting` meanwhile.
    const setup = options.type === 'spawned' ? this.pendingSetup(row.id) : null;
    if (setup) {
      this.settingUp.add(row.id);
      void this.setUpThenSpawn(row, project, options, hookToken, setup);
      return starting;
    }
    return this.spawnTerminal(
      row,
      project,
      options,
      hookToken,
      options.type === 'spawned' ? this.copyNote(row.id) : undefined,
    );
  }

  /** The first-prompt line about copied secrets git would not ignore, if any. */
  private copyNote(runId: string): string | undefined {
    const event = this.db
      .select({ payload: runEvents.payload })
      .from(runEvents)
      .where(and(eq(runEvents.runId, runId), eq(runEvents.type, 'worktree_copied')))
      .orderBy(asc(runEvents.id))
      .limit(1)
      .get();
    const notIgnored = (event?.payload as { notIgnored?: unknown } | null | undefined)?.notIgnored;
    if (!Array.isArray(notIgnored)) return undefined;
    return unignoredSecretsNote(notIgnored.filter((p): p is string => typeof p === 'string')) ?? undefined;
  }

  /** The setup commands recorded at enqueue for a fresh worktree, if any. */
  private pendingSetup(runId: string): string[] | null {
    const event = this.db
      .select({ payload: runEvents.payload })
      .from(runEvents)
      .where(and(eq(runEvents.runId, runId), eq(runEvents.type, 'worktree_setup_pending')))
      .orderBy(asc(runEvents.id))
      .limit(1)
      .get();
    const setup = (event?.payload as { setup?: unknown } | null | undefined)?.setup;
    return Array.isArray(setup) && setup.length > 0 && setup.every((c) => typeof c === 'string')
      ? (setup as string[])
      : null;
  }

  /** Whether the run is still the one to set up: not stopped, ended or handed off meanwhile. */
  private setupGoesOn(runId: string): boolean {
    const row = this.db.select().from(runs).where(eq(runs.id, runId)).get();
    return Boolean(row && row.state === 'starting' && !row.endedAt && !row.cancelledAt && !row.handedOffTo);
  }

  /**
   * Runs each setup command in order in the runner (10 min each), then spawns the agent. A failure
   * stops the setup but not the run: its first prompt says what failed. Never throws.
   */
  private async setUpThenSpawn(
    row: RunRow,
    project: typeof projects.$inferSelect,
    options: { prompt?: string; resumeSessionId?: string; type: 'spawned' | 'resumed' },
    hookToken: string,
    setup: string[],
  ): Promise<void> {
    try {
      let promptPrefix: string | undefined;
      this.note(row.id, 'worktree_setup_started', { commands: setup });
      const dockerEnv = await this.dockerEnvFor(row);
      const startedAt = Date.now();
      const deadline = startedAt + SETUP_TOTAL_MS;
      const provisioned = await ensureSetupPackageManager(row.worktreePath, setup, {
        execId: setupExecId(row.id),
        env: dockerEnv,
      });
      if (provisioned.status === 'cancelled' || !this.setupGoesOn(row.id)) return;
      this.noteProvisioning(row.id, provisioned);
      for (const [index, command] of setup.entries()) {
        if (!this.setupGoesOn(row.id)) return;
        const left = deadline - Date.now();
        if (left <= 0) {
          const skipped = setup.slice(index);
          this.note(row.id, 'worktree_setup_skipped', {
            commands: skipped,
            reason: `the whole setup may take ${SETUP_TOTAL_MS / 60_000} min`,
          });
          promptPrefix = setupSkippedPrefix(skipped);
          break;
        }
        const outcome = await runWorktreeCommand(
          command,
          row.worktreePath,
          Math.min(SETUP_TIMEOUT_MS, left),
          setupExecId(row.id),
          dockerEnv,
        );
        // Stopped meanwhile (its command was killed): nothing failed, and no agent starts.
        if (outcome.cancelled || !this.setupGoesOn(row.id)) return;
        // A restart took the runner away: the run goes on by itself, with its setup from the start.
        if (outcome.unanswered) throw outcome.unanswered;
        if (!outcome.ok) {
          this.note(row.id, 'worktree_setup_failed', {
            command,
            exitCode: outcome.exitCode,
            tail: outcome.tail,
          });
          promptPrefix = setupFailurePrefix(outcome);
          break;
        }
      }
      if (!promptPrefix)
        this.note(row.id, 'worktree_setup_finished', {
          commands: setup.length,
          durationMs: Date.now() - startedAt,
        });
      if (!this.setupGoesOn(row.id)) return;
      const note = this.copyNote(row.id);
      const prefix = promptPrefix && note ? `${promptPrefix}\n\n${note}` : (promptPrefix ?? note);
      await this.spawnTerminal(this.row(row.id), project, options, hookToken, prefix);
    } catch (error) {
      // spawnTerminal records its own spawn failures; anything else ends the run here, not in 3 min.
      const current = this.db.select().from(runs).where(eq(runs.id, row.id)).get();
      if (current && !current.endedAt && !current.ptydSessionId) this.recordSpawnFailure(current, error);
    } finally {
      this.settingUp.delete(row.id);
    }
  }

  /** Records the package manager setup needed: installed for it, or why that failed. */
  private noteProvisioning(runId: string, provisioned: ProvisionOutcome): void {
    if (provisioned.status === 'installed') {
      this.note(runId, 'worktree_toolchain_installed', {
        manager: provisioned.manager,
        version: provisioned.version,
        message: provisioned.message,
      });
    } else if (provisioned.status === 'failed') {
      this.note(runId, 'worktree_toolchain_failed', {
        manager: provisioned.manager,
        version: provisioned.version,
        message: `Could not install ${provisioned.manager} ${provisioned.version} for setup`,
        exitCode: provisioned.outcome.exitCode,
        timedOut: provisioned.outcome.timedOut,
        tail: provisioned.outcome.tail,
      });
    }
  }

  /** Spawns the agent's terminal for a run already marked `starting`. */
  private async spawnTerminal(
    row: RunRow,
    project: typeof projects.$inferSelect,
    options: { prompt?: string; resumeSessionId?: string; type: 'spawned' | 'resumed' },
    hookToken: string,
    promptPrefix?: string,
  ): Promise<Run> {
    const ptyd = this.ptyd.get();
    const persona = (row.persona as AgentPersona) ?? 'coder';
    const resolvedModel = (runModel(row) ??
      personaModelFor(this.db, persona, row.agent as AgentId)) as AgentModelId;

    const provider = providerAdapter(row.agent);
    // Read last, right before the start: a run that named a local model, or whose project allows only
    // those, never starts on anything else.
    const local = localRoute(this.db, row.agent, resolvedModel);
    if (!local && (isLocalModel(resolvedModel) || projectIsLocalOnly(this.db, row.projectId))) {
      const message = isLocalModel(resolvedModel)
        ? `${localModelName(resolvedModel)} can no longer be used by ${provider.displayName}. Test the server in Settings, under Local models, or move the run to another agent.`
        : `This project uses only local models, and ${provider.displayName} would use one in the cloud. Move the run to a local model.`;
      return this.record(row.id, {
        source: 'system',
        type: 'local_model_refused',
        state: 'failed',
        payload: { reason: 'local_model_refused', message },
        patch: { endedAt: new Date() },
      });
    }
    const dockerEnv = await this.dockerEnvFor(row);
    // The run may have waited in the queue or in its setup while a project left the group.
    const task = options.prompt && withCurrentGroupContext(this.db, row, options.prompt);
    if (task && options.type === 'spawned' && options.prompt === row.prompt && task !== row.prompt)
      this.db.update(runs).set({ prompt: task }).where(eq(runs.id, row.id)).run();
    // A fresh conversation is told all it needs; one that goes on, also in a branch, was told before.
    const fresh = options.type === 'spawned' && !options.resumeSessionId;
    // The project's and its group's skills are files: a new worktree needs them either way.
    const given = options.type === 'spawned' && task ? await this.giveSkills(row) : '';
    const personaPrompt = fresh && task ? provider.decoratePrompt(task, personaBrief(persona)) : task;
    // Tests with a stand-in for Claude count on the prompts as they wrote them.
    const skills = this.isRealClaude()
      ? await resolveSkillPluginPromptForPersona(this.db, persona, row.projectId, () =>
          usesTypeScript(row.worktreePath).catch(() => true),
        )
      : '';
    // A fresh start with a task learns once what its project's group asks of every agent, which skills it can open, in which
    // language to write, which stack ends in a program for which system, about the Docker engine and
    // the SDKs a person added.
    const told = fresh
      ? [
          instructionsText(currentInstructions(this.db, row.projectId)),
          given,
          provider.hooks === 'wrapper' ? skills : null,
          writingInstruction(getFactorySettings(this.db).language),
          TARGET_SYSTEM_PROMPT,
          dockerEnv.DOCKER_HOST
            ? dockerAllowed(this.db, row.projectId)
              ? DOCKER_PROMPT_PARAGRAPH
              : NO_DOCKER_PROMPT
            : null,
          customSdkPrompt(this.db),
          sdkVersionsPrompt(this.db),
        ]
      : [];
    const decorated = personaPrompt && [personaPrompt, ...told.filter(Boolean)].join('\n\n');
    // A failed worktree setup leads the first prompt, so the agent fixes it as part of the ticket.
    const effectivePrompt = promptPrefix
      ? decorated
        ? `${promptPrefix}\n\n${decorated}`
        : promptPrefix
      : decorated;

    // A pre-0.2.0 row has no stored route: it gets the key it would have got then.
    const credential =
      row.routes.length === 0
        ? defaultCredentialFor(this.db, row.agent as AgentId)
        : (row.credential as Credential);
    // A run on the user's own server gets no key of a provider: it would be sent there.
    const extraEnv = local ? {} : getProviderEnvFromSettings(this.db, row.agent, credential);
    // Antigravity AI credits are a setting in agy's shared settings.json; the CLI seed writes it per run.
    if (row.agent === 'antigravity') {
      extraEnv.EMBERLINE_USE_CREDITS = row.credential === 'credits' ? '1' : '0';
      // The agy wrapper uses the key only when told to: a key in the environment alone is no choice.
      if (credential === 'api_key') extraEnv.EMBERLINE_AGY_API_KEY = '1';
    }
    // Tests substitute a fake `claude`; the Claude-specific extras need the real CLI.
    const isRealClaude = this.isRealClaude();
    // Nobody could keep a wrapped CLI from changing something elsewhere through them while it only plans.
    const mcpServers =
      isRealClaude &&
      provider.browserTools &&
      !(provider.hooks === 'wrapper' && row.permissionMode === 'plan')
        ? resolveMcpServersForPersona(this.db, persona, row.projectId).customMcpServers
        : {};
    const browserTools = this.browserToolsFor(row.agent, persona, row.projectId);

    const browserFiles = browserFilesFor(this.config);
    if (browserTools) {
      await ensureRunnerBrowserDaemon(this.ptyd, RUNNER_BROWSER_DIR, browserFiles).catch(() => null);
    }

    // The run's own worktree, never main: a QA run checks its own work. hookUrl is how the runner
    // reaches core (`http://core:7420` in compose); localhost is the runner itself.
    const demoUrl = agentDemoUrl(this.config, this.demoTokens, row.projectId, row.id);
    // The CLI gets its own id for the route's model, from the catalog. A model it no longer offers
    // runs on the CLI's default rather than failing, and the run says so. A stand-in for Claude
    // takes no model at all.
    const { cliModel, unresolved } =
      local || (provider.hooks === 'native' && !isRealClaude)
        ? {}
        : launchModel(
            row.agent as AgentId,
            resolvedModel,
            providerListRead(this.db, row.agent as AgentId),
            credential,
          );
    if (unresolved) {
      this.note(row.id, 'model_unresolved', {
        model: unresolved,
        message: `${provider.displayName} does not list the model ${unresolved}; the run uses ${provider.displayName}'s default model.`,
      });
    }
    const spec = provider.launch({
      runId: row.id,
      hookToken,
      coreUrl: this.config.hookUrl,
      hookCommand: this.config.hookCommand,
      permissionMode: row.permissionMode as Run['permissionMode'],
      model: cliModel,
      prompt: effectivePrompt,
      resumeSessionId: options.resumeSessionId,
      newConversation: options.type === 'resumed' && !options.resumeSessionId,
      extraEnv,
      ...(local ? { endpoint: adapterEndpoint(local) } : {}),
      browserTools,
      mcpServers: Object.keys(mcpServers).length > 0 ? mcpServers : undefined,
      claude: {
        localConfigDir: path.join(
          homeOf('local', path.resolve(this.config.transcriptsDir, '../..')),
          '.claude/projects/emberline-local',
        ),
        command: this.config.claudeCommand,
        // Only a fresh start carries the ticket prompt; a resumed session already has the instruction.
        ticketRun: fresh && !!row.ticketId,
        extraSystemPrompt: provider.hooks === 'native' ? skills || undefined : undefined,
      },
    });

    const personaPrefix =
      persona !== 'coder' && findPersona(persona) ? `[${findPersona(persona)!.shortLabel}] ` : '';
    const modelSuffix =
      isRealClaude && resolvedModel && resolvedModel !== 'auto' ? ` (${localModelName(resolvedModel)})` : '';
    // The hook is the runner image's (root's): no agent can replace what its node processes preload.
    // The dev stack's is the checkout's (written by ensureRunnerBrowserDaemon above).
    const playwrightEnv: Record<string, string> =
      browserTools && row.agent === 'claude' && isRealClaude
        ? { NODE_OPTIONS: `--require ${browserFiles.hook}` }
        : {};
    try {
      const session = await ptyd.spawn({
        file: spec.file,
        args: spec.args,
        cwd: row.worktreePath,
        signIn: signInFor(row.agent, runModel(row)),
        ...(provider.planNeedsLock && row.permissionMode === 'plan'
          ? { confine: this.ptyd.confineToReading(row.worktreePath, signInFor(row.agent, runModel(row))) }
          : {}),
        env: {
          ...spec.env,
          ...extraEnv,
          ...playwrightEnv,
          ...dockerEnv,
          // Every CLI's own commits (a merge of main, a fix-up) carry the project's commit identity.
          ...gitIdentityEnv(commitIdentityFor(this.db, row.projectId)),
          EMBERLINE_DEMO_URL: demoUrl,
          EMBERLINE_MODEL: resolvedModel,
        },
        meta: {
          kind: 'agent',
          runId: row.id,
          projectId: row.projectId,
          title: `${personaPrefix}${provider.displayName}${modelSuffix} · ${row.title ?? project.name}`,
        },
      });
      const run = this.record(row.id, {
        source: 'system',
        type: options.type,
        payload: {
          ...(options.resumeSessionId ? { resumeSessionId: options.resumeSessionId } : {}),
          browserTools,
        },
        patch: { ptydSessionId: session.id },
      });
      const after = this.row(row.id);
      if (after.cancelledAt || after.handedOffTo) {
        // Stopped or handed off while the terminal was being created: end it now instead of letting it work.
        await ptyd.kill(session.id, 'SIGKILL').catch(() => undefined);
        void this.reconcile();
      }
      return run;
    } catch (error) {
      this.recordSpawnFailure(this.row(row.id), error);
      throw error;
    }
  }

  /** A start that failed because the runner went away meanwhile is a restart's doing, not the agent's. */
  private recordSpawnFailure(row: RunRow, error: unknown): void {
    const payload = { message: (error as Error).message };
    if (isRunnerGone(error)) this.recordCutOff(row, 'spawn_failed', payload);
    else
      this.record(row.id, {
        source: 'system',
        type: 'spawn_failed',
        state: 'failed',
        payload,
        patch: { endedAt: new Date() },
      });
  }

  /** Puts the skills of the project and its group into the worktree, and tells of them. */
  private async giveSkills(row: RunRow): Promise<string> {
    const given = currentSkills(this.db, row.projectId);
    try {
      await placeSkills(row.worktreePath, given);
    } catch (error) {
      this.note(row.id, 'group_skills_failed', {
        message: `The skills could not be put into the worktree: ${(error as Error).message}`,
      });
      return '';
    }
    return skillsText(given, row.worktreePath);
  }

  private isRealClaude(): boolean {
    return (this.config.claudeCommand ?? 'claude') === 'claude';
  }

  /** Whether a run of this agent and role gets the tools of the live browser. */
  private browserToolsFor(agent: string, persona: AgentPersona, projectId: string): boolean {
    if (!providerAdapter(agent).browserTools) return false;
    const forced = process.env.EMBERLINE_PLAYWRIGHT_MCP;
    if (forced === '1' || forced === 'true') return true;
    if (forced === '0' || forced === 'false') return false;
    return this.isRealClaude() && resolveMcpServersForPersona(this.db, persona, projectId).playwrightEnabled;
  }

  /** The project and the folder of a run, without anything else of it. */
  placeOf(id: string): Pick<RunRow, 'projectId' | 'worktreePath'> | undefined {
    return this.db
      .select({ projectId: runs.projectId, worktreePath: runs.worktreePath })
      .from(runs)
      .where(eq(runs.id, id))
      .get();
  }

  /**
   * What a run's events said about the browser up to `through`. A run at work is asked about every
   * second or so, and its events only grow, so each is read once.
   */
  private readonly browserSteps = new Map<string, RunBrowserSteps>();
  private readonly navigations = new Map<string, { through: number; url: string | null }>();

  private newestEvent(runId: string): number {
    return (
      this.db
        .select({ id: runEvents.id })
        .from(runEvents)
        .where(eq(runEvents.runId, runId))
        .orderBy(desc(runEvents.id))
        .limit(1)
        .get()?.id ?? 0
    );
  }

  /** The run's steps in the browser: how many, and the latest of them, newest first. */
  private browserStepsOf(runId: string): RunBrowserSteps {
    const newest = this.newestEvent(runId);
    const known = this.browserSteps.get(runId) ?? { through: 0, count: 0, looked: false, recent: [] };
    if (known.through === newest) return known;
    // Only browser calls and a few commands carry a summary, so this reads little of a long run.
    const added = this.db
      .select()
      .from(runEvents)
      .where(
        and(
          eq(runEvents.runId, runId),
          gt(runEvents.id, known.through),
          lte(runEvents.id, newest),
          eq(runEvents.type, 'PreToolUse'),
          sql`(json_extract(${runEvents.payload}, '$.tool_input_summary') IS NOT NULL
            OR json_extract(${runEvents.payload}, '$.tool_name') LIKE 'mcp__playwright__%')`,
        ),
      )
      .orderBy(desc(runEvents.id))
      .limit(BROWSER_STEPS_MAX)
      .all()
      .filter((e) => {
        const { toolName, detail } = toolCallOf(e.payload);
        return isBrowserToolCall(toolName, detail);
      });
    const steps: RunBrowserSteps = {
      through: newest,
      count: Math.min(known.count + added.length, BROWSER_STEPS_MAX),
      // Test commands that start a browser of their own are not a look at the app.
      looked: known.looked || added.some((e) => toolCallOf(e.payload).toolName.startsWith(PLAYWRIGHT_TOOL)),
      recent: [...added, ...known.recent].slice(0, BROWSER_STEPS_RECENT),
    };
    remember(this.browserSteps, runId, steps);
    return steps;
  }

  /** What the run does in the browser now, for its page and for Code > Browser. */
  browserOf(id: string, now = Date.now()): RunBrowser {
    const row = this.row(id);
    const toolEvent = and(eq(runEvents.runId, id), inArray(runEvents.type, ['PreToolUse', 'PostToolUse']));
    const newest = this.db
      .select()
      .from(runEvents)
      .where(toolEvent)
      .orderBy(desc(runEvents.id))
      .limit(BROWSER_MODE_EVENTS)
      .all()
      .filter((e) => !isWorktreeNote(e.payload));
    const steps = this.browserStepsOf(id);
    const started = this.db
      .select({ payload: runEvents.payload })
      .from(runEvents)
      .where(and(eq(runEvents.runId, id), inArray(runEvents.type, ['spawned', 'resumed'])))
      .orderBy(desc(runEvents.id))
      .all()
      .map((e) => (e.payload as { browserTools?: unknown } | null)?.browserTools)
      .find((v) => typeof v === 'boolean');
    const hasTools =
      typeof started === 'boolean'
        ? started
        : this.browserToolsFor(row.agent, (row.persona as AgentPersona) ?? 'coder', row.projectId);
    const ended = Boolean(row.endedAt) || row.state === 'done' || row.state === 'failed';
    // Retention removed an old run's steps: nothing can be said about them.
    const forgotten = steps.count === 0 && compactionOf(this.db, id) !== undefined;
    // A pass without one step in the browser is the agent's guess; its ticket is held for it too.
    const reported = this.latestCheckResult(id);
    const guessed = reported?.outcome === 'passed' && steps.count === 0 && !forgotten;
    return {
      shown: steps.looked || (!forgotten && isBrowserCheck(row)),
      mode: runBrowserMode(
        {
          hasTools,
          ended,
          working: row.state === 'working' || row.state === 'starting',
          steps: steps.count,
        },
        newest.map((e) => ({ type: e.type, at: e.ts.getTime(), ...toolCallOf(e.payload) })),
        now,
      ),
      steps: steps.count,
      recent: steps.recent.map((e) => browserAction(row, e)),
      result: guessed
        ? {
            ...reported,
            outcome: 'not_tested',
            summary: UNSEEN_CHECK_SUMMARY,
          }
        : reported,
    };
  }

  /**
   * The browser calls among a run's last events, kept until it has a newer event: an open live browser
   * asks about once a second, and most runs have ended long ago.
   */
  private readonly browserCalls = new Map<string, Map<string, RunBrowserCalls>>();

  private readBrowserCalls(runId: string, newest: number): RunBrowserCalls {
    const events = this.db
      .select()
      .from(runEvents)
      .where(eq(runEvents.runId, runId))
      .orderBy(desc(runEvents.id))
      .limit(80)
      .all()
      .filter((e) => {
        if (e.type !== 'PreToolUse' && e.type !== 'PostToolUse') return false;
        const { toolName, detail } = toolCallOf(e.payload);
        return toolName.startsWith(PLAYWRIGHT_TOOL) || (toolName === 'Bash' && Boolean(detail));
      });
    return {
      newest,
      lastAt: Math.max(0, ...events.map((e) => e.ts.getTime())),
      started: events.filter((e) => e.type === 'PreToolUse'),
    };
  }

  /** Lists recent Playwright MCP and Bash Playwright browser actions across runs for a project. */
  listBrowserAgentActions(projectId: string): {
    actions: BrowserAgentAction[];
    agentActive: boolean;
  } {
    const projectRuns = this.db
      .select({
        id: runs.id,
        title: runs.title,
        persona: runs.persona,
        state: runs.state,
        // For each run one look at the end of its events, all in this one statement.
        newest: sql<number | null>`(select max(e.id) from run_events e where e.run_id = runs.id)`,
      })
      .from(runs)
      .where(eq(runs.projectId, projectId))
      .orderBy(desc(runs.createdAt))
      .limit(20)
      .all();
    const before = this.browserCalls.get(projectId);
    const calls = new Map<string, RunBrowserCalls>();
    const actions: BrowserAgentAction[] = [];
    const nowMs = Date.now();
    let agentActive = false;

    for (const r of projectRuns) {
      const { newest } = r;
      if (newest === null) continue;
      const known = before?.get(r.id);
      const call = known?.newest === newest ? known : this.readBrowserCalls(r.id, newest);
      calls.set(r.id, call);
      if (r.state === 'working' && nowMs - call.lastAt < 60_000) agentActive = true;
      for (const e of call.started) actions.push(browserAction(r, e));
    }
    this.browserCalls.set(projectId, calls);

    actions.sort((a, b) => b.id - a.id);
    return {
      actions: actions.slice(0, 25),
      agentActive,
    };
  }

  /**
   * Projects whose agent is using a browser now (a working run with a browser tool call in the last
   * minute), each with the URL its agent navigated to last. The Live Browser follows an agent's tab
   * only while exactly one project has one (core cannot tell which tab another project's agent
   * drives in the shared Chromium), and prefers the tab at that URL.
   */
  browserAgentActivity(now = Date.now()): Map<string, BrowserAgentActivity> {
    const since = now - BROWSER_AGENT_WINDOW_MS;
    // Newest first and only some of them: no index has the time of an event, and a run has thousands.
    const rows = this.db
      .select({ id: runs.id, projectId: runs.projectId })
      .from(runs)
      .where(eq(runs.state, 'working'))
      .all()
      .flatMap(({ id, projectId }) =>
        this.db
          .select({ payload: runEvents.payload, ts: runEvents.ts })
          .from(runEvents)
          .where(and(eq(runEvents.type, 'PreToolUse'), eq(runEvents.runId, id)))
          .orderBy(desc(runEvents.id))
          .limit(BROWSER_AGENT_EVENTS)
          .all()
          .filter((e) => e.ts.getTime() >= since)
          .map((e) => ({ projectId, ...e })),
      );
    return browserAgentActivity(
      rows.map((r) => {
        const p = (r.payload ?? {}) as Record<string, unknown>;
        return {
          projectId: r.projectId,
          toolName: typeof p.tool_name === 'string' ? p.tool_name : '',
          detail: typeof p.tool_input_summary === 'string' ? p.tool_input_summary : '',
          at: r.ts.getTime(),
        };
      }),
      now,
    );
  }

  /**
   * The URL a run's agent navigated to last, for finding its page. Null before it did, and while the
   * agent of another open run went to the same app: a page there could be that one's.
   */
  browserUrlOf(runId: string): string | null {
    const url = this.lastNavigation(runId);
    if (!url) return null;
    const app = browserAppOf(url);
    const others = this.db
      .select({ id: runs.id })
      .from(runs)
      .where(and(isNull(runs.endedAt), ne(runs.id, runId)))
      .all();
    const shared = others.some(({ id }) => {
      const theirs = this.lastNavigation(id);
      return theirs !== null && browserAppOf(theirs) === app;
    });
    return shared ? null : url;
  }

  private lastNavigation(runId: string): string | null {
    const newest = this.newestEvent(runId);
    const known = this.navigations.get(runId) ?? { through: 0, url: null };
    if (known.through === newest) return known.url;
    const last = this.db
      .select({ payload: runEvents.payload })
      .from(runEvents)
      .where(
        and(
          eq(runEvents.runId, runId),
          gt(runEvents.id, known.through),
          lte(runEvents.id, newest),
          eq(runEvents.type, 'PreToolUse'),
          sql`json_extract(${runEvents.payload}, '$.tool_name') = ${NAVIGATE_TOOL}`,
        ),
      )
      .orderBy(desc(runEvents.id))
      .limit(1)
      .get();
    const url = last ? navigateUrl(toolCallOf(last.payload)) : known.url;
    remember(this.navigations, runId, { through: newest, url });
    return url;
  }

  /** Applies a hook forwarded by `emberline-hook`. The per-run token is the only credential. */
  ingestHook(envelope: HookEnvelope, token: string | undefined): Run {
    const row = this.db.select().from(runs).where(eq(runs.id, envelope.runId)).get();
    if (!row || !token || !tokenMatches(token, row.hookTokenHash)) {
      throw new HttpError(401, 'unauthorized', 'invalid hook token');
    }
    // One sent again tells nothing new once the agent went on, or when it did arrive the first time.
    const lastHookAt = this.lastHookAt.get(row.id);
    const payload = envelope.payload as Record<string, unknown>;
    if (envelope.late && lastHookAt && envelope.receivedAt <= lastHookAt) {
      // Except that the agent got a prompt: a message that waits is settled by it (next-message.ts).
      // Under a name of its own, for it begins no turn now.
      if (envelope.event === 'UserPromptSubmit')
        this.note(
          row.id,
          'prompt_taken',
          summarizePayload(payload, projectPasswordMask(this.db, row.projectId)),
        );
      return this.getRun(row.id);
    }
    this.lastHookAt.set(row.id, envelope.receivedAt);
    const patch: Partial<RunRow> = {};
    if (typeof payload.session_id === 'string' && payload.session_id !== row.agentSessionId) {
      patch.agentSessionId = payload.session_id;
    }
    if (
      typeof payload.transcript_path === 'string' &&
      payload.transcript_path !== row.transcriptPath &&
      isAcceptableTranscriptPath(payload.transcript_path, this.config.transcriptsDir)
    ) {
      patch.transcriptPath = payload.transcript_path;
    }
    // A late hook (e.g. SessionEnd after a kill) must not revive an ended or stopped run.
    const live = !row.endedAt && !row.cancelledAt;
    // Before anyone hears that the turn ended: a prompt that follows waits for the files.
    if (live && envelope.event === 'Stop') void this.points.save(row.id);
    // The agent is alive: the stall watchdog starts over.
    if (live) this.stuckWatch.forget(row.id);
    // The run's agent and model decide how its limit messages read and which quota pool they hit.
    const provider = runAdapter(row.agent, runModel(row));
    const limits = {
      model: runModel(row),
      cliModel: cliModelOf(row.agent, runModel(row), providerListRead(this.db, row.agent as AgentId)),
      timeZone: this.config.timeZone,
    };
    const step = hookTransition(row, envelope, provider, limits, live);
    Object.assign(patch, step.patch);
    const summary = summarizePayload(payload, projectPasswordMask(this.db, row.projectId));
    // Claude's open question picker raises a permission prompt: the Notification carries the picker's
    // questions, so attention shows it as the agent's question rather than a permission.
    if (envelope.event === 'Notification' && isPermissionNotification(payload)) {
      const ask = this.openPicker(row.id);
      if (ask) summary.ask_user_question = ask;
    }
    const run = this.record(row.id, {
      source: 'hook',
      type: envelope.event,
      state: step.next,
      payload: summary,
      patch,
    });
    // The plan was accepted, maybe in the terminal: an agent started again later must not be back to
    // planning. How far the person went is not known here, so it then asks before each change. Only
    // Claude has that prompt; from another agent, which holds the token too, it would lift its own block.
    if (
      live &&
      row.agent === 'claude' &&
      envelope.event === 'PostToolUse' &&
      payload.tool_name === 'ExitPlanMode' &&
      row.permissionMode === 'plan'
    )
      this.setPermissionMode(row.id, 'default');
    const { retry } = step;
    if (retry.kind === 'scheduled') {
      const max = AUTO_RETRY_DELAYS_MS.length;
      const minutes = Math.round((retry.at.getTime() - Date.now()) / 60_000);
      this.note(row.id, 'retry_scheduled', {
        attempt: retry.attempt,
        max,
        retryAt: retry.at.toISOString(),
        reason: retry.reason,
        message: `Temporary provider error; retrying in ${minutes} min (attempt ${retry.attempt}/${max}): ${retry.reason}`,
      });
      return this.getRun(row.id);
    }
    if (retry.kind === 'gave_up') {
      this.note(row.id, 'retry_gave_up', {
        attempts: retry.attempts,
        reason: retry.reason,
        message: `Gave up after ${retry.attempts} automatic retries: ${retry.reason}`,
      });
    }
    if (step.next === 'rate_limited') {
      this.emit('rateLimited', run, provider.rateLimitFromHook(envelope.event, envelope.payload, limits));
    }
    return run;
  }

  /**
   * Stops a run for good: cancels a queued run, ends a rate-limited one waiting for its window, or
   * terminates the agent process (reconciliation records the end). A stopped run never resumes,
   * and hooks arriving after the stop do not change its state.
   */
  async stop(
    id: string,
    opts: { source?: 'user' | 'system'; reason?: string; setAside?: boolean } = {},
  ): Promise<Run> {
    const source = opts.source ?? 'user';
    const reasonPayload = opts.reason
      ? { reason: opts.reason, ...(opts.setAside ? { setAside: true } : {}) }
      : undefined;
    const row = this.row(id);
    const cancelledAt = row.cancelledAt ?? new Date();
    const transition = stopTransition(row, this.settingUp.has(id));
    if (transition.kind === 'cancel') {
      return this.record(id, {
        source,
        type: 'cancelled',
        state: 'failed',
        payload: reasonPayload,
        patch: { endedAt: row.endedAt ?? new Date(), cancelledAt },
      });
    }
    if (transition.kind === 'ended') return this.withAttention([toRun(row)])[0] as Run;
    if (transition.kind === 'cancel_setup') {
      // Still in worktree setup: no agent to stop yet. The running setup command is killed (on a
      // runner older than ptyd protocol 3 it runs out); the setup then ends without spawning.
      const stopped = this.record(id, {
        source,
        type: 'cancelled',
        state: 'failed',
        payload: reasonPayload,
        patch: { endedAt: new Date(), cancelledAt },
      });
      await cancelCommand(setupExecId(id));
      return stopped;
    }
    // Live, or still spawning (no terminal yet): spawnAgent checks the flag once the terminal exists.
    const run = this.record(id, {
      source,
      type: 'stop_requested',
      payload: reasonPayload,
      patch: { cancelledAt },
    });
    const { sessionId } = transition;
    if (sessionId) {
      await this.ptyd
        .get()
        .kill(sessionId)
        .catch(() => {
          // Already exited; reconcile will notice.
        });
      // Interactive CLI TUIs (e.g. Claude sitting at the `>` prompt) sometimes trap SIGTERM;
      // ensure the PTY is force-killed if it hasn't exited within 1.2s.
      const fallbackTimer = setTimeout(() => {
        try {
          if (this.ptyd.status !== 'connected') return;
          void this.ptyd
            .get()
            .kill(sessionId, 'SIGKILL')
            .catch(() => undefined)
            .finally(() => {
              void this.reconcile();
            });
        } catch {
          // ptyd disconnected or test app closed
        }
      }, 1_200);
      fallbackTimer.unref();
    }
    void this.reconcile();
    return run;
  }

  /**
   * Sets a run aside for good, with `reason` (Match origin, before it replaces the history the run's
   * work is based on): a live run is stopped as stop() does; a finished one, which stop() would leave
   * as it is, is marked stopped all the same with a `cancelled` event. Either way it never merges
   * (its pipeline stands down, see wasSetAside) and no longer waits to merge; its branch and its
   * worktree stay as they are.
   */
  async setAside(id: string, reason: string): Promise<Run> {
    const row = this.row(id);
    if (stopTransition(row, this.settingUp.has(id)).kind !== 'ended')
      return this.stop(id, { source: 'user', reason, setAside: true });
    return this.record(id, {
      source: 'user',
      type: 'cancelled',
      payload: { reason, setAside: true },
      patch: { cancelledAt: row.cancelledAt ?? new Date() },
    });
  }

  /** Whether the run was set aside (setAside): then nothing of it is merged any more. */
  wasSetAside(id: string): boolean {
    return this.db
      .select({ payload: runEvents.payload })
      .from(runEvents)
      .where(and(eq(runEvents.runId, id), inArray(runEvents.type, ['stop_requested', 'cancelled'])))
      .all()
      .some((e) => (e.payload as { setAside?: unknown } | null)?.setAside === true);
  }

  /**
   * The agent's `ticket_complete` call. Same credential as hooks. Recorded as a protected run event
   * and, for a ticket run, as the ticket's completion (latest wins).
   */
  recordCompletion(runId: string, token: string | undefined, input: TicketCompleteBody): void {
    const row = this.liveRunForAgent(runId, token);
    const body = maskDeep(TicketCompleteBody.parse(input), projectPasswordMask(this.db, row.projectId));
    // Of two agents on one task, only the kept result hands anything over (tickets/contenders.ts).
    if (row.ticketId && !row.contender) {
      const now = new Date();
      const completion: TicketCompletion = { runId, ...body, at: now.toISOString() };
      this.db.update(tickets).set({ completion, updatedAt: now }).where(eq(tickets.id, row.ticketId)).run();
    }
    // After the ticket row: TicketService broadcasts the ticket on this note.
    this.note(runId, 'ticket_complete', {
      summary: body.summary,
      handoff: body.handoff,
      blockers: body.blockers,
    });
  }

  /** The agent's `check_result` call: how its check of the app ended. The completion pipeline acts on it. */
  recordCheckResult(runId: string, token: string | undefined, rawBody: unknown): void {
    const row = this.liveRunForAgent(runId, token);
    const parsed = BrowserCheckResult.safeParse(rawBody);
    if (!parsed.success) throw badRequest(parsed.error.issues.map((i) => i.message).join('; '));
    const result = maskDeep(parsed.data, projectPasswordMask(this.db, row.projectId));
    // An agent that asked for an account in vain stopped at the sign-in, also when it does not say so.
    const asked = this.signalOfThisTurn(runId, TEST_ACCOUNT_ASKED) as { accounts?: unknown[] } | null;
    const inVain = asked?.accounts?.length === 0;
    this.note(runId, 'check_result', {
      ...result,
      signInNeeded: result.outcome !== 'passed' && (result.signInNeeded || inVain),
    });
  }

  /** The agent's `test_account` call: the logins its task may use. Only their names are noted. */
  agentTestAccounts(runId: string, token: string | undefined): AgentTestAccounts {
    const answer = accountsForRun(this.db, this.liveRunForAgent(runId, token));
    this.note(runId, TEST_ACCOUNT_ASKED, { accounts: answer.accounts.map((a) => a.name) });
    return answer;
  }

  /**
   * The `emberline-mcp` server's check-in when the agent's CLI starts it: this run's agent has the
   * `ticket_complete` tool, so the completion gate may wait for it. Noted once per run (protected
   * from pruning); a later check-in (a resumed session starts the server again) changes nothing.
   */
  recordCompletionToolReady(runId: string, token: string | undefined): void {
    this.liveRunForAgent(runId, token);
    if (this.hasEvent(runId, 'completion_tool_ready')) return;
    this.note(runId, 'completion_tool_ready');
  }

  /**
   * The agent's `preview` tool: starts the run's own preview if it does not run, waits (bounded by
   * {@link agentPreviewWaitMs}) for a container start to end, and answers the runner-side URL. Same
   * credential as hooks, so a run only ever acts on its own preview.
   */
  async agentPreview(
    runId: string,
    token: string | undefined,
    rawBody: unknown,
  ): Promise<AgentPreviewResponse> {
    const row = this.liveRunForAgent(runId, token);
    const parsed = AgentPreviewBody.safeParse(rawBody ?? {});
    if (!parsed.success) throw badRequest(parsed.error.issues.map((i) => i.message).join('; '));
    return agentPreview(
      {
        status: () => this.previewStatus(row.id),
        start: () => this.startPreview(row.id, {}, undefined, 'hook'),
        pendingStart: () => {
          const linking = this.linkJobs.get(row.id);
          return linking
            ? linking.done.then(() => this.composeJobs.get(row.id)?.done)
            : this.composeJobs.get(row.id)?.done;
        },
        nothingToPreview: () =>
          approvedPreviewService(this.db, row.projectId) ||
          this.detectPreviewCommand(row.projectId, row.worktreePath)
            ? null
            : 'this run has no preview: the approved worktree.yml has no preview service and package.json no dev, start or preview script',
        browserUrl: () =>
          resolveBrowserUrl(
            {
              db: this.db,
              config: this.config,
              runPreviewStatus: (id) => this.previewStatus(id),
              mainPreviews: this.mainPreviews,
              demoTokens: this.demoTokens,
            },
            row.projectId,
            row.id,
          ),
        waitMs: this.agentPreviewWaitMs,
        lastStartAt: () => this.agentPreviewStarts.get(row.id),
        recordStart: (at) =>
          at === undefined ? this.agentPreviewStarts.delete(row.id) : this.agentPreviewStarts.set(row.id, at),
        cooldownMs: this.agentPreviewCooldownMs,
      },
      parsed.data,
    );
  }

  /** The run an agent-side call (hook token) is for: 404 unknown, 401 wrong token, 409 ended. */
  private liveRunForAgent(runId: string, token: string | undefined): RunRow {
    const row = this.db.select().from(runs).where(eq(runs.id, runId)).get();
    if (!row) throw new HttpError(404, 'not_found', 'run not found');
    if (!token || !tokenMatches(token, row.hookTokenHash)) {
      throw new HttpError(401, 'unauthorized', 'invalid hook token');
    }
    if (row.endedAt || row.cancelledAt) throw new HttpError(409, 'run_ended', 'the run has ended');
    return row;
  }

  /**
   * The run's completion signal of the current turn: the newest `ticket_complete` payload, only if
   * it is newer than the run's latest `UserPromptSubmit` (a person's reply or an automatic prompt
   * starts a new turn, which must signal again).
   */
  latestCompletion(runId: string): { summary: string; handoff: string; blockers: string[] } | null {
    const p = this.signalOfThisTurn(runId, 'ticket_complete') as {
      summary?: string;
      handoff?: string;
      blockers?: string[];
    } | null;
    return p && { summary: p.summary ?? '', handoff: p.handoff ?? '', blockers: p.blockers ?? [] };
  }

  /** How the agent said its browser check ended, in the current turn only; null when it did not. */
  latestCheckResult(runId: string): BrowserCheckResult | null {
    const payload = this.signalOfThisTurn(runId, 'check_result');
    return payload ? (BrowserCheckResult.safeParse(payload).data ?? null) : null;
  }

  /** The payload of the newest note of `type`, unless a prompt started a new turn since. */
  private signalOfThisTurn(runId: string, type: string): object | null {
    const newest = (of: string) =>
      this.db
        .select()
        .from(runEvents)
        .where(and(eq(runEvents.runId, runId), eq(runEvents.type, of)))
        .orderBy(desc(runEvents.id))
        .limit(1)
        .get();
    const signal = newest(type);
    if (!signal) return null;
    const prompt = newest('UserPromptSubmit');
    return prompt && prompt.id > signal.id ? null : (signal.payload ?? {});
  }

  /** Appends an informational system event (no state change) to a run's timeline. */
  note(id: string, type: string, payload?: unknown): void {
    let run: Run;
    try {
      run = this.record(id, { source: 'system', type, payload });
    } catch {
      // The run was removed meanwhile.
      return;
    }
    this.emit('note', run, type, payload);
  }

  /**
   * The newest run of a ticket that is still in play: its process is alive, or it is rate limited
   * and waiting for the quota window (process gone, resumed by the scheduler later). B11: the latter
   * used to be ignored, so a second run could be started on the same ticket.
   */
  activeRunForTicket(ticketId: string): Run | undefined {
    const row = this.db
      .select()
      .from(runs)
      .where(and(eq(runs.ticketId, ticketId), runStillActive()))
      .orderBy(desc(runs.createdAt))
      .get();
    return row ? (this.withAttention([toRun(row)])[0] as Run) : undefined;
  }

  latestRunForTicket(ticketId: string): Run | undefined {
    const row = this.db
      .select()
      .from(runs)
      .where(eq(runs.ticketId, ticketId))
      .orderBy(desc(runs.createdAt))
      .get();
    return row ? (this.withAttention([toRun(row)])[0] as Run) : undefined;
  }

  /**
   * Types a follow-up prompt into the live agent session and submits it. Multi-line text is
   * sent as a bracketed paste so embedded newlines don't submit early. The resulting
   * `UserPromptSubmit` hook moves the run back to `working`.
   *
   * A CLI that is still starting may drop typed text, so prompts wait until it is ready. A person's
   * prompt during a turn is queued by the CLI; Emberline's own (`automatic`) prompts wait for an
   * idle CLI instead, so they never land in the middle of a turn (R9).
   */
  async sendPrompt(id: string, text: string, opts: { automatic?: boolean } = {}): Promise<Run> {
    // Typed and recorded before a held run's close looks at the session (closeHeldSession, the idle sweep).
    return this.sessionLock.run(id, async () => {
      await this.points.settled(id);
      const row = this.row(id);
      refuseRemovedAgent(row);
      // Its session can still be open while its folder is removed, or after that.
      this.refuseWhileCleared(row);
      if (row.worktreePath && !existsSync(row.worktreePath))
        throw conflict(WORKTREE_GONE, 'worktree_missing');
      // Emberline's own prompts go in: the run is then paused with them, and goes on with them.
      if (!opts.automatic) refuseAtCostLimit(this.db, { ...row, model: runModel(row) }, row.projectId);
      if (!row.ptydSessionId || row.endedAt) throw conflict('the agent session has ended; start a new run');
      if (row.cancelledAt) throw conflict('this run was stopped; start a new run');
      // A one-shot CLI exits after its turn: typed into it, the prompt would be lost with no one told.
      if (this.exitsAfterTurn(row)) throw conflict(SESSION_CLOSING, 'session_closing');
      if (row.state === 'starting')
        throw conflict('the agent is still starting; send your prompt once it is ready');
      if (opts.automatic && !atPrompt(row.state))
        throw conflict(`the agent is ${row.state}; not interrupting it`);
      const stateBefore = this.latestStateEventId(id);
      await this.typePrompt(row.ptydSessionId, text);
      const run = this.record(id, {
        source: 'user',
        type: 'prompt_sent',
        payload: { length: text.length, text: clip(text, LONG_PAYLOAD_MAX) },
      });
      // The CLI may already have taken the prompt and stopped again: its state changes decided then.
      if (this.latestStateEventId(id) === stateBefore) this.emit('prompted', run);
      return run;
    });
  }

  /**
   * A pass that sees the present: one already running may have listed the sessions before the exit
   * that matters, so it is waited out first. A pass someone started meanwhile also began after it.
   */
  private async reconcileNow(): Promise<void> {
    if (this.reconcilePass) await this.reconcilePass;
    if (this.reconcilePass) return this.reconcilePass;
    await this.reconcile();
  }

  /**
   * The run, re-read after a check of its session when its CLI is a one-shot one whose session is
   * still open: it may have finished its turn and be about to exit. Once its exit is noted, a prompt
   * respawns it.
   */
  private async afterOneShotExit(row: RunRow): Promise<RunRow> {
    if (!row.ptydSessionId || row.endedAt || !this.exitsAfterTurn(row)) return row;
    return this.afterSessionCheck(row);
  }

  /**
   * The run, re-read after asking the runner about its session alone: one that exited (or is gone)
   * is noted as the run's end first. Does not wait for a reconcile pass, which may be held by an
   * auto-GC pass for a minute.
   */
  private async afterSessionCheck(row: RunRow): Promise<RunRow> {
    const sessionId = row.ptydSessionId;
    if (!sessionId || row.endedAt || this.ptyd.status !== 'connected') return row;
    let sessions: SessionInfo[];
    try {
      ({ sessions } = await this.ptyd.get().list());
    } catch {
      // The runner went away mid-call: the run stays as it is, and the next reconcile retries.
      return this.row(row.id);
    }
    const session = sessions.find((s) => s.id === sessionId);
    if (session?.status !== 'running') await this.recordSessionEnd(row.id, sessionId, session);
    return this.row(row.id);
  }

  /** Whether the runner takes commands now. */
  runnerReady(): boolean {
    return this.ptyd.status === 'connected' && !this.ptyd.startRefusal();
  }

  /** Whether the run's completion pipeline (settle wait, checks, merge) is going. */
  isPipelineBusy(id: string): boolean {
    return this.pipelineBusyRuns.has(id);
  }

  /**
   * Marks a run's completion pipeline as going (true) or finished (false; calls are counted). The idle
   * sweep leaves such a run open: the merge may still need the agent to resolve a conflict.
   */
  pipelineBusy(id: string, busy: boolean): void {
    const left = (this.pipelineBusyRuns.get(id) ?? 0) + (busy ? 1 : -1);
    if (left > 0) this.pipelineBusyRuns.set(id, left);
    else this.pipelineBusyRuns.delete(id);
  }

  /**
   * Sends a follow-up prompt to a run: types into the live PTY when running, or respawns
   * `claude --resume` when the process has ended.
   */
  async prompt(id: string, text: string, opts: { automatic?: boolean } = {}): Promise<Run> {
    let row = this.row(id);
    // Resume refuses it, and says first that it was stopped or handed off when it was.
    if (!isKnownAgent(row.agent)) return this.resume(id, text);
    if (row.state === 'queued') throw conflict('the agent has not started yet; it is queued');
    // Also while it respawns for a resume: a second resume would start another agent.
    if (row.state === 'starting')
      throw conflict('the agent is still starting; send your prompt once it is ready');
    row = await this.afterOneShotExit(row);
    if (row.ptydSessionId && !row.endedAt) return this.sendPrompt(id, text, opts);
    if (!row.agentSessionId) throw conflict('no agent session to continue; start a new run');
    return this.resume(id, text);
  }

  /**
   * Takes a finished run out of Plan only and continues it with `text`. The mode belongs to the agent's
   * session, so an open one is closed first and the agent starts again, free to work.
   */
  async startWork(id: string, text: string): Promise<Run> {
    let row = await this.afterOneShotExit(this.row(id));
    if (row.permissionMode !== 'plan')
      throw conflict('This run may change files already. Write to the agent instead.', 'not_plan_only');
    if (row.state !== 'done' && row.state !== 'failed')
      throw conflict(`the agent is ${row.state}; send your prompt once it is waiting`);
    if (!row.endedAt) {
      await this.closeHeldSession(id);
      row = this.row(id);
      if (!row.endedAt) throw conflict(SESSION_CLOSING, 'session_closing');
    }
    this.setPermissionMode(id, 'auto');
    try {
      return await this.resume(id, text);
    } catch (error) {
      // Refused before the agent was started again: the run is as it was.
      if (this.row(id).state === row.state) this.setPermissionMode(id, 'plan');
      throw error;
    }
  }

  /** What a person allowed the run's agent from now on, also when it is started again later. */
  setPermissionMode(id: string, mode: PermissionMode): void {
    const from = this.row(id).permissionMode;
    if (from === mode) return;
    this.db.update(runs).set({ permissionMode: mode }).where(eq(runs.id, id)).run();
    this.note(id, 'mode_changed', { from, to: mode });
  }

  /** Raw keys into a live session (an open picker); no paste brackets, no submit. */
  async sendKeys(id: string, keys: string): Promise<void> {
    return this.sessionLock.run(id, async () => {
      const row = this.row(id);
      refuseRemovedAgent(row);
      if (!row.ptydSessionId || row.endedAt) throw conflict('the agent session has ended; start a new run');
      if (row.cancelledAt) throw conflict('this run was stopped; start a new run');
      await this.ptyd.get().write(row.ptydSessionId, keys);
    });
  }

  /**
   * Types `text` into the agent's terminal. Controls are stripped first (newline and tab stay): an
   * ESC or C1 control from the content (agent-controlled build output, paths, code) could otherwise
   * end the bracketed paste and inject keystrokes.
   */
  private async typePrompt(sessionId: string, raw: string): Promise<void> {
    const ptyd = this.ptyd.get();
    const text = stripControlChars(raw.replace(/\r\n?/g, '\n'));
    // Outside a paste a tab would be a keystroke (completion in the CLI): it is typed as a space.
    const input = text.includes('\n') ? `\x1b[200~${text}\x1b[201~` : text.replace(/\t/g, ' ');
    await ptyd.write(sessionId, input);
    await new Promise((resolve) => setTimeout(resolve, SUBMIT_DELAY_MS));
    await ptyd.write(sessionId, '\r');
  }

  private defaultBranch(projectId: string): string {
    const project = this.db.select().from(projects).where(eq(projects.id, projectId)).get();
    return project?.defaultBranch ?? 'main';
  }

  async diff(id: string, scope: DiffScope = 'branch'): Promise<RunDiffSummary> {
    const row = this.row(id);
    const reviewed = scope === 'review' ? this.reviewed(id) : null;
    if (scope === 'review' && !reviewed) throw conflict('no changes were asked for on this run yet');
    return inspectDiff(
      row.worktreePath,
      this.defaultBranch(row.projectId),
      scope,
      row.id,
      row.branch,
      reviewed && existsSync(row.worktreePath)
        ? { from: reviewed.commit, to: await snapshotRunOutput(row.worktreePath) }
        : undefined,
    );
  }

  /** The run's work as it was when a person last asked for changes on its branch; null before that. */
  reviewed(id: string): { commit: string; at: Date } | null {
    const row = this.row(id);
    for (const runId of predecessorChain(this.db, id)) {
      const of = this.row(runId);
      // A run that took over works on the same branch: the review of its predecessor still counts.
      if (of.branch === row.branch && of.reviewedCommit && of.reviewedAt)
        return { commit: of.reviewedCommit, at: of.reviewedAt };
    }
    return null;
  }

  /** Remembers the run's work as a person reviewed it, so a later look can show only what is new. */
  async markReviewed(id: string): Promise<void> {
    const row = this.row(id);
    if (!row.worktreePath || !existsSync(row.worktreePath)) return;
    const commit = await snapshotRunOutput(row.worktreePath);
    // The ref keeps the commit from git's clean-up; it is never pushed.
    await execGitFile(['update-ref', `${REVIEW_REF_PREFIX}${id}`, commit], { cwd: row.worktreePath });
    this.db.update(runs).set({ reviewedCommit: commit, reviewedAt: new Date() }).where(eq(runs.id, id)).run();
  }

  async fileDiff(id: string, relPath: string, scope: DiffScope = 'branch'): Promise<RunFileDiff> {
    const row = this.row(id);
    return inspectFileDiff(
      row.worktreePath,
      this.defaultBranch(row.projectId),
      scope,
      relPath,
      scope === 'review' ? this.reviewed(id)?.commit : undefined,
    );
  }

  /** Content hash of one file as the diff listing reports it (null when unhashable). */
  async fileHash(id: string, relPath: string): Promise<string | null> {
    const row = this.row(id);
    return hashWorktreeFile(row.worktreePath, this.defaultBranch(row.projectId), relPath);
  }

  /** Branch-diff hashes of the given files that are in the diff (others absent); null when the worktree is gone. */
  async reviewHashes(id: string, relPaths: readonly string[]): Promise<Map<string, string> | null> {
    const row = this.row(id);
    return reviewFileHashes(row.worktreePath, this.defaultBranch(row.projectId), relPaths);
  }

  /** One side of a file (worktree or base branch) for re-anchoring review comments; null when absent, throws when unreadable or over 2 MB. */
  async reviewSide(id: string, relPath: string, side: 'modified' | 'original'): Promise<string | null> {
    const row = this.row(id);
    return readReviewSide(row.worktreePath, this.defaultBranch(row.projectId), relPath, side);
  }

  async stage(id: string, body: GitStageBody): Promise<RunDiffSummary> {
    const row = this.row(id);
    await stageWorktreeFiles(row.worktreePath, body);
    return this.diff(id, 'branch');
  }

  async commit(id: string, body: GitCommitBody): Promise<GitCommitResponse> {
    const row = this.row(id);
    await assertCommitSecretFree(effectiveFactorySettings(this.db, row.projectId), id, row.worktreePath);
    const res = await commitWorktree(
      row.worktreePath,
      row.branch,
      body,
      commitIdentityFor(this.db, row.projectId),
    );
    this.record(id, {
      source: 'user',
      type: 'committed',
      payload: { sha: res.sha, message: body.message.slice(0, 200) },
    });
    return res;
  }

  async push(id: string): Promise<GitPushResponse> {
    const row = this.row(id);
    const project = this.db.select().from(projects).where(eq(projects.id, row.projectId)).get();
    // The account or SSH key goes only to the project's own repository URL, never to an origin an
    // agent set; an ssh address without its key fails here, before anything runs.
    const account = project?.repoUrl
      ? gatewayRemoteFor(this.db, this.gitGateway, project, project.repoUrl)
      : null;
    let res: GitPushResponse;
    try {
      res = await pushWorktreeBranch(
        row.worktreePath,
        row.branch,
        this.defaultBranch(row.projectId),
        account,
      );
    } catch (error) {
      if (!project?.repoUrl && error instanceof HttpError) {
        const origin = await execGitFile(['remote', 'get-url', 'origin'], { cwd: row.worktreePath }).then(
          (r) => r.stdout.trim(),
          () => '',
        );
        if (ACCESS_FAILURE.test(error.message) && origin && accountForGitRemote(this.db, origin)) {
          throw new HttpError(
            error.statusCode,
            error.code,
            `${error.message} ${CONNECT_FOR_ACCOUNT}`,
            error.details,
          );
        }
      }
      throw error;
    }
    this.record(id, {
      source: 'user',
      type: 'pushed',
      payload: { branch: res.branch, remote: res.remote },
    });
    return res;
  }

  async artifacts(id: string): Promise<RunArtifact[]> {
    const row = this.row(id);
    return listWorktreeArtifacts(row.worktreePath, this.defaultBranch(row.projectId));
  }

  async buildOutputs(id: string): Promise<RunBuildOutputsResponse> {
    const row = this.row(id);
    const hostRoot = this.config.workspacesHostDir;
    const hostWorktreePath =
      hostRoot && row.worktreePath.startsWith(`${this.config.workspacesDir}/`)
        ? path.join(hostRoot, path.relative(this.config.workspacesDir, row.worktreePath))
        : null;
    return {
      worktreePath: row.worktreePath,
      hostWorktreePath,
      outputs: await this.outputs.withoutCopies(row, await this.listOwnBuildOutputs(row.worktreePath)),
      archivedCount: this.outputs.archivedCount(id),
    };
  }

  /**
   * listBuildOutputs for a worktree that really is where it should be under the workspaces root;
   * one an agent swapped for a symlink is not walked (nothing is listed).
   */
  private async listOwnBuildOutputs(worktreePath: string): Promise<RunBuildOutput[]> {
    const real = await realDirUnder(this.config.workspacesDir, worktreePath).catch(() => null);
    return real ? listBuildOutputs(worktreePath) : [];
  }

  /**
   * Opens a build output for download; only files the lister reports as deliverables qualify. The
   * file is opened once without following links and streamed from that descriptor, so an agent
   * cannot swap a symlink in after the check (the worktree is agent-writable).
   */
  async openBuildOutput(
    id: string,
    relPath: string,
  ): Promise<{ stream: Readable; fileName: string; size: number }> {
    const row = this.row(id);
    const { rel } = resolveSafeWorktreePath(row.worktreePath, relPath);
    const outputs = await this.listOwnBuildOutputs(row.worktreePath);
    const match = outputs.find((o) => o.path === rel);
    if (!match) throw notFound('no such build output');
    const opened = await openFileUnder(this.config.workspacesDir, row.worktreePath, rel).catch(() => null);
    if (!opened) throw notFound('no such build output');
    return { stream: streamOpenedFile(opened), fileName: match.name, size: opened.size };
  }

  async readArtifact(
    id: string,
    relPath: string,
  ): Promise<{ buffer: Buffer; contentType: string; fileName: string }> {
    const row = this.row(id);
    return readWorktreeArtifact(row.worktreePath, relPath);
  }

  /**
   * Prunes the linked git worktree (`/workspaces/.worktrees/...`) for an ended run, keeping
   * the run record and git branch intact. Active runs must be stopped first.
   */
  async pruneWorktree(id: string, rawBody?: PruneWorktreeBody): Promise<PruneWorktreeResponse> {
    const { force } = PruneWorktreeBodySchema.parse(rawBody ?? {});
    // From before the checks until it is gone (or its teardown keeps it): no agent goes on in it meanwhile.
    const { worktreePath } = this.row(id);
    this.pruning.push(worktreePath);
    try {
      return await this.pruneWorktreeNow(id, force);
    } finally {
      this.pruning.splice(this.pruning.indexOf(worktreePath), 1);
    }
  }

  /** Whether an agent in this folder is being continued, or got a prompt it has not begun with yet. */
  private async someoneGoesOnIn(worktreePath: string): Promise<boolean> {
    const open = () => this.db.select().from(runs).where(eq(runs.worktreePath, worktreePath)).all();
    // A prompt being typed now is recorded first; the next one is refused (see `pruning`).
    for (const { id, endedAt } of open()) if (!endedAt) await this.sessionLock.run(id, async () => undefined);
    return open().some(
      (run) =>
        this.resuming.has(run.id) ||
        (!run.endedAt && this.promptSentSince(run.id, latestDoneEventId(this.db, run.id)) !== undefined),
    );
  }

  private async pruneWorktreeNow(id: string, force: boolean): Promise<PruneWorktreeResponse> {
    let row = this.row(id);
    // A prune that goes on in the background records its outcome after this event (`since`).
    const since =
      this.db
        .select({ id: runEvents.id })
        .from(runEvents)
        .where(eq(runEvents.runId, id))
        .orderBy(desc(runEvents.id))
        .limit(1)
        .get()?.id ?? 0;
    // Its agent may have exited since the last reconcile: noted here, a pass running now is not waited for.
    if (!row.endedAt) row = await this.afterSessionCheck(row);
    if (!row.endedAt && row.state !== 'done' && row.state !== 'failed') {
      throw conflict('stop the active run before pruning its worktree');
    }
    if (row.state === 'rate_limited' && !row.cancelledAt) {
      throw conflict('this run is waiting for its quota and will resume in this worktree; stop it first');
    }
    // Only a sharer that is still active blocks a manual prune; two ended runs must not lock each other out.
    const shared = worktreeSharedWith(this.db, row, { stillRunning: true });
    if (shared) throw conflict(`run ${shared.id.slice(0, 8)} still works in this worktree`);
    const goesOn = await this.someoneGoesOnIn(row.worktreePath);
    if (goesOn || this.beingHandedOver(row.worktreePath))
      throw conflict('another agent is about to go on in this worktree');
    const project = this.db.select().from(projects).where(eq(projects.id, row.projectId)).get();
    if (!project) throw notFound('no such project');
    if (!force && row.worktreePath !== project.path) await assertNothingToLose(row.worktreePath, project);
    const recordPruned = (removed: boolean) => {
      if (removed) {
        this.record(id, {
          source: 'user',
          type: 'worktree_pruned',
          payload: { worktreePath: row.worktreePath },
        });
      }
    };
    let removed = false;
    // Once a teardown job ends (also in the background): a worktree it could not remove is noted, so
    // the prune's "Teardown is running" note ends and says so.
    const after = (r: boolean) => {
      removed = r;
      recordPruned(r);
      if (!r && existsSync(row.worktreePath)) {
        this.record(id, {
          source: 'system',
          type: 'worktree_prune_failed',
          payload: { worktreePath: row.worktreePath },
        });
      }
    };
    // One prune of a worktree at a time until its teardown job runs: a second one (the same run, or one
    // sharing the worktree after a handoff) waits, then follows that job, so no archive copy races a
    // teardown or a prune.
    const started = await this.teardowns.pruneLock.run(row.worktreePath, async () => {
      const running = this.teardowns.ownerOf(row.worktreePath);
      // Its teardown runs already without a job to follow (a project delete).
      if (!running && this.tearingDown.has(id)) return 'pending' as const;
      if (running) {
        // That run archived the worktree's outputs before its teardown began; a copy now would race
        // the teardown, so this run's timeline says where they are instead.
        if (running.runId !== id) this.noteSharedArchive(id, running);
      } else if (row.worktreePath === project.path) {
        // A run in place: nothing to archive or tear down.
      } else {
        // Deliverables in git-ignored build directories exist only here: archive them first.
        const archive = await this.outputs.archiveBeforePrune(id);
        // Wrapped: the lock is held until the job has started, not until it ends.
        if (this.needsTeardown(project.id, row.worktreePath)) {
          return { job: this.teardowns.teardownThenPrune(row, project, after, archive) };
        }
      }
      if (running) return { job: this.teardowns.teardownThenPrune(row, project, after) };
      removed = await this.pruneRunWorktree(project.path, row.worktreePath);
      recordPruned(removed);
      return 'done' as const;
    });
    if (started === 'pending')
      return { runId: id, worktreePath: row.worktreePath, removed: false, pending: true, since };
    if (started === 'done') return { runId: id, worktreePath: row.worktreePath, removed };
    // Teardown commands and compose downs may take minutes: the request waits a bounded time, the rest is background.
    const done = await settlesWithin(started.job, this.teardownBudgets.request);
    if (!done) return { runId: id, worktreePath: row.worktreePath, removed: false, pending: true, since };
    // A second request for the same run got the first one's job back: its outcome is the directory's.
    return { runId: id, worktreePath: row.worktreePath, removed: removed || !existsSync(row.worktreePath) };
  }

  /** Notes on `id` that the worktree it shares is being removed for another run, and how that run's archive went. */
  private noteSharedArchive(id: string, owner: TeardownOwner): void {
    const other = owner.runId.slice(0, 8);
    const archived = owner.archive === 'archived';
    this.note(id, 'build_outputs_archive_shared', {
      runId: owner.runId,
      archived,
      message: archived
        ? `This worktree's build outputs were archived for run ${other}, which is removing it.`
        : `Run ${other} is removing this worktree; its build outputs could not all be archived first (that run's timeline says why).`,
    });
  }

  /**
   * Runs the approved worktree.yml's `teardown` commands in a worktree that is about to be pruned
   * (after its outputs were archived). Best effort, 2 min each: a failure is a run event and the
   * prune goes ahead.
   */
  private async teardownWorktree(row: RunRow, project: { id: string; path: string }): Promise<void> {
    if (!row.worktreePath || row.worktreePath === project.path || !existsSync(row.worktreePath)) return;
    await this.runTeardownCommands(
      project.id,
      row.worktreePath,
      await this.dockerEnvFor(row),
      (command, outcome) => {
        this.note(row.id, 'worktree_teardown_failed', {
          command,
          exitCode: outcome.exitCode,
          tail: outcome.tail,
        });
        this.log?.warn(
          {
            runId: row.id,
            projectId: project.id,
            command,
            exitCode: outcome.exitCode,
            tail: outcome.tail.slice(-500),
          },
          'worktree.yml teardown command failed; the worktree is pruned anyway',
        );
      },
    );
  }

  /** The approved worktree.yml's `teardown` commands in `worktreePath`, 2 min each; a failure goes to `failed`. */
  private async runTeardownCommands(
    projectId: string,
    worktreePath: string,
    env: Record<string, string>,
    failed: (command: string, outcome: { exitCode: number | null; tail: string }) => void,
  ): Promise<void> {
    const teardown = loadApprovedWorktreeConfig(this.db, projectId)?.config.teardown ?? [];
    for (const command of teardown) {
      const outcome = await runWorktreeCommand(command, worktreePath, TEARDOWN_TIMEOUT_MS, undefined, env);
      if (!outcome.ok) failed(command, outcome);
    }
  }

  /**
   * The Docker variables for a worktree core made for a job of its own (a pull's heal), with that
   * job's compose project: apart from every run's and the main workspace's, so the job's setup never
   * takes over what they run.
   */
  async dockerEnvForJob(composeProject: string): Promise<Record<string, string>> {
    await this.docker.ready();
    return this.docker.runEnv(composeProject);
  }

  /**
   * Before core removes such a worktree: the approved worktree.yml's teardown commands in it, then
   * `down` of the job's compose project, as a run's prune does. Best effort: a failure is logged.
   */
  async teardownJobWorktree(projectId: string, worktreePath: string, composeProject: string): Promise<void> {
    if (existsSync(worktreePath)) {
      await this.runTeardownCommands(
        projectId,
        worktreePath,
        await this.dockerEnvForJob(composeProject),
        (command, outcome) =>
          this.log?.warn(
            { projectId, command, exitCode: outcome.exitCode, tail: outcome.tail.slice(-500) },
            "worktree.yml teardown command failed in core's own worktree; it is removed anyway",
          ),
      );
    }
    await this.downComposeProjects([composeProject], null);
  }

  /**
   * Core's own job compose projects in the engine (isCoreJobComposeProject) that `inUse` does not
   * claim, taken down with their volumes: what a crash or a stop during a pull's heal or a
   * release's checks left behind. `inUse` is asked after the listing, so a job that started since
   * is never taken down. Returns the names taken down; a failure is logged.
   */
  async downLeftoverJobProjects(inUse: (name: string) => boolean): Promise<string[]> {
    if (!this.docker.host) return [];
    await this.docker.ready();
    const env = this.docker.cliEnv();
    if (!env.DOCKER_HOST) return [];
    const listed = await composeProjects(env);
    if (!listed.ok) {
      this.log?.warn({ error: listed.error }, "docker compose ls failed; core's leftover job projects stay");
      return [];
    }
    const stale = listed.names.filter((name) => isCoreJobComposeProject(name) && !inUse(name));
    const failed = await this.downComposeProjects(stale, null);
    return stale.filter((name) => !failed.has(name));
  }

  /**
   * The Docker client variables and the run's compose project while the engine answers; nothing
   * otherwise. Right after boot it waits (bounded) for the first probe.
   */
  async dockerEnvFor(run: { id: string; worktreePath: string }): Promise<Record<string, string>> {
    await this.docker.ready();
    return this.docker.runEnv(composeProjectName(run.id, run.worktreePath));
  }

  /** The same for Build & Verify on a project's main workspace (project `emberline-main-<id8>`). */
  async dockerEnvForMain(projectId: string): Promise<Record<string, string>> {
    await this.docker.ready();
    return this.docker.runEnv(mainComposeProjectName(projectId));
  }

  /** Whether the approved worktree.yml has teardown commands for this project. */
  private hasTeardown(projectId: string): boolean {
    return (loadApprovedWorktreeConfig(this.db, projectId)?.config.teardown.length ?? 0) > 0;
  }

  /** A prune of this worktree has work before the removal: teardown commands, or the Docker cleanup. */
  private needsTeardown(projectId: string, worktreePath: string): boolean {
    return (this.hasTeardown(projectId) && existsSync(worktreePath)) || Boolean(this.docker.host);
  }

  /**
   * `down -v --rmi local --remove-orphans` for each compose project in `names`, a few at a time, each
   * capped at 2 min. Best effort: a failure is logged, and a `worktree_teardown_failed` note on `noteRunId`.
   * Returns the names whose `down` failed.
   */
  private async downComposeProjects(names: Iterable<string>, noteRunId: string | null): Promise<Set<string>> {
    const failed = new Set<string>();
    const env = this.docker.cliEnv();
    if (!env.DOCKER_HOST) return failed;
    const queue = [...new Set(names)];
    const worker = async () => {
      for (let name = queue.shift(); name !== undefined; name = queue.shift()) {
        const down = await composeDown(name, env, CLEANUP_DOWN);
        if (down.ok) continue;
        failed.add(name);
        const command = `docker ${composeDownArgs(name, CLEANUP_DOWN).join(' ')}`;
        if (noteRunId)
          this.note(noteRunId, 'worktree_teardown_failed', {
            command,
            exitCode: down.exitCode,
            tail: down.output,
          });
        this.log?.warn(
          { runId: noteRunId, project: name, output: down.output.slice(-500) },
          'docker compose down failed; the worktree is pruned anyway',
        );
      }
    };
    await Promise.all(Array.from({ length: Math.min(COMPOSE_DOWN_CONCURRENCY, queue.length) }, worker));
    return failed;
  }

  /**
   * Before a run worktree is pruned (after its teardown commands): the worktree's compose project
   * (the agent's) and the preview project of every run that works in it, with their volumes. A
   * preview still starting is cancelled first, so it cannot bring containers back.
   */
  private async downWorktreeComposeProjects(row: RunRow): Promise<void> {
    if (!this.docker.host) return;
    await this.docker.ready();
    if (!this.docker.status.available) return;
    const sharing = this.db.select().from(runs).where(eq(runs.worktreePath, row.worktreePath)).all();
    if (!sharing.some((r) => r.id === row.id)) sharing.push(row);
    for (const r of sharing) {
      if (this.composeJobs.has(r.id))
        await this.previewRunLock.run(r.id, () => this.stopRunningPreview(r)).catch(() => undefined);
    }
    const failed = await this.downComposeProjects(
      [composeProjectName(row.id, row.worktreePath), ...sharing.map((r) => this.previewProjectOf(r.id))],
      row.id,
    );
    this.recordPreviewsTakenDown(
      sharing.map((r) => r.id),
      failed,
    );
  }

  /**
   * After a cleanup took runs' preview projects down: a `preview_stopped` for each run whose last
   * compose preview was still started, so its status says stopped and its port is free again. A
   * preview whose project is in `failed` (its `down` failed) gets a `preview_failed` instead: it may
   * still be running.
   */
  private recordPreviewsTakenDown(runIds: readonly string[], failed: ReadonlySet<string>): void {
    for (const id of new Set(runIds)) {
      const last = this.previewEvents(id).find(
        (e) => e.type === 'preview_started' || e.type === 'preview_stopped',
      );
      if (last?.type !== 'preview_started' || (last.payload as PreviewPayload | null)?.kind !== 'compose')
        continue;
      try {
        if (failed.has(this.previewProjectOf(id))) {
          this.record(id, {
            source: 'system',
            type: 'preview_failed',
            payload: { error: PREVIEW_DOWN_FAILED, logs: null, downOk: false },
          });
          continue;
        }
        this.record(id, {
          source: 'system',
          type: 'preview_stopped',
          payload: { reason: 'worktree removed' },
        });
      } catch {
        // The run was removed meanwhile.
      }
    }
  }

  /**
   * Removes a run worktree. The engine is rootless: files its containers wrote as a user other than
   * root belong to a sub-uid the runner user cannot delete; when the removal fails on such files they
   * are handed back through the engine and the removal runs once more.
   */
  private async pruneRunWorktree(projectPath: string, worktreePath: string): Promise<boolean> {
    return pruneWithReclaim(projectPath, worktreePath, (dir) => this.reclaimEngineFiles(dir));
  }

  /** Hands the files under `dir` back to the runner user through the engine; false when Docker is off or that failed. */
  private async reclaimEngineFiles(dir: string): Promise<boolean> {
    if (!this.docker.host || !existsSync(dir)) return false;
    await this.docker.ready();
    const env = this.docker.cliEnv();
    if (!env.DOCKER_HOST) return false;
    const result = await reclaimFiles(dir, env);
    if (!result.ok)
      this.log?.warn(
        { dir, output: result.output.slice(-500) },
        'could not hand the files back through the Docker engine',
      );
    return result.ok;
  }

  /**
   * `rm -rf dir` for a project delete; when files the engine's containers left block it, they are
   * handed back through the engine first. Never throws.
   */
  async removeTree(dir: string): Promise<void> {
    try {
      await rm(dir, { recursive: true, force: true });
    } catch {
      // Only Emberline's own directories in the workspaces volume are ever handed back.
      const root = path.resolve(this.config.workspacesDir);
      if (!path.resolve(dir).startsWith(root + path.sep)) return;
      if (await this.reclaimEngineFiles(dir))
        await rm(dir, { recursive: true, force: true }).catch(() => undefined);
    }
  }

  /**
   * The GC sweep of the engine (every 30 min): takes down, with their volumes, Emberline's compose
   * projects whose run no longer exists or has ended without a worktree, and the main-workspace
   * projects of deleted projects; at most {@link DOCKER_GC_MAX_DOWNS} per sweep. Once a day it
   * prunes dangling images and build cache older than 72 h (`forcePrune`: now, for "Clean up now"). A project
   * whose name Emberline did not make is never touched.
   */
  async sweepDockerProjects(
    now = Date.now(),
    { forcePrune = false }: { forcePrune?: boolean } = {},
  ): Promise<DockerCleanupResponse> {
    const result: DockerCleanupResponse = { removed: [], listed: false, pruned: false };
    if (!this.docker.host || this.dockerSweeping) return result;
    this.dockerSweeping = true;
    try {
      await this.docker.ready();
      const env = this.docker.cliEnv();
      if (!env.DOCKER_HOST) {
        result.error = 'the Docker engine is not reachable';
        return result;
      }
      const listed = await composeProjects(env);
      if (listed.ok) {
        result.listed = true;
        // Read after the listing: a project listed there belongs to a run that existed before it.
        const inUse = composeProjectsInUse(this.dockerOwnershipFacts());
        const stale = listed.names
          .filter((name) => isEmberlineComposeProject(name) && !inUse.has(name))
          .slice(0, DOCKER_GC_MAX_DOWNS);
        for (const name of stale) {
          const down = await composeDown(name, env, CLEANUP_DOWN);
          if (down.ok) result.removed.push(name);
          else
            this.log?.warn({ project: name, output: down.output.slice(-500) }, 'compose sweep: down failed');
        }
        this.lastDockerSweep = { at: now, removed: [...result.removed] };
      } else {
        result.error = listed.error;
        this.log?.warn(
          { error: listed.error },
          'docker compose ls failed; the compose sweep tries again later',
        );
      }
      // The prune does not need the listing.
      if (forcePrune || now - this.lastImagePruneAt >= DOCKER_IMAGE_PRUNE_INTERVAL_MS) {
        this.lastImagePruneAt = now;
        const prune = await pruneImages(env);
        result.pruned = prune.ok;
        if (prune.ok) this.lastImagePruneOkAt = now;
        if (!prune.ok)
          this.log?.warn({ output: prune.output.slice(-500) }, 'compose sweep: image prune failed');
      }
    } finally {
      this.dockerSweeping = false;
    }
    return result;
  }

  /**
   * What compose project ownership is decided from (docker/inventory.ts): every run with its ticket
   * and whether its worktree still exists, and every project. The sweep's in-use rule reads it too.
   */
  private dockerOwnershipFacts(): OwnershipFacts {
    const rows = this.db
      .select({
        id: runs.id,
        projectId: runs.projectId,
        ticketId: runs.ticketId,
        ticketKey: tickets.key,
        ticketTitle: tickets.title,
        title: runs.title,
        state: runs.state,
        worktreePath: runs.worktreePath,
        createdAt: runs.createdAt,
        endedAt: runs.endedAt,
        cancelledAt: runs.cancelledAt,
      })
      .from(runs)
      .leftJoin(tickets, eq(tickets.id, runs.ticketId))
      .all();
    return {
      projects: this.db.select({ id: projects.id, name: projects.name }).from(projects).all(),
      runs: rows.map((r) => ({
        ...r,
        state: r.state as OwnershipRun['state'],
        createdAt: r.createdAt.getTime(),
        endedAt: r.endedAt?.getTime() ?? null,
        cancelledAt: r.cancelledAt?.getTime() ?? null,
        worktreeExists: Boolean(r.worktreePath && existsSync(r.worktreePath)),
      })),
    };
  }

  /**
   * The Docker page: Emberline's compose projects in the engine with their owners and containers,
   * the engine's disk use and the cleanup state. Never throws on a docker failure: each listing
   * carries its own error.
   */
  async dockerOverview(requestHost?: string): Promise<DockerOverview> {
    const cleanup = {
      lastSweepAt: this.lastDockerSweep ? new Date(this.lastDockerSweep.at).toISOString() : null,
      lastSweepRemoved: this.lastDockerSweep?.removed ?? [],
      lastPruneAt: this.lastImagePruneAt ? new Date(this.lastImagePruneAt).toISOString() : null,
      lastPruneOkAt: this.lastImagePruneOkAt ? new Date(this.lastImagePruneOkAt).toISOString() : null,
      sweeping: this.dockerSweeping,
    };
    const empty = { disk: { rows: [] }, cleanup, projects: [] };
    if (!this.docker.host) return { engine: this.docker.status, ...empty };
    await this.docker.ready();
    // Still waiting for the first answer: say so, never "not reachable".
    if (!this.docker.status.checked)
      return { engine: this.docker.status, ...empty, error: DOCKER_ENGINE_NOT_ANSWERED_TEXT };
    // An engine that came back is listed at this page load, without waiting for the 60 s probe.
    if (!this.docker.status.available) await this.docker.refresh(5_000);
    const unreachable = (): DockerOverview => {
      const why = this.docker.status.error;
      return {
        engine: this.docker.status,
        ...empty,
        error: `the Docker engine is not reachable${why ? `: ${why}` : ''}`,
      };
    };
    const env = this.docker.cliEnv();
    if (!env.DOCKER_HOST) return unreachable();
    const inventory = await gatherDockerInventory(env);
    // Every listing failed: the engine may have gone away since the last probe.
    if (!inventory.ls.ok && !inventory.ps.ok && !inventory.df.ok) {
      await this.docker.refresh(0);
      if (!this.docker.status.available) return unreachable();
    }
    // Read after the listing, like the sweep: a listed project belongs to a run that existed before it.
    // Only the compose preview range is published on the host (by the engine's container); any
    // other port a project publishes stays inside the engine.
    const listed = buildDockerProjects({
      ls: inventory.ls,
      ps: inventory.ps,
      facts: this.dockerOwnershipFacts(),
      portUrl: (listens) => {
        const port = openPort(this.db, this.config.previewPorts, listens);
        return port === null ? null : previewUrl(port, requestHost);
      },
    });
    return {
      engine: this.docker.status,
      ...(inventory.unlimited.length > 0 ? { unlimited: inventory.unlimited } : {}),
      disk: inventory.df.ok ? { rows: inventory.df.value } : { rows: [], error: inventory.df.error },
      cleanup,
      ...listed,
    };
  }

  /** `down --remove-orphans` (volumes kept) of one of Emberline's compose projects, by a person. */
  stopDockerProject(name: string): Promise<DockerProjectActionResponse> {
    return this.downDockerProject(name, 'stop');
  }

  /** `down -v --rmi local --remove-orphans` (CLEANUP_DOWN) of one of Emberline's compose projects, by a person. */
  removeDockerProject(name: string): Promise<DockerProjectActionResponse> {
    return this.downDockerProject(name, 'remove');
  }

  /**
   * A run's preview project goes through the run's preview stop (`preview_stopped`, the port, the
   * preview lock) and is then taken down under the same lock; any other project is taken down
   * directly. A live agent's project may be stopped too (a runaway container): the answer warns.
   * The owning run gets a `docker_project_stopped`/`_removed` note; its state never changes.
   */
  private async downDockerProject(
    name: string,
    action: 'stop' | 'remove',
  ): Promise<DockerProjectActionResponse> {
    const env = await this.dockerPageEnv(name);
    const owner = resolveDockerOwner(name, this.dockerOwnershipFacts());
    if (action === 'stop' && owner.kind === 'orphan') {
      // A stopped leftover has no containers left, so `compose ls` (and the sweep) no longer sees it,
      // while its volumes stay behind for good.
      throw new HttpError(409, 'docker_leftover', `${name} is a leftover: remove it instead`, {
        hint: 'use Remove: a stopped leftover keeps its volumes and the cleanup can no longer find it',
      });
    }
    const opts = action === 'remove' ? CLEANUP_DOWN : {};
    const down =
      owner.kind === 'main' && owner.preview
        ? await this.mainPreviews.takeDown(owner.projectId, name, env, action)
        : owner.kind === 'preview'
          ? await this.previewRunLock.run(owner.runId, async () => {
              // Only a compose preview that is still started goes through the run's preview stop (which
              // takes the project down itself); no preview, a stopped one or a command preview (a
              // terminal; no `kind` is one too, as in previewStatus) is left alone.
              const last = this.previewEvents(owner.runId).find(
                (e) => e.type === 'preview_started' || e.type === 'preview_stopped',
              );
              if (
                last?.type === 'preview_started' &&
                (last.payload as PreviewPayload | null)?.kind === 'compose'
              ) {
                let taken: Awaited<ReturnType<typeof composeDown>> | undefined;
                await this.stopPreviewHeld(this.row(owner.runId), undefined, {
                  volumes: action === 'remove',
                  onDown: (project, down) => {
                    if (project === name) taken = down;
                  },
                });
                if (taken) return taken;
              }
              return composeDown(name, env, opts);
            })
          : await composeDown(name, env, opts);
    if (!down.ok) {
      throw new HttpError(502, 'docker_failed', `docker compose down failed for ${name}`, {
        output: down.output,
      });
    }
    if (owner.kind === 'agent' || owner.kind === 'preview') {
      try {
        this.record(owner.runId, {
          source: 'user',
          type: action === 'stop' ? 'docker_project_stopped' : 'docker_project_removed',
          payload: { project: name, by: 'person' },
        });
      } catch (error) {
        // A run removed meanwhile is fine; anything else is worth a line in the log.
        if (!(error instanceof HttpError && error.statusCode === 404)) {
          this.log?.warn(
            { runId: owner.runId, project: name, error: (error as Error).message },
            'could not record a Docker page action on its run',
          );
        }
      }
    }
    const warning =
      owner.kind === 'agent' && owner.live
        ? `The agent of ${owner.ticketKey ?? owner.runTitle ?? owner.runId.slice(0, 8)} is running and may be using it.`
        : null;
    return { project: name, action, owner, warning };
  }

  /** The end of `docker compose logs` of a project (one service, or all), sanitised: untrusted output. */
  async dockerProjectLogs(name: string, service?: string): Promise<DockerProjectLogsResponse> {
    if (service !== undefined && !COMPOSE_SERVICE_NAME.test(service))
      throw badRequest('not a compose service name');
    const env = await this.dockerPageEnv(name);
    const logs = await dockerQuery(composeLogsArgs(name, service), env);
    if (!logs.ok)
      throw new HttpError(502, 'docker_failed', `docker compose logs failed (${logs.how})`, {
        output: logs.output,
      });
    return { project: name, service: service ?? null, logs: logs.output };
  }

  /** "Clean up now": the sweep at once, with the image and build cache prune; 409 while one runs. */
  async dockerCleanupNow(): Promise<DockerCleanupResponse> {
    await this.dockerPageEnv(null);
    if (this.dockerSweeping)
      throw conflict('a cleanup is running; try again when it finished', 'docker_sweeping');
    return this.sweepDockerProjects(Date.now(), { forcePrune: true });
  }

  /**
   * The engine's client variables for a Docker page action: 400 for a name Emberline did not make,
   * 409 while the engine is off or does not answer.
   */
  private async dockerPageEnv(name: string | null): Promise<Record<string, string>> {
    if (name !== null && !isEmberlineComposeProject(name))
      throw badRequest('not a compose project Emberline made');
    if (!this.docker.host) {
      // Switched off (EMBERLINE_DOCKER_ENGINE=0) or not configured (an old compose file): the hint says which.
      throw new HttpError(409, 'docker_off', 'the Docker engine is off', {
        hint: dockerEngineOffText(this.docker.status),
      });
    }
    await this.docker.ready();
    const env = this.docker.cliEnv();
    // Enabled but not answering: no turn-on hint; the message carries the turn-off hint for hosts that cannot run it.
    if (!env.DOCKER_HOST) {
      if (!this.docker.status.checked)
        throw new HttpError(409, 'docker_off', DOCKER_ENGINE_NOT_ANSWERED_TEXT);
      const why = this.docker.status.error;
      throw new HttpError(
        409,
        'docker_off',
        withHint(
          `the Docker engine is not reachable${why ? `: ${why}` : ''}`,
          DOCKER_ENGINE_UNREACHABLE_HINT,
        ),
      );
    }
    return env;
  }

  /**
   * Before a project and its `.worktrees/<slug>` go: best-effort teardown in each run worktree that
   * still exists (each once, also when runs share it), next to the background teardowns already
   * running for it. Waits at most `budgetMs`; `settled` resolves once all of them ended (each
   * command is capped), so the caller removes the worktrees only then.
   */
  async teardownProjectWorktrees(
    projectId: string,
    budgetMs = this.teardownBudgets.projectDelete,
  ): Promise<{
    finished: boolean;
    settled: Promise<void>;
    /** The compose projects were taken down (when finished); `failedDowns` are the ones that failed. */
    composeDownDone: boolean;
    failedDowns: ReadonlySet<string>;
  }> {
    const project = this.db.select().from(projects).where(eq(projects.id, projectId)).get();
    if (!project) {
      return { finished: true, settled: Promise.resolve(), composeDownDone: false, failedDowns: new Set() };
    }
    let composeDownDone = false;
    let failedDowns: ReadonlySet<string> = new Set();
    const rows = this.db
      .select()
      .from(runs)
      .where(eq(runs.projectId, projectId))
      .orderBy(desc(runs.createdAt))
      .all();
    const inFlight = [...new Set(rows.flatMap((row) => this.teardowns.jobFor(row.worktreePath) ?? []))];
    const own = (async () => {
      if (this.hasTeardown(projectId)) {
        const seen = new Set<string>();
        for (const row of rows) {
          // A background job is tearing that one down already.
          if (seen.has(row.worktreePath) || this.tearingDown.has(row.id)) continue;
          seen.add(row.worktreePath);
          await this.teardowns
            .marked(row.id, () => this.teardownWorktree(row, project))
            .catch(() => undefined);
        }
      }
      // Main's preview by a command needs no engine to go.
      await this.mainPreviews.stopCommand(projectId).catch(() => undefined);
      // Then every compose project the project's runs and its main workspace had.
      if (!this.docker.host) {
        composeDownDone = true;
        return;
      }
      await this.docker.ready();
      if (!this.docker.status.available) {
        composeDownDone = true;
        return;
      }
      for (const row of rows) {
        if (this.composeJobs.has(row.id))
          await this.previewRunLock.run(row.id, () => this.stopRunningPreview(row)).catch(() => undefined);
      }
      // Main's container preview: a start still going is cancelled, then it goes with its volumes (CLEANUP_DOWN).
      await this.mainPreviews.removeForProject(projectId).catch(() => undefined);
      const failed = await this.downComposeProjects(
        [
          ...rows.flatMap((row) => [
            composeProjectName(row.id, row.worktreePath),
            this.previewProjectOf(row.id),
          ]),
          mainComposeProjectName(projectId),
        ],
        null,
      );
      this.recordPreviewsTakenDown(
        rows.map((row) => row.id),
        failed,
      );
      failedDowns = failed;
      composeDownDone = true;
    })().catch(() => undefined);
    const settled = Promise.allSettled([own, ...inFlight]).then(() => undefined);
    const finished = await settlesWithin(settled, budgetMs);
    return { finished, settled, composeDownDone: finished && composeDownDone, failedDowns };
  }

  /** The approved worktree.yml's preview service, else what the workspace's package.json offers. */
  private detectPreviewCommand(projectId: string, worktreePath: string): string | null {
    const service = approvedPreviewService(this.db, projectId);
    if (service && isComposeService(service)) return composePreviewLabel(service);
    return service?.command ?? detectPreviewCommand(worktreePath);
  }

  /**
   * A stable port per run in the kind's published range (`EMBERLINE_PREVIEW_PORTS_RUNNER` for
   * command previews, `_DOCKER` for compose previews), moved to the next free one when another
   * run's preview already holds it (B16), skipping `exclude`. Callers hold `previewPortLock` until
   * they recorded it.
   */
  private async allocatePreviewPort(
    runId: string,
    kind: PreviewKind,
    exclude: ReadonlySet<number> = new Set(),
  ): Promise<number> {
    const taken = this.activeComposePreviewPorts(runId);
    // Main previews hold ports too.
    for (const port of this.mainPreviews.reservedPorts()) taken.add(port);
    for (const port of [...exclude, ...unguardedPorts(this.db, this.ptyd)]) taken.add(port);
    // With a password both kinds share one range.
    if (kind === 'command' || previewsHavePassword(this.db)) {
      const { sessions } = await this.ptyd.get().list();
      for (const s of sessions) {
        if (s.status === 'running' && s.meta.previewPort && s.meta.runId !== runId)
          taken.add(Number(s.meta.previewPort));
      }
    }
    return this.freePreviewPort(runId, kind, taken);
  }

  /** The same for a project's main preview, around every run's preview and the other main previews. */
  private async allocateMainPreviewPort(
    projectId: string,
    kind: PreviewKind,
    exclude: ReadonlySet<number>,
    prefer?: number | null,
  ): Promise<number> {
    const taken = await this.portsTakenAroundMain(projectId, kind);
    for (const port of exclude) taken.add(port);
    return this.freePreviewPort(`main:${projectId}`, kind, taken, prefer);
  }

  /** The ports of every run's preview and of the main previews, but that of `projectId`. */
  private async portsTakenAroundMain(projectId: string | null, kind: PreviewKind): Promise<Set<number>> {
    const taken = this.activeComposePreviewPorts(null);
    for (const port of this.mainPreviews.reservedPorts(projectId ?? undefined)) taken.add(port);
    for (const port of unguardedPorts(this.db, this.ptyd)) taken.add(port);
    if (kind === 'command' || previewsHavePassword(this.db)) {
      const { sessions } = await this.ptyd.get().list();
      for (const s of sessions)
        if (s.status === 'running' && s.meta.previewPort) taken.add(Number(s.meta.previewPort));
    }
    return taken;
  }

  /** `prefer`, else the first port of the kind's range from `key`'s stable start that is not `taken`; 409 when none is. */
  private freePreviewPort(
    key: string,
    kind: PreviewKind,
    taken: ReadonlySet<number>,
    prefer?: number | null,
  ): number {
    let hash = 0;
    for (let i = 0; i < key.length; i++) {
      hash = (hash * 31 + key.charCodeAt(i)) >>> 0;
    }
    const { first, last } = previewRange(this.db, this.config.previewPorts, kind);
    if (prefer && prefer >= first && prefer <= last && !taken.has(prefer)) return prefer;
    const size = last - first + 1;
    for (let i = 0; i < size; i++) {
      const port = first + ((hash + i) % size);
      if (!taken.has(port)) return port;
    }
    throw conflict(`no free preview port in ${first}-${last}; stop another preview`);
  }

  /**
   * Host ports of other runs' compose previews that were started and neither stopped nor failed
   * since (a failed preview's project is taken down before `preview_failed` is recorded; one whose
   * down failed, `downOk: false`, keeps its port: its containers may still run), of runs
   * whose worktree still exists (one that is gone cannot run a preview any more).
   */
  private activeComposePreviewPorts(exceptRunId: string | null): Set<number> {
    const newest = (type: string) =>
      sql<number>`coalesce((select max(e.id) from run_events e where e.type = ${type} and e.run_id = runs.id), 0)`;
    const open = this.db
      .select({
        id: runs.id,
        worktree: runs.worktreePath,
        started: newest('preview_started'),
        stopped: newest('preview_stopped'),
        failed: newest('preview_failed'),
      })
      .from(runs)
      .where(
        inArray(
          runs.id,
          this.db
            .selectDistinct({ id: runEvents.runId })
            .from(runEvents)
            .where(eq(runEvents.type, 'preview_started')),
        ),
      )
      .all()
      .filter((run) => run.id !== exceptRunId && run.started > run.stopped);
    if (open.length === 0) return new Set();
    const payloads = new Map(
      this.db
        .select({ id: runEvents.id, payload: runEvents.payload })
        .from(runEvents)
        .where(
          inArray(
            runEvents.id,
            open.flatMap((run) => [run.started, run.failed]),
          ),
        )
        .all()
        .map((e) => [e.id, e.payload]),
    );
    const ports = new Set<number>();
    for (const { worktree, started, failed } of open) {
      // Its down failed: the containers of the preview before it may still run.
      const gone =
        failed > started && (payloads.get(failed) as { downOk?: boolean } | null)?.downOk !== false;
      if (gone || !worktree || !existsSync(worktree)) continue;
      const p = (payloads.get(started) ?? {}) as PreviewPayload;
      if (p.kind === 'compose' && typeof p.port === 'number') ports.add(p.port);
    }
    return ports;
  }

  /** The newest `preview_started` or `preview_stopped` of a run, newest event first. */
  private previewEvents(id: string) {
    return this.db
      .select()
      .from(runEvents)
      .where(
        and(
          eq(runEvents.runId, id),
          inArray(runEvents.type, ['preview_started', 'preview_stopped', 'preview_ready', 'preview_failed']),
        ),
      )
      .orderBy(desc(runEvents.id))
      .all();
  }

  /**
   * `requestHost`: the Host the browser used for this API call (already allow-listed); the preview
   * URL uses it unless EMBERLINE_PREVIEW_HOST is set.
   */
  async previewStatus(id: string, requestHost?: string): Promise<RunPreviewStatus> {
    const own = await this.ownPreviewStatus(id, requestHost);
    const uses = await this.linkedPreviews.uses(this.row(id).projectId, `run:${id}`, requestHost);
    return uses.length > 0 ? { ...own, uses } : own;
  }

  /** {@link previewStatus} without the projects it uses. */
  private async ownPreviewStatus(id: string, requestHost?: string): Promise<RunPreviewStatus> {
    const row = this.row(id);
    const service = approvedPreviewService(this.db, row.projectId);
    const detectedCommand = this.detectPreviewCommand(row.projectId, row.worktreePath);
    const events = this.previewEvents(id);
    const lastIndex = events.findIndex((e) => e.type === 'preview_started' || e.type === 'preview_stopped');
    const lastPreview = lastIndex >= 0 ? events[lastIndex] : undefined;
    const idle: RunPreviewStatus = {
      runId: id,
      status: 'stopped',
      kind: service && isComposeService(service) ? 'compose' : 'command',
      terminalId: null,
      command: null,
      port: null,
      url: null,
      detectedCommand,
      error: null,
      logs: null,
    };
    const linking = this.linkJobs.get(id);
    if (linking) return { ...idle, status: 'starting', kind: linking.kind, command: linking.command };
    if (
      !lastPreview ||
      lastPreview.type === 'preview_stopped' ||
      typeof lastPreview.payload !== 'object' ||
      !lastPreview.payload
    ) {
      return idle;
    }

    const p = lastPreview.payload as PreviewPayload;
    const port = typeof p.port === 'number' ? p.port : null;
    const url = port ? previewUrl(port, requestHost) : typeof p.url === 'string' ? p.url : null;
    const command = typeof p.command === 'string' ? p.command : null;

    // Outcomes of this start only: events newer than it, newest first.
    const outcome = events
      .slice(0, lastIndex)
      .find((e) => e.type === 'preview_ready' || e.type === 'preview_failed');
    // A command preview fails only before it has a terminal: a project it uses did not start.
    if (p.kind === 'compose' || outcome?.type === 'preview_failed') {
      const base: RunPreviewStatus = { ...idle, kind: p.kind ?? 'command', command, port, url };
      if (outcome?.type === 'preview_failed') {
        const f = (outcome.payload ?? {}) as { error?: string; logs?: string | null; downOk?: boolean };
        return {
          ...base,
          status: 'failed',
          error: f.error ?? 'the preview failed',
          logs: f.logs ?? null,
          ...(f.downOk === false ? { downFailed: true } : {}),
        };
      }
      if (!outcome) {
        if (this.composeJobs.has(id)) return { ...base, status: 'starting' };
        return {
          ...base,
          status: 'failed',
          error: 'Emberline restarted before the preview was ready; start it again',
        };
      }
      if (!this.docker.status.available)
        return { ...base, status: 'exited', error: 'the Docker engine is not reachable' };
      const state = await composeServiceStatus({
        project: p.project ?? '',
        service: p.service ?? '',
        env: await this.dockerEnvFor(row),
      });
      if (state === 'running' || state === 'starting' || state === 'unknown') {
        return { ...base, status: 'running', ...(await this.lookAt(row, lastPreview.id, 'compose', port)) };
      }
      return { ...base, status: 'exited', error: `the "${p.service}" container is not running` };
    }

    const terminalId = typeof p.terminalId === 'string' ? p.terminalId : null;
    let status: RunPreviewStatus['status'] = 'exited';
    if (terminalId && this.ptyd.status === 'connected') {
      try {
        const { sessions } = await this.ptyd.get().list();
        const found = sessions.find((s) => s.id === terminalId);
        if (found?.status === 'running') status = 'running';
      } catch {
        // fallback to exited
      }
    }
    return {
      ...idle,
      kind: 'command',
      status,
      terminalId,
      command,
      port,
      url,
      ...(typeof p.note === 'string' ? { note: p.note } : {}),
      ...(status === 'running' ? await this.lookAt(row, lastPreview.id, 'command', port) : {}),
    };
  }

  /** `framing` and `pages` of a running run preview (looked at once per start), nothing without a port. */
  private async lookAt(row: RunRow, startEventId: number, kind: 'compose' | 'command', port: number | null) {
    if (!port) return {};
    return this.framing.look(
      `run:${row.id}`,
      String(startEventId),
      runnerPreviewUrl(kind, appPort(this.db, port), this.config.dockerHost),
      { dir: row.worktreePath, chosen: chosenPage(this.db, row.projectId) },
    );
  }

  /** Probes the running preview's headers again. */
  async recheckPreviewFraming(id: string, requestHost?: string): Promise<RunPreviewStatus> {
    this.framing.forget(`run:${id}`);
    return this.previewStatus(id, requestHost);
  }

  /** `source`: who started it, for the timeline (`hook`: the agent's `preview` tool). */
  async startPreview(
    id: string,
    rawBody: unknown,
    requestHost?: string,
    source: EventSource = 'user',
  ): Promise<RunPreviewStatus> {
    const row = this.row(id);
    if (!existsSync(row.worktreePath)) {
      throw conflict('worktree directory does not exist (was it pruned?)');
    }
    const parsed = StartPreviewBodySchema.safeParse(rawBody ?? {});
    if (!parsed.success) {
      throw badRequest(parsed.error.issues.map((i) => i.message).join('; '));
    }
    const body: StartPreviewBody = parsed.data;

    // One start or stop per run at a time: a second start waits, then cancels the first one's job.
    return this.previewRunLock.run(id, async () => {
      // Checked once the start has the lock: a teardown may have begun while it waited. Also while
      // the teardown of another run in the same worktree (a handoff) runs.
      if (this.teardowns.removing(id, row.worktreePath))
        throw conflict("this run's worktree is being removed; it cannot start a preview");
      const generation = (this.previewGenerations.get(id) ?? 0) + 1;
      this.previewGenerations.set(id, generation);
      const what = this.previewToStart(row, body);
      // Before anything stops or starts: without the engine the preview that runs stays.
      if (what.kind === 'compose') await this.assertPreviewEngine(what.service);
      if (!body.alone && this.linkedPreviews.needsOthers(row.projectId))
        return this.startAfterOthers(row, body, what, generation, requestHost, source);
      await this.linkedPreviews.drop(`run:${id}`);
      await this.stopRunningPreview(row);
      return this.startPreviewHeld(row, body, what, generation, requestHost, source, {});
    });
  }

  /** What the run's preview runs: the approved service, or the command that stands in for it. */
  private previewToStart(row: RunRow, body: StartPreviewBody): PreviewToStart {
    const service = approvedPreviewService(this.db, row.projectId);
    if (service && isComposeService(service)) {
      if (existsSync(path.join(row.worktreePath, service.compose.file)))
        return { kind: 'compose', service, label: composePreviewLabel(service) };
      // A wizard project before its Deploy ticket added the compose file: preview the dev command.
      const instead = loadApprovedWorktreeConfig(this.db, row.projectId)?.config.services.find(
        (s) => s.command !== undefined,
      );
      const command = instead?.command ?? detectPreviewCommand(row.worktreePath);
      if (!command) {
        throw conflict(
          `${service.compose.file} not found in this worktree, and there is no command to preview instead`,
        );
      }
      return {
        kind: 'command',
        command,
        note: `${service.compose.file} not found yet — previewing ${instead?.name ?? 'the detected dev command'}`,
      };
    }
    const detected = this.detectPreviewCommand(row.projectId, row.worktreePath);
    return { kind: 'command', command: body.command?.trim() || detected || 'npm run dev' };
  }

  /**
   * Brings up the projects this one uses in the background, then starts the run's preview with their
   * addresses. The status says `starting` meanwhile; one that does not come up fails the start.
   * Callers hold `previewRunLock` for the run.
   */
  private async startAfterOthers(
    row: RunRow,
    body: StartPreviewBody,
    what: PreviewToStart,
    generation: number,
    requestHost: string | undefined,
    source: EventSource,
  ): Promise<RunPreviewStatus> {
    const { id, projectId } = row;
    await this.stopRunningPreview(row);
    const command = what.kind === 'compose' ? what.label : what.command;
    const job: LinkJob = { cancelled: false, kind: what.kind, command, done: Promise.resolve() };
    this.linkJobs.set(id, job);
    const current = () => !job.cancelled && this.linkJobs.get(id) === job && this.hasRun(id);
    const fail = (error: string, logs: string | null) => {
      this.record(id, { source, type: 'preview_started', payload: { kind: what.kind, command } });
      this.record(id, { source: 'system', type: 'preview_failed', payload: { error, logs } });
    };
    const run = async () => {
      const others = await this.linkedPreviews.bring(
        projectId,
        `run:${id}`,
        what.kind,
        () => !current(),
        body.fresh,
      );
      await this.previewRunLock.run(id, async () => {
        if (!current()) return;
        if (!others.ok) return fail(others.error, others.logs);
        if (this.teardowns.removing(id, row.worktreePath) || !existsSync(row.worktreePath))
          return fail("this run's worktree is gone", null);
        await this.startPreviewHeld(row, body, what, generation, requestHost, source, others.urls);
      });
    };
    job.done = run()
      .catch((error: unknown) => {
        if (current()) fail((error as Error).message, null);
      })
      .finally(() => {
        if (this.linkJobs.get(id) === job) this.linkJobs.delete(id);
        void this.linkedPreviews.release();
      });
    return this.previewStatus(id, requestHost);
  }

  /** Starts it; what ran before is stopped. `urls`: the addresses of the projects it uses. */
  private async startPreviewHeld(
    row: RunRow,
    body: StartPreviewBody,
    what: PreviewToStart,
    generation: number,
    requestHost: string | undefined,
    source: EventSource,
    urls: Record<string, string>,
  ): Promise<RunPreviewStatus> {
    const { id } = row;
    assertPreviewsGuarded(this.db, this.ptyd);
    if (what.kind === 'compose')
      return this.startComposePreview(row, what.service, generation, requestHost, source, urls);
    const { command, note } = what;
    const { session, port } = await this.previewPortLock.run('ports', async () => {
      // A port of one's own would have no password.
      const own = previewsHavePassword(this.db) ? undefined : body.port;
      const port = own ?? (await this.allocatePreviewPort(id, 'command'));
      const session = await this.ptyd.get().spawn({
        file: 'sh',
        args: ['-c', command],
        cwd: row.worktreePath,
        env: {
          ...urls,
          PORT: String(appPort(this.db, port)),
          HOST: '0.0.0.0',
        },
        meta: {
          kind: 'shell',
          runId: row.id,
          projectId: row.projectId,
          previewPort: String(port),
          title: `Preview :${port} · ${row.branch ?? row.id.slice(0, 8)}`,
        },
      });
      this.record(id, {
        source,
        type: 'preview_started',
        payload: { kind: 'command', terminalId: session.id, command, port, ...(note ? { note } : {}) },
      });
      return { session, port };
    });

    return {
      runId: id,
      status: 'running',
      kind: 'command',
      terminalId: session.id,
      command,
      port,
      url: previewUrl(port, requestHost),
      detectedCommand: this.detectPreviewCommand(row.projectId, row.worktreePath),
      error: null,
      logs: null,
      ...(note ? { note } : {}),
    };
  }

  private async assertPreviewEngine(service: WorktreeComposeService): Promise<void> {
    await this.docker.ready();
    if (!this.docker.status.available || !this.config.dockerHost)
      throw conflict(composeEngineOffMessage(service.name, this.docker.status));
  }

  /**
   * A compose preview (worktree.yml v2): needs the engine. Allocates a port from the docker range,
   * records the start and runs `up` and the readiness checks in the background under the run's
   * preview project (`emberline-<run8>-preview`); the status says `starting` until they end. A
   * `command` or `port` in the body does not apply.
   */
  private async startComposePreview(
    row: RunRow,
    service: WorktreeComposeService,
    generation: number,
    requestHost?: string,
    source: EventSource = 'user',
    urls: Record<string, string> = {},
  ): Promise<RunPreviewStatus> {
    await this.assertPreviewEngine(service);
    const env = await this.dockerEnvFor(row);
    const project = previewComposeProjectName(row.id);
    const command = composePreviewLabel(service);
    const recordStart = (port: number) =>
      this.record(row.id, {
        source,
        type: 'preview_started',
        payload: {
          kind: 'compose',
          command,
          port,
          project,
          file: service.compose.file,
          service: service.compose.service,
          containerPort: service.compose.port,
        } satisfies PreviewPayload,
      });
    let hostPort = await this.previewPortLock.run('ports', async () => {
      const port = await this.allocatePreviewPort(row.id, 'compose');
      recordStart(port);
      return port;
    });

    const job: ComposeJob = {
      execId: `preview-${row.id}-${randomUUID()}`,
      cancelled: false,
      abandoned: false,
      generation,
      project,
      done: Promise.resolve(),
    };
    const target = {
      worktreePath: row.worktreePath,
      project,
      file: service.compose.file,
      service: service.compose.service,
      containerPort: service.compose.port,
      hostPort: appPort(this.db, hostPort),
      engineHost: engineHostName(this.config.dockerHost ?? ''),
      env,
      urls,
      values: composeValuesEnv(this.db, row.projectId),
      limits: this.config.previewLimits,
      memory: service.compose.memory,
    };
    const current = () => !job.cancelled && this.composeJobs.get(row.id) === job && this.hasRun(row.id);
    const taken = new Set<number>();
    const reallocate = () =>
      this.previewPortLock.run('ports', async () => {
        if (!current()) throw new Error('the preview was stopped');
        taken.add(hostPort);
        hostPort = await this.allocatePreviewPort(row.id, 'compose', taken);
        recordStart(hostPort);
        return appPort(this.db, hostPort);
      });
    job.done = runComposePreview(target, this.composePreviewTiming, {
      execId: job.execId,
      cancelled: () => job.cancelled,
      reallocate,
    })
      .then(async (outcome) => {
        if (!current()) return;
        if (outcome.ok) {
          this.record(row.id, {
            source: 'system',
            type: 'preview_ready',
            payload: { port: hostPort },
          });
          return;
        }
        if (outcome.cancelled) return;
        // Take down what it left (a container that exited, a half-started project) and free its port.
        const down = await composeDown(project, env);
        if (!current()) return;
        this.record(row.id, {
          source: 'system',
          type: 'preview_failed',
          payload: { error: outcome.error, logs: outcome.logs, downOk: down.ok },
        });
        this.log?.warn({ runId: row.id, project, error: outcome.error }, 'compose preview failed');
      })
      .catch(() => undefined)
      .finally(() => {
        // A cancelled job's entry is the stop's to remove (stopRunningPreview), once its down ran.
        if (this.composeJobs.get(row.id) === job && !job.cancelled) this.composeJobs.delete(row.id);
      });
    this.composeJobs.set(row.id, job);
    // A start a stop gave up waiting for may still have created containers: take them down when it
    // settles, unless the run started another preview meanwhile. Under the run's lock, so a newer
    // start cannot begin between that check and the down (a removed run never starts one).
    void job.done
      .then(async () => {
        if (!job.abandoned) return;
        await this.previewRunLock.run(row.id, async () => {
          const generation = this.previewGenerations.get(row.id);
          // No generation: remove() is forgetting the run (only it deletes the entry); take it down with its volumes.
          const gone = !this.hasRun(row.id) || generation === undefined;
          if (!gone && generation !== job.generation) return;
          // A deleted run's preview project is never used again: its volumes and images go too.
          await composeDown(project, env, gone ? CLEANUP_DOWN : {});
        });
      })
      .catch(() => undefined);

    return {
      runId: row.id,
      status: 'starting',
      kind: 'compose',
      terminalId: null,
      command,
      port: hostPort,
      url: previewUrl(hostPort, requestHost),
      detectedCommand: command,
      error: null,
      logs: null,
    };
  }

  /** Stops the previews of every run and of every project's main; answers how many could not be stopped. */
  async stopAllPreviews(): Promise<number> {
    const ids = new Set([...this.composeJobs.keys(), ...this.linkJobs.keys()]);
    const started = this.db
      .selectDistinct({ id: runEvents.runId })
      .from(runEvents)
      .where(eq(runEvents.type, 'preview_started'))
      .all();
    for (const { id } of started) {
      const last = this.previewEvents(id).find(
        (e) => e.type === 'preview_started' || e.type === 'preview_stopped',
      );
      if (last?.type === 'preview_started') ids.add(id);
    }
    const [failedMains, ...stopped] = await Promise.all([
      this.mainPreviews.stopAll(),
      ...[...ids]
        .filter((id) => this.hasRun(id))
        .map((id) =>
          this.stopPreview(id).then(
            () => 0,
            () => 1,
          ),
        ),
    ]);
    return stopped.reduce<number>((sum, failed) => sum + failed, failedMains);
  }

  /** Stops the previews that ran only for others which have ended; resolves when that is done. */
  previewsReleased(): Promise<void> {
    return this.linkedPreviews.release();
  }

  private hasRun(id: string): boolean {
    return Boolean(this.db.select({ id: runs.id }).from(runs).where(eq(runs.id, id)).get());
  }

  /**
   * Ends what the run's last preview started: its terminal, or (compose) the background start and
   * the preview project's containers (`down --remove-orphans`, volumes kept). A start still going
   * is cancelled and awaited (bounded, cancelled once more after a short delay) before the `down`.
   * Returns that preview's status. Callers hold `previewRunLock` for the run. `volumes` (the run is
   * being deleted) also removes the preview project's volumes and built images, whether or not it runs.
   */
  private async stopRunningPreview(
    row: RunRow,
    { volumes = false, onDown, skipDown = false }: StopPreviewOptions = {},
  ): Promise<RunPreviewStatus> {
    const linking = this.linkJobs.get(row.id);
    if (linking) {
      linking.cancelled = true;
      this.linkJobs.delete(row.id);
    }
    const current = await this.ownPreviewStatus(row.id);
    if (current.terminalId) {
      await this.ptyd
        .get()
        .remove(current.terminalId)
        .catch(() => undefined);
    }
    const composeRunning = current.kind === 'compose' && current.status !== 'stopped';
    const job = composeRunning ? this.composeJobs.get(row.id) : undefined;
    if (job) {
      job.cancelled = true;
      const { stopSettleMs, cancelRetryMs } = this.composePreviewTiming;
      await cancelCommand(job.execId);
      let settled = await settlesWithin(job.done, cancelRetryMs);
      if (!settled) {
        await cancelCommand(job.execId);
        settled = await settlesWithin(job.done, Math.max(0, stopSettleMs - cancelRetryMs));
      }
      if (!settled) job.abandoned = true;
    }
    if ((composeRunning || volumes) && !skipDown) {
      const env = await this.dockerEnvFor(row);
      if (env.DOCKER_HOST) {
        const project = this.previewProjectOf(row.id);
        const down = await composeDown(project, env, volumes ? CLEANUP_DOWN : {});
        onDown?.(project, down);
        if (!down.ok)
          this.log?.warn({ runId: row.id, output: down.output.slice(-500) }, 'compose preview: down failed');
      }
    }
    // Only now, with the containers down: until then the status of a start being stopped reads
    // `starting`, not "Emberline restarted before the preview was ready".
    if (job && this.composeJobs.get(row.id) === job) this.composeJobs.delete(row.id);
    return current;
  }

  /** The compose project the run's last compose preview used (recorded with it). */
  private previewProjectOf(runId: string): string {
    const started = this.previewEvents(runId).find((e) => e.type === 'preview_started');
    const project = (started?.payload as PreviewPayload | null)?.project;
    return typeof project === 'string' && project.startsWith('emberline-')
      ? project
      : previewComposeProjectName(runId);
  }

  async stopPreview(id: string, requestHost?: string): Promise<RunPreviewStatus> {
    const row = this.row(id);
    return this.previewRunLock.run(id, () => this.stopPreviewHeld(row, requestHost));
  }

  /** A person's preview Stop (Review page or Docker page); callers hold `previewRunLock` for the run. */
  private async stopPreviewHeld(
    row: RunRow,
    requestHost?: string,
    opts: StopPreviewOptions = {},
  ): Promise<RunPreviewStatus> {
    let downFailed: Awaited<ReturnType<typeof composeDown>> | undefined;
    const current = await this.stopRunningPreview(row, {
      ...opts,
      onDown: (project, down) => {
        if (!down.ok) downFailed = down;
        opts.onDown?.(project, down);
      },
    });
    if (downFailed) {
      // The containers may still run: the preview is not stopped, and its port stays taken (activeComposePreviewPorts).
      this.record(row.id, {
        source: 'system',
        type: 'preview_failed',
        payload: { error: PREVIEW_DOWN_FAILED, logs: null, downOk: false },
      });
      throw new HttpError(502, 'docker_failed', `docker compose down failed for the preview of ${row.id}`, {
        output: downFailed.output,
      });
    }
    this.record(row.id, {
      source: opts.source ?? 'user',
      type: 'preview_stopped',
      payload: { terminalId: current.terminalId },
    });
    void this.linkedPreviews.release();
    return { ...(await this.previewStatus(row.id, requestHost)), detectedCommand: current.detectedCommand };
  }

  /**
   * A ticket moved to Done: the compose preview of each of its runs that is not stopped is taken
   * down with its volumes and built images (CLEANUP_DOWN), and its port freed. Never throws; a
   * failed `down` is recorded as `preview_failed` (stopPreviewHeld), so the port stays held.
   */
  async teardownTicketPreviews(ticketId: string): Promise<void> {
    const rows = this.db.select().from(runs).where(eq(runs.ticketId, ticketId)).all();
    for (const row of rows) {
      await this.previewRunLock
        .run(row.id, async () => {
          if (!this.hasRun(row.id)) return;
          const status = await this.previewStatus(row.id);
          if (status.kind !== 'compose' || status.status === 'stopped') return;
          await this.stopPreviewHeld(row, undefined, { volumes: true, source: 'system' });
        })
        .catch((error: unknown) =>
          this.log?.warn(
            { runId: row.id, ticketId, error: (error as Error).message },
            'compose preview: teardown on ticket done failed',
          ),
        );
    }
  }

  /**
   * Every compose stack of the project: the newest runs that started a compose preview (at most
   * MAX_LISTED_ENVIRONMENTS), then the main workspace's when it has one configured.
   */
  async composePreviewEnvironments(
    projectId: string,
    requestHost?: string,
  ): Promise<ComposePreviewEnvironmentsResponse> {
    const owners = this.db
      .select({ runId: runEvents.runId, ticketId: runs.ticketId })
      .from(runEvents)
      .innerJoin(runs, eq(runs.id, runEvents.runId))
      .where(
        and(
          eq(runs.projectId, projectId),
          eq(runEvents.type, 'preview_started'),
          sql`json_extract(${runEvents.payload}, '$.kind') = 'compose'`,
        ),
      )
      .groupBy(runEvents.runId)
      .orderBy(desc(sql`max(${runEvents.id})`))
      .limit(MAX_LISTED_ENVIRONMENTS)
      .all();
    const environments: ComposePreviewEnvironment[] = [];
    for (const { runId, ticketId } of owners) {
      const status = await this.previewStatus(runId, requestHost);
      if (status.kind !== 'compose') continue;
      environments.push(
        toComposeEnvironment(status, { runId, ticketId, project: this.previewProjectOf(runId) }),
      );
    }
    const main = await this.mainPreviews.status(projectId, requestHost);
    if (main.kind === 'compose' && (!main.unavailable || main.status !== 'stopped')) {
      environments.push(
        toComposeEnvironment(main, {
          runId: null,
          ticketId: null,
          project: mainPreviewComposeProjectName(projectId),
        }),
      );
    }
    return {
      ports: previewRange(this.db, this.config.previewPorts, 'compose'),
      limits: this.config.previewLimits,
      environments,
    };
  }

  /**
   * Forgets the run, its terminal and its preview server. The worktree and branch are kept on purpose.
   * `composeDone`: the caller took the run's compose projects down already, or its teardown still
   * running does (teardownProjectWorktrees), so only the names in `failedDowns` are tried again.
   */
  async remove(id: string, options: RemoveRunOptions = {}): Promise<void> {
    await this.whileClearing(id, () => this.removeNow(id, options));
  }

  private async removeNow(
    id: string,
    { composeDone = false, failedDowns = new Set<string>(), automatic = false }: RemoveRunOptions,
  ): Promise<void> {
    const row = this.row(id);
    this.agentPreviewStarts.delete(id);
    this.framing.forget(`run:${id}`);
    // B16: GC and project deletion go through here; a preview server must not outlive its run.
    if (this.ptyd.status === 'connected') {
      const { sessions } = await this.ptyd
        .get()
        .list()
        .catch(() => ({ sessions: [] as { id: string; meta: Record<string, string> }[] }));
      for (const s of sessions.filter((x) => x.meta.runId === id && x.meta.previewPort)) {
        await this.ptyd
          .get()
          .remove(s.id)
          .catch(() => undefined);
      }
    }
    if (row.ptydSessionId) {
      await this.ptyd
        .get()
        .remove(row.ptydSessionId)
        .catch((error: { code?: string }) => {
          if (error.code !== 'not_found') throw error;
        });
    }
    // ...nor a compose preview's containers, and with the run its preview project's volumes go too.
    const hadComposePreview = this.previewEvents(id).some(
      (e) => e.type === 'preview_started' && (e.payload as PreviewPayload | null)?.kind === 'compose',
    );
    const previewDown = !composeDone || failedDowns.has(this.previewProjectOf(id));
    await this.previewRunLock
      .run(id, () =>
        this.stopRunningPreview(row, { volumes: hadComposePreview && previewDown, skipDown: !previewDown }),
      )
      .catch(() => undefined);
    this.previewGenerations.delete(id);
    // The run's own containers too, when no other run works in that compose project (a kept
    // worktree is not a reason to keep them; a handoff successor in the same worktree is).
    const downAgent =
      (!composeDone || failedDowns.has(composeProjectName(row.id, row.worktreePath))) &&
      this.docker.host &&
      existsSync(row.worktreePath);
    if (downAgent) await this.docker.ready();
    if (downAgent && this.docker.status.available) {
      const agentProject = composeProjectName(row.id, row.worktreePath);
      const shared = this.db
        .select({ id: runs.id, worktreePath: runs.worktreePath })
        .from(runs)
        .where(and(eq(runs.worktreePath, row.worktreePath), ne(runs.id, id)))
        .all()
        .some((r) => composeProjectName(r.id, r.worktreePath) === agentProject);
      if (!shared) await this.downComposeProjects([agentProject], null).catch(() => undefined);
    }
    const project = this.db.select().from(projects).where(eq(projects.id, row.projectId)).get();
    if (row.reviewedCommit && project)
      await execGitFile(['update-ref', '-d', `${REVIEW_REF_PREFIX}${id}`], { cwd: project.path }).catch(
        () => undefined,
      );
    if (project) await this.points.forget(id, project.path);
    deleteRunRow(this.db, this.get(id), this.getTelemetry(id), { news: automatic });
    this.lastHookAt.delete(id);
    this.emit('removed', id);
  }

  /**
   * Garbage-collects completed/failed runs, closes lingering PTY sessions, and optionally prunes
   * their `.worktrees` directories so Home and the disk stay clean.
   */
  async garbageCollect(rawInput?: GarbageCollectRunsBody): Promise<GarbageCollectRunsResponse> {
    const body = GarbageCollectRunsBodySchema.parse(rawInput ?? {});
    // A pass running now may have listed the sessions before a run ended: collect what is true now.
    await this.reconcileNow();

    let closedSessions = 0;
    let prunedWorktrees = 0;
    let removedRuns = 0;
    const keptWorktrees: GarbageCollectRunsResponse['keptWorktrees'] = [];

    // 1. Ensure any run already in `done` or `failed` state with an open or attached PTY session is closed & detached.
    const allRuns = this.db.select().from(runs).orderBy(desc(runs.createdAt)).all();
    const scopedRuns = body.projectId ? allRuns.filter((r) => r.projectId === body.projectId) : allRuns;

    const isFinished = (row: RunRow) =>
      Boolean(row.endedAt) || row.state === 'done' || row.state === 'failed';
    for (const { id } of scopedRuns.filter((r) => isFinished(r) && (!r.endedAt || r.ptydSessionId))) {
      await this.sessionLock.run(id, async () => {
        // Continued since the list was read, or a prompt was typed whose hook is not here yet.
        const row = this.db.select().from(runs).where(eq(runs.id, id)).get();
        if (!row || !isFinished(row)) return;
        if (!row.endedAt && this.promptSentSince(id, latestDoneEventId(this.db, id))) return;
        if (row.ptydSessionId && this.ptyd.status === 'connected') {
          await this.ptyd
            .get()
            .remove(row.ptydSessionId)
            .then(() => {
              closedSessions += 1;
            })
            .catch(() => undefined);
        }
        const updated = this.db
          .update(runs)
          .set({ endedAt: row.endedAt ?? new Date(), ptydSessionId: null })
          .where(eq(runs.id, id))
          .returning()
          .get();
        if (updated) this.emit('run', toRun(updated), false);
      });
    }

    // 2. Also remove any exited orphaned sessions in ptyd
    if (this.ptyd.status === 'connected') {
      try {
        const { sessions } = await this.ptyd.get().list();
        for (const s of sessions) {
          if (s.status === 'exited' && (!body.projectId || s.meta.projectId === body.projectId)) {
            await this.ptyd
              .get()
              .remove(s.id)
              .then(() => {
                closedSessions += 1;
              })
              .catch(() => undefined);
          }
        }
      } catch {
        // ignore ptyd errors
      }
    }

    // 3. Group finished runs per project and remove runs beyond `keepRecent`
    const refreshedRuns = this.db.select().from(runs).orderBy(desc(runs.createdAt)).all();
    const projectMap = new Map(
      this.db
        .select()
        .from(projects)
        .all()
        .map((p) => [p.id, p]),
    );

    const byProject = new Map<string, RunRow[]>();
    for (const row of refreshedRuns) {
      if (body.projectId && row.projectId !== body.projectId) continue;
      const isCandidate =
        row.state === 'done' ||
        (body.includeFailed && row.state === 'failed') ||
        (Boolean(row.endedAt) && (row.state === 'done' || body.includeFailed));
      if (!isCandidate) continue;
      // It goes on by itself: once its usage limit is over, or at its next try.
      if ((row.state === 'rate_limited' || row.autoRetryAt) && !row.cancelledAt) continue;
      const list = byProject.get(row.projectId) ?? [];
      list.push(row);
      byProject.set(row.projectId, list);
    }

    const removeRun = (id: string) =>
      this.clearIfFinished(id, () => this.remove(id)).then(
        (done) => done !== null,
        (error: unknown) => {
          this.log?.warn({ runId: id, err: error }, 'the clean-up could not remove a run');
          return false;
        },
      );
    const archiveDeadline = Date.now() + MANUAL_GC_ARCHIVE_BUDGET_MS;
    const teardownDeadline = Date.now() + this.teardownBudgets.request;
    for (const [projId, list] of byProject.entries()) {
      const toRemove = list.slice(body.keepRecent);
      const proj = projectMap.get(projId);
      const branch = proj ? lazyMergeTarget(proj) : undefined;
      // A handoff predecessor and its successor share one worktree: report it once, as the newest run.
      const reportedPaths = new Set<string>();
      for (const row of toRemove) {
        // Auto-GC is tearing it down and prunes it itself.
        if (this.tearingDown.has(row.id)) continue;
        const keep = await this.keptWorktrees.reason(row, proj, { branch });
        if (keep) {
          const shared = row.worktreePath && row.worktreePath !== proj?.path ? row.worktreePath : null;
          if (!shared || !reportedPaths.has(shared)) keptWorktrees.push({ runId: row.id, reason: keep });
          if (shared) reportedPaths.add(shared);
          continue;
        }
        if (proj && row.worktreePath && row.worktreePath !== proj.path) {
          const worktreePath = row.worktreePath;
          let removedWt = false;
          let removed = false;
          // The archive and the prune (or the start of its teardown) under the worktree's prune lock.
          const step = await this.teardowns.unlessPruning(worktreePath, async () => {
            // A prune of another run sharing it started its teardown: like a held lock, left for the
            // next clean-up (archiving now would race that teardown).
            if (this.teardowns.jobFor(worktreePath)) return null;
            // The run row goes away with or without its worktree: archive first, or its outputs become
            // unreachable. Within one time budget per request; a run it cannot archive in time is kept.
            const budgetLeft = archiveDeadline - Date.now();
            const archived =
              budgetLeft >= AUTO_GC_MIN_ARCHIVE_MS
                ? await this.outputs.archiveBeforePrune(row.id, budgetLeft, { keepOnTimeout: true })
                : 'timeout';
            if (archived === 'timeout') return 'archive_pending' as const;
            if (archived === 'failed' && this.archiveMayStillWork(row.id)) return 'archive_failed' as const;
            if (archived === 'no_room') return 'archive_no_room' as const;
            if (!body.pruneWorktrees || worktreeSharedWith(this.db, row)) return 'remove' as const;
            if (!this.stillFinished(row.id)) return 'continued' as const;
            if (this.needsTeardown(proj.id, worktreePath)) {
              // Wrapped: the lock is held until the job has started, not until it ends.
              const job = this.teardowns.teardownThenPrune(row, proj, async (r) => {
                removedWt = r;
                if (existsSync(worktreePath)) return;
                removed = await removeRun(row.id);
              });
              return { job };
            }
            const pruned = await this.clearIfFinished(row.id, () =>
              this.pruneRunWorktree(proj.path, worktreePath).catch(() => false),
            );
            if (pruned === null) return 'continued' as const;
            removedWt = pruned;
            // The entry is what leads to the folder: it stays while the folder does.
            return existsSync(worktreePath) ? ('prune_failed' as const) : ('remove' as const);
          });
          // `null`: a prune of this worktree is archiving it or starting its teardown; the run is left for
          // the next clean-up, which finds the worktree pruned or tearing down.
          if (step === 'continued') continue;
          if (
            step === null ||
            step === 'archive_pending' ||
            step === 'archive_failed' ||
            step === 'archive_no_room' ||
            step === 'prune_failed'
          ) {
            const reason = step ?? 'prune_running';
            if (!reportedPaths.has(worktreePath)) keptWorktrees.push({ runId: row.id, reason });
            reportedPaths.add(worktreePath);
            continue;
          }
          if (step !== 'remove') {
            // Teardowns share one time budget per request; one still running prunes (and removes
            // its run) in the background when it ends.
            if (await settlesWithin(step.job, teardownDeadline - Date.now())) {
              if (removedWt) prunedWorktrees += 1;
              if (removed) removedRuns += 1;
              else keptWorktrees.push({ runId: row.id, reason: 'prune_failed' });
            } else {
              keptWorktrees.push({ runId: row.id, reason: 'teardown_running' });
            }
            continue;
          }
          if (removedWt) prunedWorktrees += 1;
        }
        if (await removeRun(row.id)) removedRuns += 1;
      }
    }

    const remainingRuns = this.db
      .select()
      .from(runs)
      .all()
      .filter((r) => !body.projectId || r.projectId === body.projectId).length;

    return {
      removedRuns,
      closedSessions,
      prunedWorktrees,
      keptWorktrees,
      remainingRuns,
    };
  }

  /**
   * Looks at a working or starting run (R7), and helps an agent that no longer gets anywhere: ends the
   * program it waits for, or starts it again. A person is asked only when neither is possible.
   */
  private async helpStuck(row: RunRow, session: SessionInfo, nowMs: number): Promise<void> {
    let found;
    try {
      found = await this.stuckWatch.look(row, session, nowMs);
    } catch {
      return; // the session is going away; the exit path handles it
    }
    if (!found) return;
    this.stuckWatch.forget(row.id);
    if (found.kind === 'unclear') return this.markStalled(row.id);
    if (found.kind === 'program' && timesGoneOn(this.db, row.id, [PROGRAM_ENDED_EVENT]) < PROGRAMS_ENDED_MAX)
      return this.endLeftOpen(row, found.programs);
    await this.restartStuck(row.id, session, found.kind === 'repeats' ? 'repeats' : 'hangs');
  }

  /** Whether the run is still at work in the session it was looked at in. */
  private stillAtWork(id: string, sessionId: string): RunRow | null {
    const row = this.db.select().from(runs).where(eq(runs.id, id)).get();
    return row &&
      (row.state === 'working' || row.state === 'starting') &&
      row.ptydSessionId === sessionId &&
      !row.endedAt &&
      !row.cancelledAt
      ? row
      : null;
  }

  private async endLeftOpen(seen: RunRow, programs: RunProcess[]): Promise<void> {
    if (!this.stillAtWork(seen.id, seen.ptydSessionId!)) return;
    let ended = true;
    try {
      await endProcesses(programs);
    } catch (error) {
      // Counted all the same: after a few tries the agent is started again.
      ended = false;
      this.log?.warn({ err: error, runId: seen.id }, 'could not end a program an agent left open');
    }
    const names = projectPasswordMask(this.db, seen.projectId)(programs.map(programName).join(', '));
    this.note(seen.id, PROGRAM_ENDED_EVENT, {
      goesOn: true,
      programs: names,
      message: ended
        ? `The agent waited for a program that never ends by itself: ${names}. Emberline ended the program, so the task goes on.`
        : `The agent waits for a program that never ends by itself: ${names}. Emberline could not end it. If it stays, Emberline starts the agent again.`,
    });
  }

  /**
   * Starts a stuck agent again in the same worktree, a few times per turn. One that handed in its
   * result already is done instead: its checks run as after any other turn.
   */
  private async restartStuck(id: string, session: SessionInfo, how: 'hangs' | 'repeats'): Promise<void> {
    await this.sessionLock.run(id, async () => {
      await this.saveLastScreen(id, session.id);
      const left = await listRunProcesses(session, id).catch(() => []);
      const row = this.stillAtWork(id, session.id);
      if (!row) return;
      const finished = this.latestCompletion(id) !== null || this.latestCheckResult(id) !== null;
      const before = timesGoneOn(this.db, id, [STUCK_EVENT]);
      const next = finished ? null : goOnAs(this.db, row, new Date(Date.now() + CUT_OFF_DELAYS_MS[0]!));
      // Nothing it could go on from: a person has to look.
      if (!finished && !next) return this.markStalled(id);
      // The closing agent's last hooks no longer get in.
      const closed = { ptydSessionId: null, hookTokenHash: sha256(randomBytes(32).toString('base64url')) };
      if (finished) {
        await this.points.save(id);
        if (!this.stillAtWork(id, session.id)) return;
        this.record(id, {
          source: 'system',
          type: 'stuck_finished',
          state: 'done',
          payload: {
            message: 'The agent had handed in its result but did not stop by itself, so Emberline ended it.',
          },
          patch: { ...closed, endedAt: new Date(), autoRetryAt: null },
        });
      } else if (before < STUCK_TRIES) {
        this.record(id, {
          source: 'system',
          type: STUCK_EVENT,
          state: next!.state,
          payload: {
            ...goesOnPayload(
              before + 1,
              STUCK_TRIES,
              how === 'repeats'
                ? 'The agent repeated the same steps again and again. Emberline starts it again by itself.'
                : 'The agent got stuck. Emberline starts it again by itself.',
            ),
            how,
          },
          patch: { ...next!.patch, ...closed },
        });
      } else {
        this.record(id, {
          source: 'system',
          type: GAVE_UP_STUCK_EVENT,
          state: 'failed',
          payload: {
            message:
              'The agent got stuck again after every new start, so Emberline stopped it. Its files are kept. Continue with another agent or model.',
          },
          patch: { ...closed, endedAt: new Date(), autoRetryAt: null },
        });
      }
      await this.ptyd
        .get()
        .remove(session.id)
        .catch(() => undefined);
      // What it had started would hold its ports and files.
      await endProcesses(left).catch(() => undefined);
    });
  }

  /** A stalled run waits for the user: its slot is free and the "agent waiting" page goes out. */
  private markStalled(id: string): void {
    this.stuckWatch.forget(id);
    // Re-read: the screen was read asynchronously and the run may have moved on meanwhile.
    const row = this.db.select().from(runs).where(eq(runs.id, id)).get();
    if ((row?.state !== 'working' && row?.state !== 'starting') || row.endedAt || row.cancelledAt) return;
    this.record(id, {
      source: 'system',
      type: 'stall_detected',
      state: 'waiting_input',
      payload: {
        message:
          'The agent has shown no progress for a long time and may be stuck. Look at its terminal, or stop it and start the task again.',
      },
    });
  }

  /**
   * Keeps the newest MAX_EVENTS_PER_RUN events of each run, the protected kinds, and the state rows
   * that reachedWork / pipelineOutcome read (the first row of each working-or-later state and the
   * latest `done`). One DELETE per run over the cap, at most PRUNE_RUNS_PER_PASS runs per call.
   * Returns whether more runs are left over the cap.
   */
  pruneRunEvents(): boolean {
    const newest =
      this.db
        .select({ id: sql<number | null>`max(${runEvents.id})` })
        .from(runEvents)
        .get()?.id ?? 0;
    // Counted again only where something was added since the last look; the first one is at everything.
    const grown = this.db
      .selectDistinct({ runId: runEvents.runId })
      .from(runEvents)
      .where(gt(runEvents.id, this.prunedUpTo));
    const over = this.db
      .select({ runId: runEvents.runId })
      .from(runEvents)
      .where(this.prunedUpTo > 0 ? inArray(runEvents.runId, grown) : undefined)
      .groupBy(runEvents.runId)
      .having(sql`count(*) > ${MAX_EVENTS_PER_RUN}`)
      .limit(PRUNE_RUNS_PER_PASS + 1)
      .all();
    for (const { runId } of over.slice(0, PRUNE_RUNS_PER_PASS)) {
      const cutoff = this.db
        .select({ id: runEvents.id })
        .from(runEvents)
        .where(eq(runEvents.runId, runId))
        .orderBy(desc(runEvents.id))
        .limit(1)
        .offset(MAX_EVENTS_PER_RUN - 1)
        .get();
      if (!cutoff) continue;
      const stateKeepers = this.db
        .select({ id: sql<number>`min(${runEvents.id})` })
        .from(runEvents)
        .where(
          and(eq(runEvents.runId, runId), inArray(runEvents.state, ['working', 'waiting_input', 'done'])),
        )
        .groupBy(runEvents.state)
        .all()
        .map((r) => r.id);
      const lastDone = this.db
        .select({ id: runEvents.id })
        .from(runEvents)
        .where(and(eq(runEvents.runId, runId), eq(runEvents.state, 'done')))
        .orderBy(desc(runEvents.id))
        .limit(1)
        .get();
      this.db
        .delete(runEvents)
        .where(
          and(
            eq(runEvents.runId, runId),
            lt(runEvents.id, cutoff.id),
            notInArray(runEvents.type, PRUNE_PROTECTED_EVENT_TYPES),
            notInArray(runEvents.id, [...stateKeepers, ...(lastDone ? [lastDone.id] : [])]),
          ),
        )
        .run();
    }
    if (over.length > PRUNE_RUNS_PER_PASS) return true;
    this.prunedUpTo = newest;
    return false;
  }

  /**
   * Event retention (EMBERLINE_EVENT_RETENTION_DAYS): compacts the logs of `done` runs past the
   * limit, keeping their summary, handoff note and usage totals (runs/event-retention.ts).
   */
  compactExpiredEvents(now = Date.now()): CompactionResult {
    return compactExpiredRunEvents(this.db, {
      retentionDays: this.config.eventRetentionDays,
      protectedTypes: PRUNE_PROTECTED_EVENT_TYPES,
      usageOf: (run) => {
        if (!run.transcriptPath) return null;
        const keep = { db: this.db, runId: run.id, ended: true };
        const { usage, behind } = transcriptUsage(run.transcriptPath, this.config.transcriptsDir, keep);
        return behind ? undefined : usage;
      },
      now,
    });
  }

  /** Records process exits and sessions that vanished (runner restart) for unfinished runs. */
  async reconcile(): Promise<void> {
    if (this.reconcilePass || this.ptyd.status !== 'connected') return;
    let done!: () => void;
    this.reconcilePass = new Promise<void>((resolve) => (done = resolve));
    try {
      if (Date.now() - this.lastEventPruneAt > EVENT_PRUNE_INTERVAL_MS) {
        this.lastEventPruneAt = Date.now();
        try {
          // More runs over the cap: come back on the next reconcile instead of waiting out the interval.
          const pruneLeft = this.pruneRunEvents();
          const compactLeft = this.compactExpiredEvents().more;
          if (pruneLeft || compactLeft) this.lastEventPruneAt = 0;
        } catch {
          // Pruning is housekeeping; it must never skip the rest of the reconcile.
        }
      }
      this.failOrphanedSpawns(STARTING_WATCHDOG_MS);
      const open = this.db.select().from(runs).where(isNull(runs.endedAt)).orderBy(asc(runs.createdAt)).all();
      const attached = this.db
        .select()
        .from(runs)
        .where(isNotNull(runs.ptydSessionId))
        .orderBy(asc(runs.createdAt))
        .all();
      // Old worktrees are cleared away also while nothing runs.
      const gcDue = Date.now() - this.lastAutoGcAt > AUTO_GC_INTERVAL_MS;
      if (open.length === 0 && attached.length === 0 && !gcDue) return;
      const { sessions } = await this.ptyd.get().list();
      const byId = new Map(sessions.map((s) => [s.id, s]));
      const nowMs = Date.now();
      const watched = new Set<string>();

      // As it is now: a run may have moved on while the ones before it were looked at. One that has a
      // new session or none any more waits for the next pass, which knows its session.
      const unchanged = (listed: RunRow): RunRow | undefined => {
        const now = this.db.select().from(runs).where(eq(runs.id, listed.id)).get();
        return now && now.ptydSessionId === listed.ptydSessionId && !now.endedAt === !listed.endedAt
          ? now
          : undefined;
      };

      for (const listed of open) {
        const row = unchanged(listed);
        if (!row) continue;
        const sessionId = row.ptydSessionId;
        const session = sessionId ? byId.get(sessionId) : undefined;
        // The stop did not reach the runner, or the agent ignored it.
        if (
          sessionId &&
          row.cancelledAt &&
          session?.status === 'running' &&
          nowMs - row.cancelledAt.getTime() > STOP_AGAIN_MS
        ) {
          await this.ptyd
            .get()
            .kill(sessionId, 'SIGKILL')
            .catch(() => undefined);
          continue;
        }
        const step = openRunStep(row, session, nowMs, {
          waitingReason: () => this.waitingReason(row.id),
          unattended: () => Boolean(this.unattendedOrigin(row.id)),
          pipelineBusy: this.pipelineBusyRuns.has(row.id),
        });
        if (step.kind === 'close') {
          const updated = this.db
            .update(runs)
            .set({ endedAt: new Date() })
            .where(eq(runs.id, row.id))
            .returning()
            .get();
          if (updated) this.emit('run', toRun(updated), false);
          continue;
        }
        if (step.kind === 'spawning' || step.kind === 'keep' || !sessionId) continue;
        if (step.kind === 'watch') {
          watched.add(row.id);
          if (session) await this.helpStuck(row, session, nowMs);
          continue;
        }
        if (step.kind === 'waiting_timeout') {
          // Nobody will answer this prompt: free the slot instead of holding it forever. Under the session
          // lock and looked at again, because an answer may have come in while this waited for it.
          const reason = step.reason;
          await this.sessionLock.run(row.id, async () => {
            const waits = () => {
              const now = unchanged(row);
              return now?.state === 'waiting_input' && +now.stateChangedAt === +row.stateChangedAt;
            };
            if (!waits()) return;
            await this.saveLastScreen(row.id, sessionId);
            if (!waits()) return;
            await this.ptyd
              .get()
              .remove(sessionId)
              .catch(() => undefined);
            byId.delete(sessionId);
            this.record(row.id, {
              source: 'system',
              type: 'waiting_input_timeout',
              state: 'failed',
              payload: {
                message:
                  reason === 'stall_detected'
                    ? `An unattended run stalled and nobody looked at it for ${minutesOf(WAITING_INPUT_TIMEOUT_MS)} minutes; it was stopped`
                    : `An unattended run waited on a permission prompt for ${minutesOf(WAITING_INPUT_TIMEOUT_MS)} minutes and was stopped`,
              },
              patch: { endedAt: new Date(), ptydSessionId: null, autoRetryAt: null },
            });
          });
          continue;
        }
        if (step.kind === 'idle') {
          // An interactive CLI that finished its turn and sat idle past its TTL without a follow-up
          // prompt: its PTY is closed so it never lingers as a zombie process. Re-read under the
          // session lock: a prompt typed meanwhile (its hook not here yet) restarts the idle time.
          const closed = await this.sessionLock.run(row.id, async () => {
            const current = this.db.select().from(runs).where(eq(runs.id, row.id)).get();
            if (
              !current ||
              current.endedAt ||
              current.ptydSessionId !== sessionId ||
              current.state !== 'done'
            ) {
              return false;
            }
            const prompted = this.promptSentSince(row.id, latestDoneEventId(this.db, row.id));
            const idleSince = Math.max(current.stateChangedAt.getTime(), prompted?.getTime() ?? 0);
            if (nowMs - idleSince <= step.ttlMs) return false;
            await this.closeIdleSession(row.id, sessionId);
            return true;
          });
          if (closed) byId.delete(sessionId);
          continue;
        }
        await this.recordSessionEnd(row.id, sessionId, session);
        byId.delete(sessionId);
      }
      this.stuckWatch.keepOnly(watched);
      for (const listed of attached) {
        const sessionId = listed.ptydSessionId;
        if (!listed.endedAt || !sessionId) continue;
        await this.sessionLock.run(listed.id, async () => {
          if (!unchanged(listed)) return;
          if (byId.has(sessionId)) {
            await this.saveLastScreen(listed.id, sessionId);
            await this.ptyd
              .get()
              .remove(sessionId)
              .catch(() => undefined);
            byId.delete(sessionId);
          }
          this.detach(listed.id, sessionId);
        });
      }

      // Periodic background garbage collection of old completed runs & worktrees
      if (nowMs - this.lastAutoGcAt > AUTO_GC_INTERVAL_MS) {
        this.lastAutoGcAt = nowMs;
        // Only what chooses the runs to look at: the prompts of all of them would be megabytes.
        const allFinished = this.db
          .select({
            id: runs.id,
            projectId: runs.projectId,
            ticketId: runs.ticketId,
            resolution: runs.resolution,
            worktreePath: runs.worktreePath,
          })
          .from(runs)
          .where(and(isNotNull(runs.endedAt), inArray(runs.state, ['done', 'failed'])))
          .orderBy(desc(runs.createdAt))
          .all();
        const projectMap = new Map(
          this.db
            .select()
            .from(projects)
            .all()
            .map((p) => [p.id, p]),
        );
        const byProj = new Map<string, typeof allFinished>();
        for (const r of allFinished) {
          const arr = byProj.get(r.projectId) ?? [];
          arr.push(r);
          byProj.set(r.projectId, arr);
        }
        const seen = new Set<string>();
        const staleIds = [...byProj.values()].flatMap((arr) =>
          arr.slice(AUTO_GC_KEEP_RECENT_PER_PROJECT).map((r) => r.id),
        );
        let runsLeft = 0;
        // Archiving before prunes shares one time budget per auto-GC pass, so reconcile (exits,
        // watchdogs) is never held much longer than that; what is left waits for the next pass.
        const archiveDeadline = Date.now() + AUTO_GC_ARCHIVE_BUDGET_MS;
        autoGc: for (const [projId, arr] of byProj.entries()) {
          if (arr.length <= AUTO_GC_KEEP_RECENT_PER_PROJECT) continue;
          const proj = projectMap.get(projId);
          // Asked of git only when a kept worktree needs a fresh check, not every minute.
          const branch = proj ? lazyMergeTarget(proj) : undefined;
          for (const stale of arr.slice(AUTO_GC_KEEP_RECENT_PER_PROJECT)) {
            seen.add(stale.id);
            // Archived already; its teardown runs, and the prune follows it.
            if (this.tearingDown.has(stale.id)) continue;
            if (await this.keptWorktrees.reason(stale, proj, { branch, cached: true })) continue;
            if (
              proj &&
              stale.worktreePath &&
              stale.worktreePath !== proj.path &&
              !worktreeSharedWith(this.db, stale)
            ) {
              const budgetLeft = archiveDeadline - Date.now();
              if (budgetLeft < AUTO_GC_MIN_ARCHIVE_MS) {
                // This run and every one not reached yet; they keep their cached verdicts, so the
                // next pass needs no full git check for them.
                runsLeft = staleIds.length - seen.size + 1;
                for (const staleId of staleIds) seen.add(staleId);
                break autoGc;
              }
              const worktreePath = stale.worktreePath;
              const pruned = await this.teardowns.unlessPruning(worktreePath, async () => {
                // Nobody waits for auto-GC: a run whose outputs are not safely archived keeps its
                // worktree (and row) and is tried again on the next pass. A copy that keeps failing
                // (a worktree reached through a link, unreadable files) holds it for 24 h at most.
                const archived = await this.outputs.archiveBeforePrune(stale.id, budgetLeft, {
                  keepOnTimeout: true,
                });
                if (archived === 'timeout') return false;
                if (archived === 'failed' && this.archiveMayStillWork(stale.id)) return false;
                // The folder has the only copy: it goes once there is room, or when a person says so.
                if (archived === 'no_room') return false;
                // Archiving takes a while: it may have been continued, or handed to another run, since.
                if (!this.stillFinished(stale.id) || worktreeSharedWith(this.db, stale)) return false;
                if (this.needsTeardown(proj.id, worktreePath)) {
                  // Teardown commands (and compose downs) may take minutes: they run beside reconcile, and this worktree is
                  // pruned (and its run removed) only once they finished. The guard keeps a later
                  // pass from starting them again meanwhile.
                  void this.teardowns.teardownThenPrune(this.row(stale.id), proj, () =>
                    existsSync(worktreePath) ? undefined : this.remove(stale.id, { automatic: true }),
                  );
                  return false;
                }
                await this.clearIfFinished(stale.id, () =>
                  this.pruneRunWorktree(proj.path, worktreePath).catch((error: unknown) => {
                    this.log?.warn({ runId: stale.id, err: error }, 'auto-GC could not remove a worktree');
                  }),
                );
                // The run is what leads to the folder: both stay for the next pass.
                return !existsSync(worktreePath);
              });
              // `null`: a manual prune of this worktree is archiving it or starting its teardown; the
              // next pass finds it pruned or tearing down.
              if (pruned !== true) continue;
            }
            await this.clearIfFinished(stale.id, () => this.remove(stale.id, { automatic: true })).catch(
              () => undefined,
            );
          }
        }
        if (runsLeft > 0) {
          this.log?.warn(
            { runsLeft },
            'auto-GC: the archive time budget is used up; the runs left wait for the next pass',
          );
        }
        this.keptWorktrees.retainOnly(seen);
      }
    } catch {
      // ptyd went away mid-call; next tick retries.
    } finally {
      this.reconcilePass = null;
      done();
    }
  }

  /** Whether nobody continued the run since a clean-up listed it as finished. */
  private stillFinished(id: string): boolean {
    const now = this.db
      .select({ endedAt: runs.endedAt, worktreePath: runs.worktreePath })
      .from(runs)
      .where(eq(runs.id, id))
      .get();
    return Boolean(now?.endedAt) && !this.resuming.has(id) && !this.beingHandedOver(now!.worktreePath);
  }

  /** A copy that keeps failing (a worktree reached through a link, unreadable files) holds a run for 24 h at most. */
  private archiveMayStillWork(id: string): boolean {
    const firstFailure = this.outputs.firstFailureAt(id);
    return Boolean(firstFailure && Date.now() - firstFailure.getTime() < AUTO_GC_ARCHIVE_RETRY_MS);
  }

  /** Forgets the closed session of an ended run, while it is still that one. */
  private detach(id: string, sessionId: string): void {
    const updated = this.db
      .update(runs)
      .set({ ptydSessionId: null })
      .where(and(eq(runs.id, id), eq(runs.ptydSessionId, sessionId)))
      .returning()
      .get();
    if (updated) this.emit('run', toRun(updated), false);
  }

  /**
   * Notes the end of a run whose session exited (`session`, as the runner listed it) or is gone
   * (undefined): its last screen, the session removed, the run ended. Under the run's session lock and
   * only while the run still has that open session: the other caller (a reconcile pass, a prompt's own
   * check) may have noted it first, or a prompt respawned the agent since the session was listed.
   */
  private async recordSessionEnd(
    runId: string,
    sessionId: string,
    session: SessionInfo | undefined,
  ): Promise<void> {
    await this.sessionLock.run(runId, async () => {
      const row = this.db.select().from(runs).where(eq(runs.id, runId)).get();
      if (!row || row.endedAt || row.ptydSessionId !== sessionId) return;
      const exit = exitTransition(row, session);
      let exitMessage: string | undefined;
      if (exit.explain) {
        try {
          const snap = await this.ptyd.get().snapshot(sessionId, 40);
          const cleaned = closingLines(stripVTControlCharacters(snap.data ?? '')).join(' · ');
          if (cleaned) exitMessage = projectPasswordMask(this.db, row.projectId)(cleaned).slice(0, 480);
        } catch {
          // ignore snapshot errors
        }
      }
      if (session) {
        await this.saveLastScreen(runId, sessionId);
        await this.ptyd
          .get()
          .remove(sessionId)
          .catch(() => undefined);
      }
      if (exit.event === 'session_lost' && exit.state === 'failed') {
        this.recordCutOff(row, 'session_lost', {});
        return;
      }
      this.record(runId, {
        source: 'system',
        type: exit.event,
        state: exit.state,
        payload: session
          ? {
              exitCode: exit.exitCode,
              signal: session.signal,
              ...(exitMessage ? { message: exitMessage } : {}),
            }
          : {},
        patch: { endedAt: new Date(), ptydSessionId: null },
      });
    });
  }

  private row(id: string): RunRow {
    const row = this.db.select().from(runs).where(eq(runs.id, id)).get();
    if (!row) throw notFound('no such run');
    return row;
  }

  /** Appends an event, applies the state change + patch atomically, and broadcasts the run. */
  private record(id: string, event: RunEventInput): Run {
    const { row: updated, changed } = applyRunEvent(this.db, id, event);
    const run = toRun(updated);
    this.emit('run', run, changed);
    return run;
  }
}

function tokenMatches(token: string, expectedHash: string): boolean {
  const actual = Buffer.from(sha256(token), 'hex');
  const expected = Buffer.from(expectedHash, 'hex');
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}
