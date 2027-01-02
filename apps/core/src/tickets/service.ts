import { randomUUID } from 'node:crypto';
import { EventEmitter } from 'node:events';
import { existsSync } from 'node:fs';
import path from 'node:path';
import {
  type AddGroupPlanBody,
  type AgentCreateTicketsPayload,
  AgentCreateTicketsPayload as AgentCreateTicketsPayloadSchema,
  type AgentModelId,
  type AgentPersona,
  type AssistantRoute,
  type FactoryAttachmentInput,
  resolvePersona,
  type BrowserCheckHold,
  type BulkTicketBody,
  type BulkTicketResult,
  type CreateRunBody,
  type CreateTaskBody,
  CreateTaskBody as CreateTaskBodySchema,
  type CreateTaskResponse,
  type CreateTicketBody,
  CreateTicketBody as CreateTicketBodySchema,
  pickModelForProvider,
  type FactorySettings,
  type ForgeIssue,
  type ForgeProvider,
  type GroupPlan,
  GroupPlanFile,
  type AutoStartNotice,
  type ProjectAutoStart,
  type ProjectGroup,
  type ProjectMaterial,
  type ProjectNotice,
  isBrowserCheck,
  normalizeTicketRef,
  type Run,
  RUN_PROMPT_MAX,
  type Route,
  sameRoute,
  type StartTicketBody,
  StartTicketBody as StartTicketBodySchema,
  type StartTwoAgentsBody,
  StartTwoAgentsBody as StartTwoAgentsBodySchema,
  type Ticket,
  type TicketExport,
  type TicketOverlapWait,
  type TicketStatus,
  type UpdateTicketBody,
  uniqueLabels,
  UpdateTicketBody as UpdateTicketBodySchema,
} from '@emberline/protocol';
import {
  and,
  asc,
  count,
  desc,
  eq,
  gt,
  gte,
  inArray,
  isNotNull,
  isNull,
  lte,
  max,
  ne,
  or,
  sql,
} from 'drizzle-orm';
import { type Db, getSetting, setSetting } from '../db/index.js';
import { isArchived } from '../project-archive.js';
import type { AgentFileRejection } from '../factory/agent-files.js';
import type { HealFailure } from '../factory/conflict-heal.js';
import { runCommit } from '../factory/commit-identity.js';
import { BRAINSTORM_OUT_REL_PATH, bringPlanningFiles } from '../factory/roadmap.js';
import { checkMustNotChange } from './browser-check.js';
import { hasTwoVersions } from '../runs/branching.js';
import { EXISTING_TICKETS_MAX, existingTicketsSection } from './existing-tickets.js';
import {
  factoryWorkingBranch,
  readProjectSettings,
  readWizardTickets,
  writeProjectSettings,
} from '../db/project-settings.js';
import {
  issueTombstones,
  projects,
  removedRuns,
  runEvents,
  runs,
  settings,
  ticketDependencies,
  tickets,
} from '../db/schema.js';
import { badRequest, conflict, HttpError, notFound } from '../errors.js';
import {
  buildFactoryOrchestratorPrompt,
  factoryTicketTitle,
  effectiveFactorySettings,
  getFactorySettings,
  getQuotaPolicy,
  committedWithContent,
  ingestAgentTicketsFiles,
  mainWorkspaceBranch,
  persistTaskAttachments,
  withAttachedFiles,
  resolveRunRoutes,
  splitTaskPrompt,
  runBranchBase,
  runProducedChanges,
  type TicketsFileHooks,
} from '../factory/service.js';
import { assertTestAccountChoice } from '../test-accounts/store.js';
import { applyBulkTicketAction, liveRun, runFacts } from './bulk.js';
import { ConflictLadder } from './conflict-ladder.js';
import { TaskContenders } from './contenders.js';
import { buildTicketExport } from './export.js';
import { type ImportedIssue, issueMark, mapIssueToTicket } from './issue-mapping.js';
import {
  ACTIVE_RUN_STATES,
  columnForRun,
  edgePosition,
  occupiesTicketSlot,
  onKnownAgent,
} from './columns.js';
import { mergeUndone, ticketMergeUndone } from '../git-page/merge-line.js';
import { BranchFootprints, type BusyFootprint, busyFootprint, claimedPaths, overlapWait } from './overlap.js';
import {
  type CreatedDraft,
  type Edge,
  dependentIds,
  loadDependencies,
  normalizeTicketTitle,
  relatedProjectIds,
  replaceDependencies,
  storeDraftDependencies,
  type TicketDependencies,
  unblockedSince,
} from './dependencies.js';
import { clipCodeUnits, clipText } from '../text/control-chars.js';
import { hasProjectSummary, includesProjectSummary, projectSummary } from './project-summary.js';
import { StartList } from './start-list.js';
import { groupContext } from '../project-groups/context.js';
import {
  addPlan,
  buildGroupPlanPrompt,
  chosenTasks,
  decidePlan,
  groupPlanContext,
  openPlans,
  planningProject,
  planOf,
  proposePlan,
  readPlan,
} from '../project-groups/plan.js';
import { getGroup } from '../project-groups/store.js';
import { DEPENDENCY_SECTION_MAX, dependencyContextSection } from './dependency-context.js';
import { plainReason } from '../disk.js';
import { KeyedMutex } from '../keyed-mutex.js';
import { slugify } from '../routes/projects.js';
import {
  branchMergedBefore,
  continuesHeldWork,
  currentHold,
  isAutoFixHold,
  latestDoneEventId,
  latestHold,
  pipelineOutcome,
  reviewHoldLiftedIsCurrent,
  reviewUnblockPending,
  STARTED_BY_HAND_EVENT,
  startedByHand,
  stillHeld,
} from '../runs/hold-outcome.js';
import { PENDING_PIPELINES_KEY } from '../runs/attention.js';
import { CHECKS_RERUN_EVENT, CHECKS_RETRY_EVENT, HOLD_EVENTS } from '../runs/hold-events.js';
import {
  buildGateRequest,
  buildGate,
  criticGate,
  fixCheckOf,
  type GatePass,
  reviewGate,
  slopGate,
  verifyBuild,
  worktreeCommandsGate,
  worktreeYmlGate,
} from '../runs/gates.js';
import { type MergeHeal, mergeRunBranch, mergeTarget } from '../runs/worktree.js';
import { readPrFeedbackSettings } from '../forge/pr-settings.js';
import { sendWithFiles } from '../runs/prompt-files.js';
import { providerAdapter } from '../runs/providers.js';
import { mergeAgreed, mergeWaits } from '../assistant/requests.js';
import { projectLimits } from '../factory/project-limits.js';
import { currentRoute, routingTag, withRouteTag } from '../runs/route.js';
import { projectIsLocalOnly } from '../endpoints/local-only.js';
import { costHold, waitsForCosts } from '../usage/cost-hold.js';
import { stoppedWithoutSignIn } from '../runs/cut-off.js';
import { isRunnerGone } from '../command-exec.js';
import { toProject } from '../routes/projects.js';
import { signInOf } from '../factory/sign-in-watch.js';
import { isHeldRun, type RunOrigin, type RunService } from '../runs/service.js';
import type { Scheduler } from '../scheduler/service.js';

type TicketRow = typeof tickets.$inferSelect;

/** A run as overlap-aware dispatch reads it (TicketService.overlapBusyRuns). */
type OverlapRun = Pick<Run, 'id' | 'ticketId' | 'handedOffTo' | 'state' | 'worktreePath'>;

interface TicketServiceEvents {
  ticket: [ticket: Ticket];
  /** The ticket changed column (a person, the pipeline or a run); after its `ticket` event. */
  moved: [ticket: Ticket, from: TicketStatus];
  removed: [ticket: { id: string; projectId: string }];
  /** Something about a project the user should hear, e.g. an agent file core ignored. */
  notice: [notice: ProjectNotice];
  /** The person's yes to a group's plan made these tasks. Before the planning task is done. */
  planAdded: [ticketId: string, made: string[]];
}

type Blocker = Ticket['blockedBy'][number];

/** How many imported tickets-file hashes a project remembers (`ingestedTicketFiles`). */
const INGESTED_TICKET_FILES_MAX = 50;

/** Settings key of the projects whose factory chain is on (JSON array of project ids). */
export const ACTIVE_CHAINS_KEY = 'factory.activeChains';
/**
 * Chains paused because an agent was signed out (JSON object by project id): they go on once that
 * sign-in works again. Any switch of the chain in between, a person's above all, drops the entry.
 */
export const SIGN_IN_PAUSES_KEY = 'factory.signInPauses';
interface SignInPause {
  signIn: string;
  at: number;
  runId: string;
  /** The person's own switch was on. */
  switchedOn: boolean;
}
/** Projects whose "Start ready tasks automatically" switch a person turned on. */
export const AUTO_START_KEY = 'factory.autoStartProjects';
/** The failed run that turned a project's chain off (JSON object by project id), until it is switched again. */
const CHAIN_STOPS_KEY = 'factory.chainStops';
/** How soon a chain that waits for the daily limit looks again: a raised limit is noticed as well. */
const LIMIT_LOOK_MS = 60_000;
/** How often tasks with a start time are looked at. */
const DUE_LOOK_MS = 15_000;
/** The same after refused starts, whose cause may go by itself (a clone still running, the runner away). */
const REFUSED_LOOK_MS = [60_000, 2 * 60_000, 5 * 60_000, 15 * 60_000] as const;
/** The switch answers after this at the latest; a start that takes longer goes on behind it. */
const SWITCH_WAIT_MS = 3_000;

/**
 * Settings key of the upgrade from a version that kept no pipeline marks (0.6.0 or earlier): the
 * runs to hold, as first taken (`{ pending: UpgradeCandidate[] }`), until a start held them; then `done`.
 */
const UPGRADE_HOLDS_KEY = 'factory.upgradeHolds';

/** A run whose checks the upgrade's restart may have cut off, as it was when first taken. */
interface UpgradeCandidate {
  id: string;
  stateChangedAt: string;
}

/**
 * `finalizing`: a dispatch's Review finalization runs the pipeline of a completion whose own pass
 * was cut off (it finalizes the ticket even when the project is not chaining any more).
 * `resumed`: this pass stands in for one a restart cut off; it goes on where that one was.
 */
interface PipelineOptions {
  finalizing?: boolean;
  resumed?: boolean;
}

/** A pipeline marked as due in {@link PENDING_PIPELINES_KEY}, with the mode of its latest pass. */
interface PendingPipeline {
  finalizing: boolean;
  /** ISO time of the next pass, while checks that could not run wait to be tried again. */
  retryAt?: string;
}

/** The waits before checks that could not run are tried again; then a person has to look. */
export const CHECK_RETRY_DELAYS_MS: readonly number[] = [15_000, 60_000, 5 * 60_000];
/** How soon to look again while the runner is away; that is no try. */
const RUNNER_AWAY_MS = 5_000;

/**
 * How long a finished turn must stay finished before its gates and merge run (R8): a CLI may wake up
 * again for background work right after its Stop hook, and its next Stop starts the wait over.
 */
export const PIPELINE_SETTLE_MS = 20_000;

export interface TicketServiceOptions {
  /** See {@link PIPELINE_SETTLE_MS}. */
  pipelineSettleMs: number;
  /** See {@link CHECK_RETRY_DELAYS_MS}. */
  checkRetryDelaysMs: readonly number[];
}

/** A forge issue a ticket is created from. */
export interface IssueLink {
  source: ForgeProvider;
  externalId: string;
  number: number;
  url: string;
  state: 'open' | 'closed';
  labels: string[];
  /** Label sync from an untrusted author: no automatic dispatch until a person triages it. */
  triage?: boolean;
  /** See `issueMark`. */
  mark: string;
}

/** What a person (a tickets route) did, as opposed to the pipeline or the roadmap. */
export interface ByPerson {
  byPerson?: boolean;
}

function isUniqueViolation(err: unknown): boolean {
  for (let e: unknown = err, i = 0; e && i < 4; i++, e = (e as { cause?: unknown }).cause) {
    if ((e as { code?: unknown }).code === 'SQLITE_CONSTRAINT_UNIQUE') return true;
  }
  return false;
}

/** See {@link TicketService.dispatchNextReadyTicket}. */
interface DispatchOptions {
  only?: ReadonlySet<string>;
  chain?: boolean;
}

export const toTicket = (
  row: TicketRow,
  deps: { dependsOn: string[]; blockedBy: Blocker[] } = { dependsOn: [], blockedBy: [] },
  waitingOn: TicketOverlapWait | null = null,
): Ticket => ({
  id: row.id,
  projectId: row.projectId,
  key: row.key,
  title: row.title,
  body: row.body,
  status: row.status as TicketStatus,
  priority: row.priority,
  labels: row.labels,
  persona: (row.persona as AgentPersona) ?? 'coder',
  permissionMode: row.permissionMode ?? null,
  testAccount: row.testAccount ?? null,
  startAt: row.startAt?.toISOString() ?? null,
  position: row.position,
  depth: row.depth,
  dependsOn: deps.dependsOn,
  blockedBy: deps.blockedBy,
  completion: row.completion ?? null,
  external:
    row.externalSource && row.externalNumber !== null && row.externalUrl !== null
      ? {
          source: row.externalSource,
          number: row.externalNumber,
          url: row.externalUrl,
          state: row.externalState ?? 'open',
          labels: row.externalLabels ?? [],
          triage: row.externalTriage,
          changed: row.externalNewText !== null,
        }
      : null,
  waitingOn,
  createdAt: row.createdAt.toISOString(),
  updatedAt: row.updatedAt.toISOString(),
});

/**
 * Settings key of a project's last ticket number. Only grows, so a deleted ticket's key is never
 * given to a new ticket (runs and dependencies name tickets by key).
 */
/** A draft's text with the agent it asks for, which fits even when the draft uses all of the room. */
function bodyWithRoute(draft: AgentCreateTicketsPayload['tickets'][number]): string {
  const body = draft.body ?? '';
  if ((!draft.preferredAgent && !draft.preferredModel) || body.includes('[Preferred Agent:')) return body;
  const agent = draft.preferredAgent ?? 'claude';
  const model = draft.preferredModel
    ? pickModelForProvider(agent, draft.preferredModel, draft.persona)
    : 'auto';
  const tag = `[Preferred Agent: ${agent} · Model: ${model}]`;
  return `${body.slice(0, TICKET_BODY_MAX - tag.length - 2)}\n\n${tag}`.trim();
}

const ticketSeqKey = (projectId: string) => `tickets.seq.${projectId}`;

/** Ticket key prefix from the project slug: initials of the words ("demo-project" -> "DP"), else 3 letters. */
export function keyPrefix(slug: string): string {
  const words = slug.split('-').filter((w) => /^[a-z]/.test(w));
  const prefix = words.length >= 2 ? words.map((w) => w[0]).join('') : (words[0] ?? '').slice(0, 3);
  return (prefix.slice(0, 4) || 'T').toUpperCase();
}

/** The task prompt handed to the agent when a ticket starts. */
export function ticketPrompt(ticket: Pick<Ticket, 'key' | 'title' | 'body'>): string {
  const body = ticket.body.trim();
  return body ? `${ticket.key}: ${ticket.title}\n\n${body}` : `${ticket.key}: ${ticket.title}`;
}

export { statusForRunState } from './columns.js';

/**
 * Board tickets. Starting a ticket creates a run on its own branch; afterwards the ticket's
 * column follows the run (working -> In progress, turn finished -> Review) unless the user
 * already moved it to Done.
 */
/** CreateTicketBody's body limit. */
const TICKET_BODY_MAX = 20_000;

/**
 * Closes every gate re-prompt to a run whose agent has the tool: the earlier completion signal no
 * longer counts once the person or a gate spoke.
 */
const COMPLETE_AGAIN = 'When finished, call `ticket_complete` again.';

/** The one automatic prompt to a run that stopped without its completion signal. */
export const COMPLETION_NUDGE =
  'You stopped without calling `ticket_complete`. If the ticket is finished, call it now with a summary and handoff. If something blocks you, call it with `blockers`. If you need an answer from a person, ask the question plainly and stop.';

export { CONFLICT_ATTEMPT_CAP } from './conflict-ladder.js';

/** Holds a gate notes with an automatic request for the agent's fix (`autoFix: true`, the request in `request`). */
const FIX_REQUEST_HOLDS: readonly string[] = [
  'build_gate_failed',
  'secret_guard_blocked',
  'slop_guard_blocked',
  'critic_blocked',
  'group_plan_missing',
];

/** A fix request kept with its hold: at most this many characters (about 64 KB), marked when cut. */
const FIX_REQUEST_MAX = 64 * 1024;
const FIX_REQUEST_CUT = '\n\n[The rest of this request was cut: it was longer than 64 KB.]';
const storedRequest = (text: string): string =>
  text.length <= FIX_REQUEST_MAX
    ? text
    : `${clipCodeUnits(text, FIX_REQUEST_MAX - FIX_REQUEST_CUT.length)}${FIX_REQUEST_CUT}`;

/** Events by which a prompt reached the agent (typed into its session, or a respawn with it). */
const PROMPT_DELIVERED = ['prompt_sent', 'resumed', 'respawning'];

/** A fix request a gate noted but never sent (a restart cut its pass off in between). */
interface PendingFixRequest {
  /** The hold it was noted with (`completion_nudged` for the completion nudge). */
  type: string;
  /** That note's payload without `autoFix` and `request`. */
  note: Record<string, unknown>;
  request: string;
}

export class TicketService extends EventEmitter<TicketServiceEvents> {
  /** Projects whose factory chain is on; a cache of {@link ACTIVE_CHAINS_KEY}, written through. */
  private readonly autoChainProjects: Set<string>;
  /**
   * One pipeline pass per run at a time: the pass going (and those queued behind it) per run; a later
   * stop's pass waits for it. A pass with none ahead of it starts at once.
   */
  private readonly pipelineTails = new Map<string, Promise<void>>();
  private readonly dispatchLock = new KeyedMutex();
  /** Tickets whose start() is between its active-run check and the run being recorded. */
  private readonly startingTickets = new Set<string>();
  /** Runs whose completion pipeline (gates, merge, move to Done) is in progress, with the number of passes. */
  private readonly pipelineRuns = new Map<string, number>();
  /** Runs whose cut-off pipeline a dispatch already ran again in this process (once each). */
  private readonly resumedPipelines = new Set<string>();
  /** Per chaining project: ticket runs that failed since a ticket last moved to Done. */
  private readonly failedInARow = new Map<string, number>();
  /** Tasks a person told to start together that wait for their turn. */
  private readonly startList: StartList;
  private dueTimer: NodeJS.Timeout | undefined;
  /** Finished runs waiting out the settle window before their pipeline (R8). */
  private readonly settlingRuns = new Map<string, NodeJS.Timeout>();
  private readonly pipelineSettleMs: number;
  private readonly checkRetryDelaysMs: readonly number[];
  /** Finished runs whose checks could not run, until the next try. */
  private readonly checkRetries = new Map<string, NodeJS.Timeout>();
  /** Files each busy run's branch changed, cached per branch tip (overlap-aware dispatch). */
  private readonly branchFootprints = new BranchFootprints();
  /** Per project: ready tickets a dispatch deferred for overlap -> the ticket they wait for. */
  private readonly overlapDeferred = new Map<string, Map<string, string>>();
  /**
   * After an upgrade from a version that kept no pipeline marks: the runs whose checks the upgrade's
   * restart may have cut off, with their state time. The first start of this version takes them
   * when this service starts (before any run of that start finishes or a dispatch turns a chain
   * off) and stores them; a later start reads them back until one held them (resumeChains). Empty
   * otherwise.
   */
  private readonly upgradeCandidates: UpgradeCandidate[];

  /** Per project: the ready task whose automatic start was refused last, and how often in a row. */
  private readonly refusedStarts = new Map<string, { ticketId: string; message: string; times: number }>();
  /** Per chaining project that could start nothing: when it looks again. */
  private readonly nextLooks = new Map<string, NodeJS.Timeout>();

  /** Two agents on one task, until a person keeps one result. */
  readonly contenders: TaskContenders;

  /** Layer 3 of M5: who resolves a conflicting merge (the run's session, a resolver run, a person). */
  readonly conflictLadder: ConflictLadder;

  /** Pushes a finished run and opens its pull request; throws why it could not. Set by the server. */
  openPullRequest?: (runId: string) => Promise<void>;

  constructor(
    private readonly db: Db,
    private readonly runs: RunService,
    private readonly scheduler: Scheduler,
    options: Partial<TicketServiceOptions> = {},
  ) {
    super();
    this.setMaxListeners(0);
    this.pipelineSettleMs = options.pipelineSettleMs ?? PIPELINE_SETTLE_MS;
    this.checkRetryDelaysMs = options.checkRetryDelaysMs ?? CHECK_RETRY_DELAYS_MS;
    this.autoChainProjects = this.loadActiveChains();
    this.conflictLadder = new ConflictLadder({
      db,
      runs,
      scheduler,
      completionReminder: (run, separator) => this.completionReminder(run, separator),
    });
    this.upgradeCandidates = this.takeUpgradeCandidates();
    this.contenders = new TaskContenders(db, runs);
    this.startList = new StartList(
      db,
      (projectId, only) => this.dispatchNextReadyTicket(projectId, { only, chain: false }),
      () => getFactorySettings(this.db).autoPickupReady,
    );
    // A finished ticket's worktree previews are not needed any more: their stacks go, ports freed.
    this.on('moved', (ticket: Ticket) => {
      if (ticket.status !== 'done') return;
      this.startList.cameThrough(ticket.projectId);
      void runs.teardownTicketPreviews(ticket.id);
    });
    runs.on('run', (run, stateChanged) => {
      // A handed-off run stopped for quota and a successor continues its work; it finished nothing.
      if (run.handedOffTo) return;
      if (run.ticketId && stateChanged) {
        if (run.contender) this.followContender(run, run.ticketId);
        else this.followRun(run.ticketId, run.state);
      }
      if (
        stateChanged &&
        run.state === 'waiting_input' &&
        run.lastEvent === 'Notification' &&
        run.projectId &&
        !run.contender &&
        this.autoChainProjects.has(run.projectId) &&
        // Whoever started one by hand wants to be asked.
        this.runs.unattendedOrigin(run.id) === 'factory' &&
        !this.runs.hasEvent(run.id, 'auto_nudged')
      ) {
        this.runs.note(run.id, 'auto_nudged', { reason: 'permission_prompt' });
        void this.runs
          .sendPrompt(
            run.id,
            'Autonomous Factory Mode: Proceed automatically using the simplest self-contained local option that satisfies PROJECT.md. Do not wait for user confirmation.',
            { automatic: true },
          )
          .catch(() => undefined);
      }
      if (stateChanged && run.state === 'done') this.turnFinished(run);
      if (
        stateChanged &&
        run.state === 'failed' &&
        !run.contender &&
        run.projectId &&
        run.ticketId &&
        !run.cancelled &&
        !this.scheduler.takingOver(run.id) &&
        this.autoChainProjects.has(run.projectId)
      ) {
        this.ticketRunFailed(run, run.projectId);
      }
      if (stateChanged && run.state === 'failed' && run.projectId && run.ticketId) {
        if (!run.cancelled && !this.scheduler.takingOver(run.id) && !this.sessionLost(run.id))
          this.startList.runFailed(run.projectId, {
            neverWorked: !this.reachedWork(run.id),
            signIn: this.endedWithoutSignIn(run.id),
          });
        this.goOnWithList(run.projectId);
      }
      // After the settle wait above was set: a finished turn still counts until merged or held.
      if (stateChanged && run.projectId && !this.busyForOverlap(run)) this.releaseOverlapWaits(run.projectId);
    });
    runs.on('removed', () => this.keepWhatIsLeft());
    scheduler.on('signedIn', (since) => {
      this.chainsSignedIn(since);
      this.startList.signedIn();
    });
    // A prompt typed into the agent's session that it has not answered yet: the ticket is worked on
    // again. One the CLI took and finished before it was recorded changed the state, which decided.
    runs.on('prompted', (run) => {
      if (run.handedOffTo || !run.ticketId || run.cancelled) return;
      this.followRun(run.ticketId, 'working');
      if (run.contender) this.contenders.republish(run.ticketId);
    });
    // RunService stored the agent's completion on the ticket: show it on the Board right away.
    runs.on('note', (run, type) => {
      // The hold is over: a dispatch may run the pipeline of this run again.
      if (type === 'review_unblocked') this.resumedPipelines.delete(run.id);
      if (type !== 'ticket_complete' || !run.ticketId) return;
      const row = this.db.select().from(tickets).where(eq(tickets.id, run.ticketId)).get();
      if (row) this.publish(row);
    });
  }

  /** Drops pending settle timers (shutdown, tests). */
  dispose(): void {
    this.startList.dispose();
    clearInterval(this.dueTimer);
    for (const timer of this.nextLooks.values()) clearTimeout(timer);
    this.nextLooks.clear();
    for (const timer of this.settlingRuns.values()) clearTimeout(timer);
    for (const id of this.settlingRuns.keys()) this.runs.pipelineBusy(id, false);
    this.settlingRuns.clear();
    for (const timer of this.checkRetries.values()) clearTimeout(timer);
    this.checkRetries.clear();
  }

  /** An agent finished its turn: its work is checked, unless a person's next message waits for it. */
  turnFinished(run: Run): void {
    if (run.projectId && !run.contender && !run.nextMessage) this.completeRunWhenSettled(run);
  }

  /**
   * A person has the checks run again on a run that its build held, on the work as it is now: the hold
   * is lifted and the pass runs once more, in the way that held it. It holds the run anew when the
   * checks still fail, and goes on (to the merge, for a factory run) when they pass.
   */
  recheck(runId: string): Run {
    const run = this.runs.getRun(runId);
    if (this.passGoingOn(run.id))
      throw new HttpError(409, 'run_busy', 'the checks of this run are running already');
    const hold = isHeldRun(run)
      ? currentHold(this.runs.loadAttentionFacts([run.id]).get(run.id)?.pipeline ?? [])
      : null;
    const failedChecks =
      hold?.type === 'build_gate_failed' ||
      hold?.type === 'build_gate_error' ||
      hold?.type === 'pull_request_failed' ||
      (hold?.type === 'critic_blocked' && hold.payload?.unread === true);
    if (run.state !== 'done' || !failedChecks)
      throw new HttpError(409, 'not_held', 'no failed checks hold this run any more');
    if (!run.worktreePath || !existsSync(run.worktreePath))
      throw new HttpError(409, 'worktree_missing', "this run's worktree was removed; start a new run");
    this.runs.note(run.id, CHECKS_RERUN_EVENT, {});
    this.completeRun(run, { finalizing: !startedByHand(this.db, run.id) });
    return this.runs.getRun(run.id);
  }

  /** Whether a person had the checks of the run's current turn run again. */
  private recheckAsked(runId: string): boolean {
    return this.eventsOfThisTurn(runId, [CHECKS_RERUN_EVENT]).some((e) => e.type === CHECKS_RERUN_EVENT);
  }

  /**
   * Runs the completion pipeline once the run has stayed `done` for the settle window (R8). The
   * ticket already moved to Review; only gates and merge wait. A newer `done` of the same run
   * replaces the wait, so one finished turn gets at most one pass. A run whose process is gone
   * cannot wake up again and goes straight on.
   */
  private completeRunWhenSettled(run: Run): void {
    this.stopSettling(run.id);
    this.dropCheckRetry(run.id);
    this.markPipelinePending(run.id);
    if (this.pipelineSettleMs <= 0 || run.endedAt) {
      this.completeRun(run);
      return;
    }
    const timer = setTimeout(() => {
      if (this.settlingRuns.get(run.id) !== timer) return;
      // The pass below marks the run busy itself before this wait is released.
      try {
        let fresh: Run;
        try {
          fresh = this.runs.getRun(run.id);
        } catch {
          return; // removed meanwhile
        }
        // Woke up again (its next Stop starts a new wait), or finished differently in the meantime.
        if (fresh.state !== 'done' || fresh.stateChangedAt !== run.stateChangedAt || fresh.handedOffTo)
          return;
        this.completeRun(fresh);
      } finally {
        this.stopSettling(run.id);
      }
    }, this.pipelineSettleMs);
    timer.unref();
    this.settlingRuns.set(run.id, timer);
    // Busy from the moment the wait starts, so the idle sweep cannot close the session before the pass.
    this.runs.pipelineBusy(run.id, true);
  }

  /** Ends a pending settle wait, if any, and lifts its busy mark. */
  private stopSettling(runId: string): void {
    const timer = this.settlingRuns.get(runId);
    if (!timer) return;
    clearTimeout(timer);
    this.settlingRuns.delete(runId);
    this.runs.pipelineBusy(runId, false);
    this.releasePipelinePending(runId);
  }

  /**
   * The runs whose pipeline is due or going, with the mode of their latest pass (`finalizing`: a
   * dispatch's), as stored (see {@link PENDING_PIPELINES_KEY}).
   */
  private pendingPipelineRuns(): Map<string, PendingPipeline> {
    const value = getSetting<unknown>(this.db, PENDING_PIPELINES_KEY);
    const pending = new Map<string, PendingPipeline>();
    if (value && typeof value === 'object' && !Array.isArray(value)) {
      for (const [runId, mode] of Object.entries(value as Record<string, unknown>)) {
        const { finalizing, retryAt } = (mode ?? {}) as Partial<PendingPipeline>;
        pending.set(runId, {
          finalizing: finalizing === true,
          ...(typeof retryAt === 'string' ? { retryAt } : {}),
        });
      }
    }
    return pending;
  }

  private savePendingPipelines(pending: Map<string, PendingPipeline>): void {
    setSetting(this.db, PENDING_PIPELINES_KEY, Object.fromEntries(pending));
  }

  /** Marks the run's pipeline as due, in the mode of the pass about to run (a resumed one keeps it). */
  private markPipelinePending(runId: string, { finalizing = false }: PipelineOptions = {}): void {
    const pending = this.pendingPipelineRuns();
    const now = pending.get(runId);
    if (now?.finalizing === finalizing && !now.retryAt) return;
    pending.set(runId, { finalizing });
    this.savePendingPipelines(pending);
  }

  /** Whether a pass of the run goes on, or is about to: after its settle wait, or once its checks are tried again. */
  private passGoingOn(runId: string): boolean {
    return this.settlingRuns.has(runId) || this.pipelineRuns.has(runId) || this.checkRetries.has(runId);
  }

  /** Clears the run's mark unless a settle wait or a pass of it still goes on. */
  private releasePipelinePending(runId: string): void {
    if (this.passGoingOn(runId)) return;
    const pending = this.pendingPipelineRuns();
    if (!pending.delete(runId)) return;
    this.savePendingPipelines(pending);
    // Its status said "Running checks" until now.
    this.runs.republish(runId);
  }

  /** Runs the completion pipeline in the background; it is best effort per run. */
  private completeRun(run: Run, opts: PipelineOptions = {}): void {
    this.markPipelinePending(run.id, opts);
    const turn = this.turnOf(run.id);
    this.handleRunCompleted(run, opts).catch((error: unknown) => {
      const message = (error as Error).message?.slice(0, 500);
      if (isRunnerGone(error) && this.turnIsCurrent(run.id, turn) && this.pipelineOutcome(run.id) === null) {
        const finalizing = opts.finalizing || this.autoChainProjects.has(run.projectId);
        if (!this.tryChecksAgain(run, { finalizing }, message))
          this.runs.note(run.id, 'build_gate_error', { message });
        return;
      }
      // Record why it stopped instead of crashing core.
      this.runs.note(run.id, 'pipeline_failed', { message });
    });
  }

  /**
   * The checks of a finished run could not run, or were cut off: its pass is made again after a wait,
   * a few times per turn. False when a person has to look now. The mark stays meanwhile, so a restart
   * makes the pass at once.
   */
  private tryChecksAgain(run: Run, opts: PipelineOptions, message: string): boolean {
    if (run.worktreePath && !existsSync(run.worktreePath)) return false;
    const before = this.eventsOfThisTurn(run.id, [CHECKS_RETRY_EVENT]).filter(
      (e) => e.type === CHECKS_RETRY_EVENT,
    ).length;
    const delay = this.checkRetryDelaysMs[before];
    if (delay === undefined) return false;
    const retryAt = new Date(Date.now() + delay).toISOString();
    this.dropCheckRetry(run.id);
    this.armCheckRetry(run.id, this.turnOf(run.id), opts, delay);
    this.savePendingPipelines(
      this.pendingPipelineRuns().set(run.id, { finalizing: opts.finalizing === true, retryAt }),
    );
    this.runs.note(run.id, CHECKS_RETRY_EVENT, {
      attempt: before + 1,
      max: this.checkRetryDelaysMs.length,
      retryAt,
      message: `The checks could not run and are tried again by themselves: ${message}`.slice(0, 500),
    });
    return true;
  }

  private armCheckRetry(runId: string, turn: number | undefined, opts: PipelineOptions, delay: number): void {
    const timer = setTimeout(() => {
      if (this.checkRetries.get(runId) !== timer) return;
      const run = this.checkRetryStands(runId, turn);
      if (run && !this.runs.runnerReady()) return this.armCheckRetry(runId, turn, opts, RUNNER_AWAY_MS);
      this.checkRetries.delete(runId);
      if (run) this.completeRun(run, { ...opts, resumed: true });
      else this.releasePipelinePending(runId);
    }, delay);
    timer.unref();
    this.checkRetries.set(runId, timer);
  }

  /** The run whose checks are still to be tried again; undefined once a person or the agent went on with it. */
  private checkRetryStands(runId: string, turn: number | undefined): Run | undefined {
    let run: Run;
    try {
      run = this.runs.getRun(runId);
    } catch {
      return undefined; // removed meanwhile
    }
    if (run.state !== 'done' || run.cancelled || run.handedOffTo) return undefined;
    if (!this.turnIsCurrent(runId, turn) || this.pipelineOutcome(runId) !== null) return undefined;
    if (this.eventsOfThisTurn(runId, ['merged_by_person']).some((e) => e.type === 'merged_by_person'))
      return undefined;
    if (!run.ticketId) return run;
    const ticket = this.db
      .select({ status: tickets.status })
      .from(tickets)
      .where(eq(tickets.id, run.ticketId))
      .get();
    return ticket?.status === 'review' ? run : undefined;
  }

  private dropCheckRetry(runId: string): void {
    clearTimeout(this.checkRetries.get(runId));
    this.checkRetries.delete(runId);
  }

  /**
   * A ticket run of a chaining project crashed (a person's stop is not a crash). It frees its slot:
   * the chain goes on with the other tickets, the failed one stays where it is. Unless the failures
   * look systematic (two in a row without a ticket reaching Done, or a run that never got to work,
   * e.g. a CLI that does not start): then the chain pauses instead of burning through the queue.
   */
  private ticketRunFailed(run: Run, projectId: string): void {
    // A lost session (ptyd or core restarted underneath the run) says nothing about the tickets.
    if (!this.sessionLost(run.id)) {
      if (this.countFailure(run, projectId)) return;
    }
    if (getFactorySettings(this.db).autoPickupReady) {
      void this.dispatchNextReadyTicket(projectId).catch(() => undefined);
    }
  }

  /** Counts a real failure; returns true when it paused the chain. */
  private countFailure(run: Run, projectId: string): boolean {
    const inARow = (this.failedInARow.get(projectId) ?? 0) + 1;
    this.failedInARow.set(projectId, inARow);
    const neverWorked = !this.reachedWork(run.id);
    if (inARow >= 2 || neverWorked) {
      this.failedInARow.delete(projectId);
      const switchedOn = this.switchedOn(projectId);
      this.chainOff(projectId);
      this.saveChainStop(projectId, run.id);
      const row = this.db.select().from(runs).where(eq(runs.id, run.id)).get();
      if (row && stoppedWithoutSignIn(this.db, row))
        this.saveSignInPause(projectId, {
          signIn: signInOf(row.agent, currentRoute(row).credential),
          at: Date.now(),
          runId: run.id,
          switchedOn,
        });
      this.runs.note(run.id, 'factory_chain_paused', {
        reason: neverWorked ? 'failed_before_working' : 'failed_in_a_row',
        message: neverWorked
          ? 'A ticket run failed before it got to work; the factory paused — fix the cause and turn on Start ready tasks automatically'
          : `${inARow} ticket runs failed in a row; the factory paused — fix the cause and turn on Start ready tasks automatically`,
      });
      return true;
    }
    return false;
  }

  /** Whether the run ended because its session was gone (a ptyd or core restart), not because it crashed. */
  private sessionLost(runId: string): boolean {
    const end = this.db
      .select({ type: runEvents.type })
      .from(runEvents)
      .where(and(eq(runEvents.runId, runId), eq(runEvents.state, 'failed')))
      .orderBy(desc(runEvents.id))
      .limit(1)
      .get();
    return end?.type === 'session_lost';
  }

  private endedWithoutSignIn(runId: string): boolean {
    const row = this.db.select().from(runs).where(eq(runs.id, runId)).get();
    return row !== undefined && stoppedWithoutSignIn(this.db, row);
  }

  /** Whether the run ever got to work (or further) before it ended. */
  private reachedWork(runId: string): boolean {
    return Boolean(
      this.db
        .select({ id: runEvents.id })
        .from(runEvents)
        .where(
          and(eq(runEvents.runId, runId), inArray(runEvents.state, ['working', 'waiting_input', 'done'])),
        )
        .limit(1)
        .get(),
    );
  }

  private loadActiveChains(): Set<string> {
    const value = getSetting<unknown>(this.db, ACTIVE_CHAINS_KEY);
    if (value === undefined) return this.seedActiveChains();
    return new Set(Array.isArray(value) ? value.filter((id): id is string => typeof id === 'string') : []);
  }

  /**
   * The first start of a version that remembers chains (an upgrade from 0.1.3, which kept them in
   * memory): a project with a factory ticket and a ticket dispatch could start is taken as chaining,
   * so the factory carries on after the upgrade. Written at once, so later starts never seed again.
   */
  private seedActiveChains(): Set<string> {
    const seeded = new Set<string>();
    const fSettings = getFactorySettings(this.db);
    if (fSettings.autoPickupReady) {
      const startable = new Set<TicketStatus>(fSettings.autoPickupBacklog ? ['ready', 'backlog'] : ['ready']);
      for (const { id } of this.db.select({ id: projects.id }).from(projects).all()) {
        const list = this.list(id);
        if (
          list.some((t) => t.title.startsWith('[Factory]')) &&
          list.some((t) => startable.has(t.status) && t.blockedBy.length === 0 && !t.external?.triage)
        ) {
          seeded.add(id);
        }
      }
    }
    setSetting(this.db, ACTIVE_CHAINS_KEY, [...seeded]);
    return seeded;
  }

  /** A Bootstrap or Deploy ticket of a wizard project whose [Factory] ticket still exists and is not done: the factory plans. */
  private leftToFactory(projectId: string, ticketId: string | undefined): boolean {
    const roles = readWizardTickets(this.db, projectId);
    if (!roles?.factory || !ticketId || (ticketId !== roles.bootstrap && ticketId !== roles.deploy))
      return false;
    const factory = this.db
      .select({ status: tickets.status })
      .from(tickets)
      .where(eq(tickets.id, roles.factory))
      .get();
    return factory !== undefined && factory.status !== 'done';
  }

  private signInPauses(): Record<string, SignInPause> {
    return getSetting<Record<string, SignInPause>>(this.db, SIGN_IN_PAUSES_KEY) ?? {};
  }

  private saveSignInPause(projectId: string, pause: SignInPause | null): void {
    const { [projectId]: known, ...others } = this.signInPauses();
    if (!pause && !known) return;
    setSetting(this.db, SIGN_IN_PAUSES_KEY, pause ? { ...others, [projectId]: pause } : others);
  }

  /** An agent is signed in again: the chains that paused for want of it go on. */
  private chainsSignedIn(since: ReadonlyMap<string, number>): void {
    for (const [projectId, pause] of Object.entries(this.signInPauses())) {
      if ((since.get(pause.signIn) ?? 0) < pause.at) continue;
      this.saveSignInPause(projectId, null);
      if (!effectiveFactorySettings(this.db, projectId).autoPickupReady) continue;
      this.chainOn(projectId);
      if (pause.switchedOn) this.setSwitchedOn(projectId, true);
      this.runs.note(pause.runId, 'factory_chain_resumed', {
        message: 'The agent is signed in again, so the factory goes on by itself.',
      });
      void this.dispatchNextReadyTicket(projectId).catch(() => undefined);
    }
  }

  private saveChainStop(projectId: string, runId: string | null): void {
    const { [projectId]: known, ...others } =
      getSetting<Record<string, string>>(this.db, CHAIN_STOPS_KEY) ?? {};
    if (!runId && !known) return;
    setSetting(this.db, CHAIN_STOPS_KEY, runId ? { ...others, [projectId]: runId } : others);
  }

  private chainOn(projectId: string): void {
    this.saveSignInPause(projectId, null);
    this.saveChainStop(projectId, null);
    if (this.autoChainProjects.has(projectId)) return;
    this.autoChainProjects.add(projectId);
    this.saveActiveChains();
  }

  /** Ends the chain, and with it the person's switch: what the board shows is what happens. */
  private chainOff(projectId: string): void {
    this.saveSignInPause(projectId, null);
    this.saveChainStop(projectId, null);
    this.refusedStarts.delete(projectId);
    clearTimeout(this.nextLooks.get(projectId));
    this.nextLooks.delete(projectId);
    this.setSwitchedOn(projectId, false);
    if (!this.autoChainProjects.delete(projectId)) return;
    this.saveActiveChains();
  }

  /** A chain a person switched on waits for the next ready task; the factory's own ends with its queue. */
  private switchedOn(projectId: string): boolean {
    const ids = getSetting<unknown>(this.db, AUTO_START_KEY);
    return Array.isArray(ids) && ids.includes(projectId);
  }

  private setSwitchedOn(projectId: string, on: boolean): void {
    if (this.switchedOn(projectId) === on) return;
    const ids = getSetting<string[]>(this.db, AUTO_START_KEY) ?? [];
    setSetting(this.db, AUTO_START_KEY, on ? [...ids, projectId] : ids.filter((id) => id !== projectId));
  }

  /** Whether ready tasks of the project start by themselves now, and whether they may at all. */
  autoStart(projectId: string): ProjectAutoStart {
    const available =
      effectiveFactorySettings(this.db, projectId).autoPickupReady && !isArchived(this.db, projectId);
    const enabled = available && this.autoChainProjects.has(projectId);
    return { enabled, available, notice: this.autoStartNotice(projectId, enabled, available) };
  }

  /** What a person has to know when the switch went off, or is on and nothing starts. */
  private autoStartNotice(projectId: string, enabled: boolean, available: boolean): AutoStartNotice | null {
    const refused = this.refusedStarts.get(projectId);
    // Tasks started together go on by themselves, whatever the switch says.
    const inList = refused !== undefined && this.startList.waiting(projectId).includes(refused.ticketId);
    if (!available && !inList) return null;
    if (!enabled && !inList) {
      const runId = getSetting<Record<string, string>>(this.db, CHAIN_STOPS_KEY)?.[projectId];
      const row = runId ? this.db.select().from(runs).where(eq(runs.id, runId)).get() : undefined;
      // Removed, or it goes on: what stopped the chain is no news any more.
      if (!row?.ticketId || row.state !== 'failed') return null;
      const ticket = this.find(row.ticketId);
      if (!ticket) return null;
      return {
        kind: 'failed',
        runId: row.id,
        key: ticket.key,
        message: this.runs.getRun(row.id).status.detail,
        signIn: this.signInPauses()[projectId] !== undefined,
      };
    }
    const until = this.dailyLimitUntil(projectId);
    if (until)
      return {
        kind: 'daily_limit',
        limit: projectLimits(this.db, projectId).perDay,
        until: until.toISOString(),
      };
    const ticket = refused && this.find(refused.ticketId);
    if (!refused || !ticket || (ticket.status !== 'ready' && ticket.status !== 'backlog')) return null;
    return { kind: 'cannot_start', ticketId: ticket.id, key: ticket.key, message: refused.message };
  }

  /** What a project may do by itself was changed: what waited for room or for tomorrow may start now. */
  limitsChanged(projectId: string): void {
    this.lookAgain(projectId, 0);
    this.goOnWithList(projectId);
  }

  /** A chaining project that could start nothing looks again by itself. */
  private lookAgain(projectId: string, delay: number): void {
    clearTimeout(this.nextLooks.get(projectId));
    this.nextLooks.delete(projectId);
    if (!this.autoChainProjects.has(projectId)) return;
    const look = async () => {
      this.nextLooks.delete(projectId);
      if (this.autoStart(projectId).enabled) await this.dispatchNextReadyTicket(projectId);
    };
    const timer = setTimeout(() => void look().catch(() => undefined), delay);
    timer.unref();
    this.nextLooks.set(projectId, timer);
  }

  /** The automatic start of a ready task was refused: the board says why, and it is tried again. */
  private startRefused(projectId: string, ticketId: string, error: unknown): void {
    const times = (this.refusedStarts.get(projectId)?.times ?? 0) + 1;
    this.refusedStarts.set(projectId, { ticketId, message: plainReason(error), times });
    this.lookAgain(projectId, REFUSED_LOOK_MS[Math.min(times, REFUSED_LOOK_MS.length) - 1]!);
  }

  /** The person's switch: on starts what is ready now and whatever becomes ready later. */
  async switchAutoStart(projectId: string, enabled: boolean): Promise<ProjectAutoStart> {
    this.project(projectId);
    if (!enabled) this.chainOff(projectId);
    else if (this.autoStart(projectId).available) {
      this.failedInARow.delete(projectId);
      this.chainOn(projectId);
      this.setSwitchedOn(projectId, true);
      this.refusedStarts.delete(projectId);
      const pass = this.dispatchNextReadyTicket(projectId).then(
        () => undefined,
        (error: unknown) => {
          // The switch is on all the same, and its notice says what is wrong.
          if (!this.refusedStarts.has(projectId)) throw error;
        },
      );
      pass.catch(() => undefined);
      let timer: NodeJS.Timeout | undefined;
      const longEnough = new Promise<void>((resolve) => {
        timer = setTimeout(resolve, SWITCH_WAIT_MS);
      });
      await Promise.race([pass, longEnough]).finally(() => clearTimeout(timer));
    }
    return this.autoStart(projectId);
  }

  /** An archived project is back: where its ready tasks started by themselves, they do again. */
  resumeAutoStart(projectId: string): void {
    if (!this.autoStart(projectId).enabled) return;
    void this.dispatchNextReadyTicket(projectId).catch(() => undefined);
  }

  /** A person made a task ready: it starts by itself where the switch is on. */
  madeReady(projectId: string): void {
    if (!this.switchedOn(projectId) || !this.autoStart(projectId).available) return;
    void this.dispatchNextReadyTicket(projectId).catch(() => undefined);
  }

  private saveActiveChains(): void {
    setSetting(this.db, ACTIVE_CHAINS_KEY, [...this.autoChainProjects]);
  }

  /**
   * After a core restart: runs again, in every project (a hand-started run's too, with the chain on
   * or off), the pipelines the restart cut off, then dispatches every project whose chain was on, so
   * the factory carries on without a person starting it.
   */
  async resumeChains(): Promise<void> {
    this.contenders.resume();
    this.keepWhatIsLeft();
    this.dueTimer = setInterval(() => void this.startDue().catch(() => undefined), DUE_LOOK_MS);
    this.dueTimer.unref();
    const known = new Set(
      this.db
        .select({ id: projects.id })
        .from(projects)
        .all()
        .map((p) => p.id),
    );
    // After an upgrade from a version that kept no pipeline marks (0.6.0 or earlier): a pass the
    // upgrade's restart cut off cannot be told from one that ended. Its ticket is held for a person
    // instead of being merged without its checks or left unseen; noted as done only once held.
    if (this.upgradeCandidates.length > 0) {
      this.holdUpgradeCandidates();
      setSetting(this.db, UPGRADE_HOLDS_KEY, 'done');
    }
    // Only passes that were due or going when core stopped: one that ended decided already (a run
    // that was no factory step stays in Review for its person, whatever the board shows now). Not as
    // `finalizing`: each pass decides as the cut-off one would have whether the run is a factory step.
    const cutOff = this.pendingPipelineRuns();
    for (const projectId of known) this.finalizeLeftoverReviews(projectId, { cutOff });
    this.resumeTicketlessPasses(cutOff);
    await this.closePlanningRuns();
    // A cut-off pass not taken up (its run is gone, or its ticket left Review) is dropped.
    for (const runId of cutOff.keys()) this.releasePipelinePending(runId);
    this.startList.resume();
    if (!getFactorySettings(this.db).autoPickupReady) return;
    const resumed: Promise<unknown>[] = [];
    for (const projectId of [...this.autoChainProjects]) {
      if (known.has(projectId)) resumed.push(this.dispatchNextReadyTicket(projectId).catch(() => undefined));
      else this.chainOff(projectId);
    }
    await Promise.all(resumed);
  }

  /**
   * The upgrade from a version that kept no pipeline marks (see UPGRADE_HOLDS_KEY): decided on the
   * first start of this version, by the marks not existing yet. That start takes the Review tickets
   * of chaining projects (with auto-merge or auto-Done on) whose latest run finished and whose pass
   * left no outcome: their checks may have been cut off by the upgrade's restart. They are stored, so
   * a start that never got to hold them leaves the same ones to the next start, whatever changed in
   * between. With none to hold, the upgrade is noted as done at once.
   */
  private takeUpgradeCandidates(): UpgradeCandidate[] {
    const state = getSetting<unknown>(this.db, UPGRADE_HOLDS_KEY);
    if (state === 'done') return [];
    const stored = (state as { pending?: unknown } | undefined)?.pending;
    if (Array.isArray(stored)) {
      const candidates = stored.filter(
        (c): c is UpgradeCandidate =>
          typeof (c as UpgradeCandidate | null)?.id === 'string' &&
          typeof (c as UpgradeCandidate).stateChangedAt === 'string',
      );
      // Nothing usable is left to hold: done, so no later start reads the list again.
      if (candidates.length === 0) setSetting(this.db, UPGRADE_HOLDS_KEY, 'done');
      return candidates;
    }
    if (getSetting<unknown>(this.db, PENDING_PIPELINES_KEY) !== undefined) {
      setSetting(this.db, UPGRADE_HOLDS_KEY, 'done');
      return [];
    }
    const candidates: UpgradeCandidate[] = [];
    for (const projectId of this.autoChainProjects) {
      const { mergeWhenChecksPass } = effectiveFactorySettings(this.db, projectId);
      // Without it, a pass that ended leaves its ticket in Review without an outcome too.
      if (!mergeWhenChecksPass) continue;
      let reviewTickets: Ticket[];
      try {
        reviewTickets = this.list(projectId).filter((t) => t.status === 'review');
      } catch {
        continue; // the project is gone
      }
      for (const reviewTicket of reviewTickets) {
        const run = this.runs.latestRunForTicket(reviewTicket.id);
        if (run && this.mayBeCutOff(run)) candidates.push({ id: run.id, stateChangedAt: run.stateChangedAt });
      }
    }
    setSetting(this.db, UPGRADE_HOLDS_KEY, candidates.length > 0 ? { pending: candidates } : 'done');
    return candidates;
  }

  /** A finished run whose pass left no outcome and that is not resolving a conflict. */
  private mayBeCutOff(run: Run): boolean {
    if (run.state !== 'done' || run.handedOffTo) return false;
    if (this.pipelineOutcome(run.id) !== null) return false;
    // A run still resolving its conflict is finished by its own pipeline when it stops again.
    return !(!run.endedAt && this.conflictLadder.requested(run.id));
  }

  /**
   * Holds each upgrade candidate still in that state, whatever its project's chain does meanwhile: a
   * `pipeline_interrupted` hold shows it on Home, and the agent's next stop runs its checks
   * again. One that worked or finished again since it was taken (its own pass decides) is not.
   */
  private holdUpgradeCandidates(): void {
    const marked = this.pendingPipelineRuns();
    for (const candidate of this.upgradeCandidates) {
      let run: Run;
      try {
        run = this.runs.getRun(candidate.id);
      } catch {
        continue; // removed meanwhile
      }
      if (run.stateChangedAt !== candidate.stateChangedAt) continue;
      const ticket = run.ticketId
        ? this.db.select().from(tickets).where(eq(tickets.id, run.ticketId)).get()
        : undefined;
      if (ticket?.status !== 'review' || this.runs.latestRunForTicket(ticket.id)?.id !== run.id) continue;
      if (this.passGoingOn(run.id) || marked.has(run.id)) continue;
      if (!this.mayBeCutOff(run)) continue;
      this.runs.note(run.id, 'pipeline_interrupted', {});
    }
  }

  /**
   * Cut-off passes of runs without a ticket (a run that only reads a tickets file, or one a
   * factory pipeline gates and merges): run again, `resumed`, like a ticket run's. One whose pass
   * decided already (held, or merged) is left as it is; each run at most once per process.
   */
  private resumeTicketlessPasses(cutOff: Map<string, PendingPipeline>): void {
    for (const [runId, mode] of cutOff) {
      let run: Run;
      try {
        run = this.runs.getRun(runId);
      } catch {
        continue; // removed meanwhile
      }
      if (
        run.ticketId ||
        run.state !== 'done' ||
        run.handedOffTo ||
        run.cancelled ||
        this.passGoingOn(run.id) ||
        this.resumedPipelines.has(run.id)
      )
        continue;
      if (!run.endedAt && this.conflictLadder.requested(run.id)) continue;
      const outcome = this.pipelineOutcome(run.id);
      if (outcome === 'merged') continue;
      if (outcome === 'held' && this.pendingFixRequest(run) === null) continue;
      this.resumedPipelines.add(run.id);
      this.completeRun(run, { finalizing: mode.finalizing, resumed: true });
    }
  }

  /**
   * Review tickets whose latest run finished and whose completion pipeline is still owed:
   * - `cutOff` (runs marked in {@link PENDING_PIPELINES_KEY}): a pass that a restart cut off (core went
   *   down mid-way, or inside the settle window). The pipeline runs again, `resumed`, so its gates
   *   apply instead of a merge behind them; one that merged but was cut off before Done moves there
   *   (when tickets move to Done by themselves).
   * - with `liftedHolds`: also a run whose review hold a person lifted since its pass (a dispatch
   *   runs its pipeline again, once per unblock).
   * A run whose pass ended without either is never re-judged: its pass decided (e.g. no factory
   * step, so it stays in Review for its person), whatever the board shows now. Each run at most once
   * per process (an unblock allows one more); the pipelines are not awaited, since a dispatch they
   * start waits for the one calling this.
   */
  private finalizeLeftoverReviews(
    projectId: string,
    {
      finalizing,
      cutOff,
      liftedHolds = false,
    }: { finalizing?: boolean; cutOff: Map<string, PendingPipeline>; liftedHolds?: boolean },
  ): void {
    for (const reviewTicket of this.list(projectId).filter((t) => t.status === 'review')) {
      const latestRun = this.runs.latestRunForTicket(reviewTicket.id);
      const wasCutOff = latestRun !== undefined && cutOff.has(latestRun.id);
      // A run whose own pipeline is still going (gates, merge) or waiting to settle is not left over.
      if (
        !latestRun ||
        latestRun.contender ||
        !(wasCutOff || (liftedHolds && reviewHoldLiftedIsCurrent(this.db, latestRun.id))) ||
        latestRun.state !== 'done' ||
        latestRun.handedOffTo ||
        // A person stopped it after it finished: a restart does not go on with it.
        (wasCutOff && latestRun.cancelled) ||
        this.passGoingOn(latestRun.id)
      ) {
        continue;
      }
      // A run still resolving its conflict is finished by its own pipeline when it stops again.
      if (!latestRun.endedAt && this.conflictLadder.requested(latestRun.id)) continue;
      const outcome = this.pipelineOutcome(latestRun.id);
      // A gate left it here for a person (secret guard, build gate, a merge that failed): not
      // leftover work, and not a merge to retry on every dispatch. Unless the restart cut the pass off
      // between a gate's hold and its request to the agent: the resumed pass sends it.
      if (outcome === 'held' && !(wasCutOff && this.pendingFixRequest(latestRun) !== null)) continue;
      if (outcome === 'merged') {
        // Merged, but the move to Done was cut off.
        try {
          this.moveToTop(reviewTicket.id, 'done');
        } catch {
          // ignore
        }
        continue;
      }
      if (this.resumedPipelines.has(latestRun.id)) continue;
      this.resumedPipelines.add(latestRun.id);
      // A resumed pass runs in the mode it was cut off in (a dispatch's rerun after an unblock is `finalizing`).
      this.completeRun(latestRun, {
        finalizing: finalizing || cutOff.get(latestRun.id)?.finalizing === true,
        resumed: wasCutOff,
      });
    }
  }

  /** Tells the project's viewers that an agent file was ignored, and why. */
  noticeProject(projectId: string, rejection: AgentFileRejection): void {
    this.emit('notice', {
      kind: 'agent_file_rejected',
      projectId,
      ...rejection,
      at: new Date().toISOString(),
    });
  }

  factorySettings(): FactorySettings {
    return getFactorySettings(this.db);
  }

  isAutoChainActive(projectId: string): boolean {
    return this.autoChainProjects.has(projectId);
  }

  /** Drops what is kept per project outside its rows (its ticket number sequence) once it is deleted. */
  forgetProject(projectId: string): void {
    this.chainOff(projectId);
    this.db
      .delete(settings)
      .where(eq(settings.key, ticketSeqKey(projectId)))
      .run();
  }

  setAutoChain(projectId: string, enabled: boolean): void {
    if (enabled) this.chainOn(projectId);
    else this.chainOff(projectId);
  }

  /** The `[Factory]` ticket for a request (ready, not started); the project wizard creates it. */
  createFactoryTicket(
    projectId: string,
    prompt: string,
    opts: {
      autoDispatch?: boolean;
      attachmentContext?: string;
      leadPersona?: AgentPersona;
      body?: string;
    } = {},
  ): Ticket {
    return this.create(projectId, {
      title: factoryTicketTitle(prompt),
      body:
        opts.body ??
        buildFactoryOrchestratorPrompt(
          prompt,
          opts.autoDispatch ?? true,
          opts.attachmentContext ?? '',
          projectLimits(this.db, projectId).sameTime,
        ),
      persona: opts.leadPersona ?? 'product_owner',
      priority: 3,
      status: 'ready',
    });
  }

  /**
   * Whether the run was already asked to fix this check (the autoFix note survives restarts). The
   * build gate's note names no check; neither did the worktree.yml and worktree-commands ones before
   * 0.5.0, so those are told apart by their text (worktreeCheckOf).
   */
  /**
   * The PO nudge noted in the run's current turn (after its latest switch to `done`), and whether a
   * prompt reached the agent after it; null when this turn has none.
   */
  private nudgeOfThisTurn(runId: string): { delivered: boolean } | null {
    const events = this.eventsOfThisTurn(runId, ['auto_nudged']);
    const nudged = events.find(
      (e) =>
        e.type === 'auto_nudged' && (e.payload as { reason?: string } | null)?.reason === 'no_ticket_drafts',
    );
    if (!nudged) return null;
    return { delivered: events.some((e) => e.id > nudged.id && PROMPT_DELIVERED.includes(e.type)) };
  }

  /**
   * The agent's latest turn of the run: the id of its latest switch to `working` or `done`. A pass is
   * for the turn current when it was asked for; a newer one means the agent worked again since. A
   * switch to another state (a relaunched CLI waiting at its prompt, a quota wait) is no new work.
   */
  private turnOf(runId: string): number | undefined {
    return this.db
      .select({ id: runEvents.id })
      .from(runEvents)
      .where(and(eq(runEvents.runId, runId), inArray(runEvents.state, ['working', 'done'])))
      .orderBy(desc(runEvents.id))
      .limit(1)
      .get()?.id;
  }

  /** Whether `turn` (a pass's) is still the agent's latest turn of the run (see turnOf). */
  private turnIsCurrent(runId: string, turn: number | undefined): boolean {
    return this.turnOf(runId) === turn;
  }

  /**
   * The run's notes of `types` in its current turn (after its latest switch to `done`), with the
   * events by which a prompt reached the agent (PROMPT_DELIVERED), oldest first.
   */
  private eventsOfThisTurn(
    runId: string,
    types: readonly string[],
  ): Array<{ id: number; type: string; payload: unknown }> {
    return this.db
      .select({ id: runEvents.id, type: runEvents.type, payload: runEvents.payload })
      .from(runEvents)
      .where(
        and(
          eq(runEvents.runId, runId),
          gt(runEvents.id, latestDoneEventId(this.db, runId) ?? 0),
          inArray(runEvents.type, [...types, ...PROMPT_DELIVERED]),
        ),
      )
      .orderBy(asc(runEvents.id))
      .all();
  }

  /**
   * The request for the agent's fix that the run's current turn (after its latest `done`) noted but
   * never sent: its newest hold is a gate's fix request (or the completion nudge) and no prompt
   * reached the agent after it. Null otherwise. A note written before the request was stored with it
   * gets it rebuilt from the note. A request is sent at least once: a crash between typing it and
   * recording `prompt_sent` leaves it looking unsent, and the resumed pass types it again.
   */
  private pendingFixRequest(run: Run): PendingFixRequest | null {
    const events = this.eventsOfThisTurn(run.id, HOLD_EVENTS);
    const hold = events.findLast((e) => HOLD_EVENTS.includes(e.type));
    if (!hold || events.some((e) => e.id > hold.id && PROMPT_DELIVERED.includes(e.type))) return null;
    if (hold.type === 'completion_nudged') return { type: hold.type, note: {}, request: COMPLETION_NUDGE };
    if (!FIX_REQUEST_HOLDS.includes(hold.type) || !isAutoFixHold(hold.payload)) return null;
    const { autoFix: _autoFix, request, ...note } = hold.payload as Record<string, unknown>;
    const text =
      typeof request === 'string' && request !== '' ? request : this.rebuiltFixRequest(run, hold.type, note);
    return text === null ? null : { type: hold.type, note, request: text };
  }

  /** The request of a fix-request hold noted without it (before 0.6.1), from what the note kept. */
  private rebuiltFixRequest(run: Run, type: string, note: Record<string, unknown>): string | null {
    const field = (key: string) => (typeof note[key] === 'string' && note[key] !== '' ? note[key] : null);
    if (type === 'critic_blocked' || type === 'secret_guard_blocked' || type === 'slop_guard_blocked') {
      const text = field(type === 'critic_blocked' ? 'followUpPrompt' : 'autoFixPrompt');
      return text === null ? null : `${text}${this.completionReminder(run, '\n\n')}`;
    }
    if (type !== 'build_gate_failed') return null;
    const text = buildGateRequest(fixCheckOf(note), field('output') ?? '');
    return `${text}${this.completionReminder(run, ' ')}`;
  }

  /**
   * Holds the run for the agent's fix and asks for it: the hold is noted first, with the whole
   * request (should a restart cut the pass off before it went out, the resumed pass sends it), so an
   * undelivered request never lets a later dispatch merge. Should it not arrive, the hold is noted
   * again for a person (`autoFix: false`). Whether it arrived.
   */
  private async requestFix(
    run: Run,
    type: string,
    note: Record<string, unknown>,
    request: string,
  ): Promise<boolean> {
    this.runs.note(run.id, type, { autoFix: true, ...note, request: storedRequest(request) });
    return this.sendFixRequest(run, { type, note, request });
  }

  /** Sends a fix request; should it not arrive, notes the hold again for a person. Whether it arrived. */
  private sendFixRequest(run: Run, { type, note, request }: PendingFixRequest): Promise<boolean> {
    return this.runs.prompt(run.id, request, { automatic: true }).then(
      () => true,
      () => {
        if (type === 'completion_nudged') this.runs.note(run.id, 'completion_missing', {});
        else this.runs.note(run.id, type, { autoFix: false, ...note });
        return false;
      },
    );
  }

  /**
   * The pass a restart cut off between a gate's hold and its request: everything before was done,
   * so the request is sent now, as that pass would have. Undelivered, the hold is a person's, and a
   * worktree config check hands it over as its own pass does.
   */
  private async resumeFixRequest(run: Run, pending: PendingFixRequest): Promise<void> {
    if (await this.sendFixRequest(run, pending)) return;
    if (pending.type === 'build_gate_failed' && fixCheckOf(pending.note) !== 'build') {
      await this.closeAndGoOn(run);
    }
  }

  /** A hold for a person: the run's session is closed (it stays resumable) and the chain goes on. */
  private async closeAndGoOn(run: Run): Promise<void> {
    if (!run.endedAt) await this.runs.closeHeldSession(run.id).catch(() => undefined);
    await this.goOn(run);
  }

  /** Starts what waits after this run, when the project works through its queue. */
  private async goOn(run: Run): Promise<void> {
    if (
      this.autoChainProjects.has(run.projectId) &&
      effectiveFactorySettings(this.db, run.projectId).autoPickupReady
    ) {
      await this.dispatchNextReadyTicket(run.projectId).catch(() => undefined);
    }
  }

  /**
   * A task from the New task box: one ticket for one agent, or (`plan`) a product owner's ticket that
   * writes `.emberline/new-tickets.json` for the tasks it splits the request into. Saved to the
   * Backlog, or started; a start the settings refuse leaves nothing behind.
   */
  async createTask(
    projectId: string,
    input: CreateTaskBody,
    /** Plans the request across this group; its tasks wait for a person's yes. */
    groupId?: string,
  ): Promise<CreateTaskResponse> {
    const projectRow = this.project(projectId);
    const body = CreateTaskBodySchema.parse(
      groupId
        ? { ...input, plan: true, autoStart: false, persona: 'product_owner', testAccount: null }
        : input,
    );
    if (body.agent) this.runs.refuseUnknownModel({ agent: body.agent, model: body.model });
    assertTestAccountChoice(this.db, projectId, body.testAccount);
    if (body.startAt) body.start = false;
    const persona = body.persona ?? (body.plan ? 'product_owner' : 'coder');
    const names = body.attachments.map((a) => a.name);
    const { title, text } = splitTaskPrompt(body.prompt, names);
    // A picked agent is the ticket's route tag, so a later start follows it too; it replaces a tag in the text.
    const routed = (raw: string) =>
      body.agent ? withRouteTag(raw, { agent: body.agent, model: body.model }) : raw;
    const ticketBody = (files: string) =>
      routed(
        groupId
          ? buildGroupPlanPrompt(body.prompt || text, files)
          : body.plan
            ? buildFactoryOrchestratorPrompt(
                body.prompt || text,
                body.autoStart,
                files,
                projectLimits(this.db, projectId).sameTime,
              )
            : [text, files].filter(Boolean).join('\n\n'),
      );
    if (body.start) {
      const tag = routingTag(`${title}\n${ticketBody('')}`);
      this.runs.assertStartable({
        projectId,
        prompt: body.prompt || title,
        permissionMode: body.permissionMode,
        persona,
        ...(tag ? { agent: tag.agent, model: tag.model as AgentModelId } : {}),
      });
    }
    const files = await persistTaskAttachments(projectRow.path, body.attachments);
    const before = body.plan ? [] : body.dependsOn;
    const ticket = this.db.transaction(() => {
      const made = this.create(projectId, {
        title: body.plan ? `Plan: ${title}`.slice(0, 200) : title,
        body: ticketBody(files),
        persona,
        permissionMode: body.permissionMode,
        testAccount: body.testAccount,
        startAt: body.startAt,
        labels: body.plan ? [] : body.labels,
        ...(body.plan ? { priority: 3 } : body.priority === undefined ? {} : { priority: body.priority }),
      });
      if (before.length > 0) replaceDependencies(this.db, made, before);
      return made;
    });
    if (groupId) addPlan(this.db, ticket.id, groupId);
    if (before.length > 0) {
      this.publishTickets([ticket.id]);
      const waiting = this.get(ticket.id);
      if (body.start && waiting.blockedBy.length > 0) {
        await this.startTogether(projectId, [ticket.id]);
        return { ticket: this.get(ticket.id), run: null, startError: null };
      }
    }
    if (!body.start) return { ticket: this.get(ticket.id), run: null, startError: null };
    if (body.plan && body.autoStart) this.chainOn(projectId);
    try {
      const started = await this.start(
        ticket.id,
        { permissionMode: body.permissionMode, persona },
        { byPerson: true },
      );
      return { ...started, startError: null };
    } catch (error) {
      // The task is kept: starting it again must not need typing it again.
      return { ticket: this.get(ticket.id), run: null, startError: (error as Error).message };
    }
  }

  /**
   * Tasks a person said yes to together, in an order that works: those that wait for none start now, and
   * the others by themselves once what they wait for is merged. Nothing else in their projects starts.
   * `made` runs with the tasks, so either all of it is stored or nothing. `problems`: the first reason
   * in each project why a task could not start.
   */
  async startInOrder(
    tasks: readonly {
      id: string;
      /** One of a group's, when there are several: a task can wait for one in another project. */
      projectId: string;
      title: string;
      body: string;
      persona: AgentPersona;
      after: string[];
      /** Tasks that exist already; one that is done or gone by now is nothing to wait for. */
      waitsFor?: readonly { id: string }[];
      /** The agent and model the person named; without one, the persona's. */
      route?: AssistantRoute;
      attachments: readonly FactoryAttachmentInput[];
    }[],
    made: (ticketIds: string[]) => void,
  ): Promise<{ ticketIds: string[]; problems: Map<string, string> }> {
    const projectIds = [...new Set(tasks.map((task) => task.projectId))];
    for (const { projectId, title, body, persona, route } of tasks)
      try {
        this.runs.assertStartable({
          projectId,
          prompt: `${title}\n${body}`,
          permissionMode: 'auto',
          persona,
          ...route,
        });
      } catch (error) {
        if (projectIds.length === 1) throw error;
        throw conflict(
          `Could not start in ${this.project(projectId).name}: ${(error as Error).message}`,
          'group_cannot_start',
        );
      }
    const files = new Map<string, string>();
    for (const { id, projectId, attachments } of tasks)
      files.set(id, await persistTaskAttachments(this.project(projectId).path, attachments));
    const ids = new Map<string, string>();
    const waiting = new Set<string>();
    const open = new Set(
      [...new Set(projectIds.flatMap((id) => relatedProjectIds(this.db, id)))]
        .flatMap((id) => this.list(id))
        .filter((ticket) => ticket.status !== 'done')
        .map((ticket) => ticket.id),
    );
    this.db.transaction(() => {
      for (const { id, projectId, title, body: words, persona, after, waitsFor = [], route } of tasks) {
        const text = [words, files.get(id)].filter(Boolean).join('\n\n');
        const body = route ? withRouteTag(text, route) : text;
        const ticket = this.create(projectId, { title, body, persona, status: 'ready' });
        ids.set(id, ticket.id);
        const before = [
          ...after.map((x) => ids.get(x)!),
          ...waitsFor.map((x) => x.id).filter((x) => open.has(x)),
        ];
        if (before.length === 0) continue;
        replaceDependencies(this.db, ticket, before);
        waiting.add(id);
      }
      made([...ids.values()]);
    });
    const ticketIds = [...ids.values()];
    this.publishTickets(ticketIds);
    const problems = new Map<string, string>();
    for (const { id, projectId } of tasks) {
      if (waiting.has(id)) continue;
      // As it is now: a person may have postponed, moved or deleted it while the ones before it started.
      const now = this.find(ids.get(id)!);
      if (now?.status !== 'ready' || now.startAt !== null) continue;
      const problem = await this.startAgreed(now.id);
      if (problem && !problems.has(projectId)) problems.set(projectId, problem);
    }
    return { ticketIds, problems };
  }

  /** Throws when no agent could start on a task of the project now. */
  assertMayStart(projectId: string): void {
    this.runs.assertStartable({ projectId, prompt: 'A task', permissionMode: 'auto', persona: 'coder' });
  }

  /**
   * Tasks a person told to start, however many: those that fit start now, and the others by themselves
   * when there is room. The project's switch for ready tasks stays as it is.
   */
  async startTogether(projectId: string, ids: readonly string[]): Promise<void> {
    const mine = ids.filter((id) => this.row(id).status === 'backlog' || this.row(id).status === 'ready');
    for (const id of mine) if (this.row(id).status === 'backlog') this.update(id, { status: 'ready' });
    this.startList.add(projectId, mine);
    await this.startList.goOn(projectId);
  }

  /** Tasks whose time has come. What keeps one from starting now does not cost it its start. */
  async startDue(now = new Date()): Promise<void> {
    const due = this.db.select().from(tickets).where(lte(tickets.startAt, now)).all();
    const projectIds = new Set<string>();
    for (const row of due) {
      // It starts once the project is back.
      if (this.project(row.projectId).archivedAt) continue;
      // All are on the lasting list before the first one starts, and each is there before its time goes:
      // neither a restart nor a task deleted meanwhile costs one its start.
      if (row.status === 'backlog') this.update(row.id, { status: 'ready' });
      if (row.status === 'backlog' || row.status === 'ready') this.startList.add(row.projectId, [row.id]);
      this.publish(
        this.db.update(tickets).set({ startAt: null }).where(eq(tickets.id, row.id)).returning().get(),
      );
      projectIds.add(row.projectId);
    }
    for (const projectId of projectIds)
      // The list keeps it and tries again, and the board says why it did not start.
      await this.startList.goOn(projectId).catch(() => undefined);
  }

  /** The tasks of {@link startTogether} that wait for their turn. */
  waitingToStart(projectId: string): string[] {
    return this.startList.waiting(projectId);
  }

  /** Those that wait go back to the Backlog; what an agent works on already goes on. */
  leaveUnstarted(projectId: string, ids: readonly string[]): void {
    const left = this.startList.waiting(projectId).filter((id) => ids.includes(id));
    this.startList.remove(projectId, left);
    for (const id of left)
      if (!this.startingTickets.has(id) && !this.runs.activeRunForTicket(id))
        this.update(id, { status: 'backlog' });
  }

  private goOnWithList(projectId: string): void {
    void this.startList.goOn(projectId).catch(() => undefined);
  }

  /** Starts a task of a request the person said yes to; the reason when it cannot start. */
  private async startAgreed(id: string): Promise<string | null> {
    // The project starts ready tasks by itself, or whoever follows the request was faster.
    const begun = () => this.startingTickets.has(id) || this.runs.latestRunForTicket(id) !== undefined;
    if (begun()) return null;
    try {
      await this.start(id, { permissionMode: 'auto', persona: this.get(id).persona }, { byPerson: true });
      return null;
    } catch (error) {
      return begun() ? null : (error as Error).message;
    }
  }

  /**
   * The next step of such a request: starts the task when it is its turn and it never ran. Null: it
   * started, or it still waits, also for the time a person set.
   */
  async startWhenDue(id: string): Promise<string | null> {
    const ticket = this.get(id);
    const itsTurn = ticket.status === 'ready' && ticket.blockedBy.length === 0 && !ticket.waitingOn;
    return itsTurn && ticket.startAt === null ? this.startAgreed(id) : null;
  }

  /** A new check takes the place of one that found problems: what waited for that one waits for it. */
  replaceCheck(id: string, nextId: string): void {
    const related = relatedProjectIds(this.db, this.row(nextId).projectId);
    for (const waiting of dependentIds(this.db, id)) {
      if (waiting === nextId) continue;
      const ticket = this.get(waiting);
      if (ticket.status !== 'done' && related.includes(ticket.projectId))
        replaceDependencies(this.db, ticket, [...ticket.dependsOn, nextId]);
    }
    if (this.row(id).status !== 'done') this.update(id, { status: 'done' });
  }

  /** One feature planned across a group, by an agent in the project that knows most of it. */
  createGroupPlan(groupId: string, input: CreateTaskBody): Promise<CreateTaskResponse> {
    return this.createTask(planningProject(this.db, getGroup(this.db, groupId)), input, groupId);
  }

  /** The group's plans that wait for their agent or for the person. */
  groupPlans(groupId: string): GroupPlan[] {
    return openPlans(this.db, groupId, (ticketId) => this.planState(ticketId));
  }

  private planState(ticketId: string): { runId: string | null; status: 'saved' | 'planning' | 'stopped' } {
    const run = this.runs.latestRunForTicket(ticketId);
    if (!run) return { runId: null, status: this.startingTickets.has(ticketId) ? 'planning' : 'saved' };
    const working = !['done', 'failed'].includes(run.state) || this.passGoingOn(run.id);
    return { runId: run.id, status: working ? 'planning' : 'stopped' };
  }

  private openPlan(groupId: string, ticketId: string): GroupPlan {
    const plan = this.groupPlans(groupId).find((p) => p.ticketId === ticketId);
    if (!plan) throw conflict('This plan is not open any more.', 'plan_closed');
    return plan;
  }

  /** Ends the planning task: its agent's session closes and it goes to Done. */
  private async closePlan(plan: GroupPlan, decision: 'added' | 'dismissed'): Promise<void> {
    decidePlan(this.db, plan.ticketId, decision);
    if (plan.runId) {
      this.runs.note(plan.runId, 'group_plan_decided', { decision });
      await this.runs.closeHeldSession(plan.runId).catch(() => undefined);
    }
    if (this.row(plan.ticketId).status !== 'done') this.moveToTop(plan.ticketId, 'done');
  }

  async dismissGroupPlan(groupId: string, ticketId: string): Promise<void> {
    const plan = this.openPlan(groupId, ticketId);
    if (plan.status === 'planning')
      throw conflict('The agent still works on this plan. Stop its run first.', 'plan_in_progress');
    await this.closePlan(plan, 'dismissed');
  }

  /** The person's yes: the plan's tasks go on the boards of their projects, each waiting for the ones it needs. */
  async addGroupPlan(groupId: string, ticketId: string, input: AddGroupPlanBody): Promise<Ticket[]> {
    const plan = this.openPlan(groupId, ticketId);
    if (plan.status !== 'proposed')
      throw conflict('The agent still works on this plan. Wait until it is done.', 'plan_in_progress');
    const known = new Set(plan.tasks.map((task) => task.id));
    const wanted = new Set(input.taskIds ?? known);
    if ([...wanted].some((id) => !known.has(id)))
      throw conflict('The plan has changed. Look at it again before you add its tasks.', 'plan_changed');
    const tasks = chosenTasks(plan.tasks, wanted);
    const members = new Set(getGroup(this.db, groupId).projects.map((p) => p.projectId));
    const projectIds = [...new Set(tasks.map((task) => task.projectId))];
    if (projectIds.some((id) => !members.has(id)))
      throw conflict(
        'A project of this plan is not in the group any more. Leave its tasks out, or ask for changes.',
        'plan_project_left',
      );
    const manual = projectIds.filter((id) => !this.autoStart(id).available);
    if (input.start && manual.length > 0)
      throw conflict(
        `Tasks do not start by themselves in ${manual.map((id) => this.project(id).name).join(', ')}. Add the tasks to the boards and start them there.`,
        'plan_cannot_start',
      );

    const depth = this.row(ticketId).depth + 1;
    const made = new Map<string, Ticket>();
    // All or none: a plan of which half is on the boards could not be added again.
    this.db.transaction(() => {
      for (const task of tasks)
        made.set(
          task.id,
          this.create(
            task.projectId,
            {
              title: task.title,
              body: task.body,
              persona: task.persona,
              priority: task.priority,
              status: input.start ? 'ready' : 'backlog',
            },
            depth,
          ),
        );
      const there = new Set(plan.waitsFor.filter((x) => members.has(x.projectId)).map((x) => x.id));
      for (const task of tasks) {
        const needs = [
          ...task.after.map((id) => made.get(id)!.id),
          ...task.waitsFor.filter((id) => there.has(id)),
        ];
        if (needs.length > 0) replaceDependencies(this.db, made.get(task.id)!, needs);
      }
      decidePlan(this.db, ticketId, 'added');
    });
    const ids = [...made.values()].map((ticket) => ticket.id);
    this.publishTickets(ids);
    this.emit('planAdded', ticketId, ids);
    await this.closePlan(plan, 'added');
    if (input.start) {
      for (const projectId of projectIds) this.chainOn(projectId);
      for (const projectId of projectIds) void this.dispatchNextReadyTicket(projectId).catch(() => undefined);
    }
    return ids.map((id) => this.get(id));
  }

  /**
   * The end of a turn of an agent that plans across a group: what it wrote is kept as a proposal and
   * waits for a person. Without a plan it is asked once, with the reason; then it waits for a person.
   */
  private async settleGroupPlan(
    run: Run,
    plan: NonNullable<ReturnType<typeof planOf>>,
    stale: () => boolean,
  ) {
    const project = this.project(run.projectId);
    const workspace = run.worktreePath ?? project.path;
    let problem: string | null = null;
    const files = await ingestAgentTicketsFiles(
      workspace,
      {
        onRejected: (rejection) => {
          problem = rejection.issue;
        },
        isInherited: async (relPath, raw) =>
          committedWithContent(
            workspace,
            run.worktreePath && run.worktreePath !== project.path
              ? await runBranchBase(
                  workspace,
                  (await mainWorkspaceBranch(project.path)) ?? project.defaultBranch,
                )
              : 'HEAD',
            relPath,
            raw,
          ),
        proceed: () => !stale(),
      },
      GroupPlanFile,
    );
    if (stale()) return;
    const ready = async (tasks: number) => {
      this.runs.note(run.id, 'group_plan_ready', { tasks });
      await this.closeAndGoOn(run);
    };
    const file = files.at(-1);
    let group: ProjectGroup | undefined;
    try {
      if (plan.groupId) group = getGroup(this.db, plan.groupId);
    } catch {
      // deleted meanwhile
    }
    if (!group) {
      this.runs.note(run.id, 'group_plan_missing', { groupGone: true });
      return this.closeAndGoOn(run);
    }
    if (file) {
      const read = readPlan(this.db, group, file.tickets);
      if (read.tasks.length > 0) {
        proposePlan(this.db, plan.ticketId, read.tasks);
        if (read.dropped.length > 0)
          this.runs.note(run.id, 'group_plan_adjusted', { message: read.dropped.join('; ').slice(0, 2000) });
        return ready(read.tasks.length);
      }
      problem = read.problem ?? 'every task in it exists already';
    }
    // Only an answer in words: what it proposed before still stands, and so does the person's decision.
    if (!problem && plan.decision) return this.closePlanAgain(run, plan.ticketId);
    if (!problem && plan.tasks?.length) return ready(plan.tasks.length);
    const why = problem ? { problem } : {};
    const asked = latestHold(this.db, run.id);
    if (
      !(asked?.type === 'group_plan_missing' && isAutoFixHold(asked.payload)) &&
      (!run.endedAt || run.resumable)
    ) {
      await this.requestFix(
        run,
        'group_plan_missing',
        why,
        `${problem ? `Emberline could not use your plan: ${problem}.` : 'There is no plan yet.'} Do not ask questions: choose the simplest way that fits the projects. Write \`.emberline/new-tickets.json\` now as your task describes, with every task, then stop.`,
      );
      return;
    }
    this.runs.note(run.id, 'group_plan_missing', why);
    await this.closeAndGoOn(run);
  }

  /** The agent of a plan that is decided on answered something: its task is done again. */
  private async closePlanAgain(run: Run, ticketId: string): Promise<void> {
    this.runs.note(run.id, 'group_plan_decided', {});
    await this.closeAndGoOn(run);
    this.moveToTop(ticketId, 'done');
  }

  /**
   * Starts the run that looks for ideas or writes the plan of `projectId`, one at a time,
   * WITHOUT creating a Kanban ticket or triggering `.emberline/new-tickets.json` creation.
   */
  async startBrainstormRun(
    projectId: string,
    opts: { prompt: string; persona?: AgentPersona },
  ): Promise<Run> {
    this.project(projectId);
    const existing = this.runs
      .titled('[Brainstorm]')
      .find((r) => r.projectId === projectId && !r.endedAt && r.state !== 'done' && r.state !== 'failed');
    if (existing) {
      // The same request again, such as a second click.
      if (existing.prompt === opts.prompt) return existing;
      throw conflict(
        'An agent is already working on the plan or its ideas. Ask again once it is done.',
        'planning',
      );
    }

    return this.scheduler.submit(
      {
        projectId,
        persona: opts.persona ?? 'product_owner',
        model: 'fable',
        prompt: opts.prompt,
        permissionMode: 'auto',
      },
      {
        title: '[Brainstorm] Feature & Roadmap Ideation',
      },
    );
  }

  /**
   * Creates 1..N specialist tickets delegated through `POST /api/projects/:id/delegate-tickets`,
   * orders them like an ingested drafts file (refs/dependsOn, else the default tiers) and
   * optionally starts the dependency-aware dispatch.
   */
  async createDelegatedTickets(projectId: string, payload: AgentCreateTicketsPayload): Promise<Ticket[]> {
    this.project(projectId);
    const parsed = AgentCreateTicketsPayloadSchema.parse(payload);
    const created: { draft: (typeof parsed.tickets)[number]; ticket: Ticket }[] = [];
    // All or none: whoever sees an error may send them all again.
    this.db.transaction(() => {
      for (const draft of parsed.tickets)
        created.push({
          draft,
          ticket: this.create(projectId, {
            title: draft.title,
            body: bodyWithRoute(draft),
            persona: draft.persona,
            priority: draft.priority,
            status: 'ready',
          }),
        });
    });
    // No run to note the outcome on: the response's dependsOn/blockedBy show it.
    this.applyDraftDependencies(null, projectId, created);
    if (parsed.autoDispatch && created.length > 0) {
      this.chainOn(projectId);
      await this.dispatchNextReadyTicket(projectId);
    }
    return created.map(({ ticket }) => this.find(ticket.id) ?? ticket);
  }

  /**
   * Starts every unblocked `ready` (then `backlog`, when `autoPickupBacklog` is enabled) ticket of
   * `projectId`, highest priority first, until the project has its `sameTime` limit of
   * ticket runs active. Returns what it started (empty when nothing).
   *
   * Internal option: `only` limits the candidates to those tickets and skips finalizing Review
   * tickets; `chain: false` leaves the project's auto-chain as it is (a person's board change must
   * not turn the factory on).
   */
  dispatchNextReadyTicket(
    projectId: string,
    opts: DispatchOptions = {},
  ): Promise<{ ticket: Ticket; run: Run }[]> {
    // Check-then-start spans several awaits; two completions (or a click) must not both dispatch.
    return this.dispatchLock.run(projectId, () => this.dispatchNextReadyTicketUnlocked(projectId, opts));
  }

  /**
   * `ticketIds` may have just lost their last blocker: each starts in its own project (another one of
   * the group perhaps). A chaining project dispatches its queue, any other starts only those tickets, as there is room.
   */
  private dispatchUnblocked(ticketIds: string[]): void {
    if (ticketIds.length === 0 || !getFactorySettings(this.db).autoPickupReady) return;
    const rows = this.db
      .select({ id: tickets.id, projectId: tickets.projectId })
      .from(tickets)
      .where(inArray(tickets.id, ticketIds))
      .all();
    for (const projectId of new Set(rows.map((r) => r.projectId)))
      this.dispatchIn(
        projectId,
        rows.filter((r) => r.projectId === projectId).map((r) => r.id),
      );
  }

  private dispatchIn(projectId: string, ticketIds: string[]): void {
    if (this.autoChainProjects.has(projectId)) {
      void this.dispatchNextReadyTicket(projectId).catch(() => undefined);
      return;
    }
    const { autoPickupBacklog } = getFactorySettings(this.db);
    const free = ticketIds.flatMap((id) => {
      const ticket = this.find(id);
      if (!ticket || ticket.blockedBy.length > 0 || ticket.external?.triage || ticket.startAt) return [];
      if (ticket.status === 'ready') return [id];
      if (ticket.status !== 'backlog' || !autoPickupBacklog || ticketMergeUndone(this.db, id)) return [];
      this.update(id, { status: 'ready' });
      return [id];
    });
    // Those that do not fit now start when there is room, also after a restart.
    this.startList.addFreed(projectId, free);
    this.goOnWithList(projectId);
  }

  /** The tickets of other projects that waited for the run's. */
  private dependentsElsewhere(run: { ticketId: string | null; projectId: string }): string[] {
    if (!run.ticketId) return [];
    return this.db
      .select({ id: tickets.id })
      .from(tickets)
      .where(
        and(inArray(tickets.id, dependentIds(this.db, run.ticketId)), ne(tickets.projectId, run.projectId)),
      )
      .all()
      .map((r) => r.id);
  }

  /** Active runs working on one of the project's tickets; ticket-less runs never count. */
  private busyTicketRuns(projectId: string): number {
    const { working, waiting } = this.ticketRuns(projectId);
    return working + waiting;
  }

  /** The same, apart: those that wait for the monthly cost limit leave their place to other work. */
  private ticketRuns(projectId: string): { working: number; waiting: number } {
    const rows = this.db
      .select()
      .from(runs)
      .where(
        and(
          eq(runs.projectId, projectId),
          isNotNull(runs.ticketId),
          isNull(runs.handedOffTo),
          inArray(runs.state, [...ACTIVE_RUN_STATES]),
          onKnownAgent(),
        ),
      )
      .all();
    const waiting = rows.filter(
      (row) =>
        (row.state === 'queued' || row.state === 'rate_limited') &&
        waitsForCosts(this.db, currentRoute(row), projectId) !== null,
    ).length;
    return { working: rows.length - waiting, waiting };
  }

  /** Whether a run of the task would only wait for the monthly cost limit. */
  private wouldWaitForCosts(ticket: Ticket): boolean {
    if (!costHold(this.db, ticket.projectId) || projectIsLocalOnly(this.db, ticket.projectId)) return false;
    const chain = resolveRunRoutes(
      this.db,
      ticket.persona,
      routingTag(ticket.body ?? '') ?? {},
      ticket.projectId,
    );
    const routes = getQuotaPolicy(this.db).newRuns === 'fallback' ? chain : chain.slice(0, 1);
    return routes.every((route) => waitsForCosts(this.db, route, ticket.projectId) !== null);
  }

  private async dispatchNextReadyTicketUnlocked(
    projectId: string,
    { only, chain = true }: DispatchOptions,
  ): Promise<{ ticket: Ticket; run: Run }[]> {
    const fSettings = getFactorySettings(this.db);
    const { sameTime: max, perDay } = projectLimits(this.db, projectId);
    /** Work that would wait for the cost limit has as many places of its own. */
    const full = () => {
      const { working, waiting } = this.ticketRuns(projectId);
      return { working: working >= max, waiting: costHold(this.db, projectId) === null || waiting >= max };
    };
    const before = full();
    if (before.working && before.waiting) return [];

    if (this.project(projectId).archivedAt) return []; // 404 for an unknown project

    // S16: a daily run budget per project stops an auto-chaining factory from draining the quota.
    // The chain waits for it and goes on by itself.
    if (this.dailyBudgetExhausted(projectId, perDay)) {
      this.lookAgain(projectId, LIMIT_LOOK_MS);
      return [];
    }

    // Finalize any tickets left in 'review' with a completed run (e.g. if core restarted mid-pipeline)
    if (!only && effectiveFactorySettings(this.db, projectId).mergeWhenChecksPass) {
      this.finalizeLeftoverReviews(projectId, {
        finalizing: true,
        cutOff: this.pendingPipelineRuns(),
        liftedHolds: true,
      });
    }

    // Read after the finalization above: tickets it moved to Done may unblock others.
    // An untrusted issue import waits for a person (external.triage); no automatic path starts it.
    // One with a time of its own waits for that time (see startDue).
    const allTickets = this.list(projectId).filter(
      (t) => (!only || only.has(t.id)) && !t.external?.triage && t.startAt === null,
    );
    const byPriority = (a: Ticket, b: Ticket) => b.priority - a.priority || a.position - b.position;
    const queue = [
      ...allTickets.filter((t) => t.status === 'ready').sort(byPriority),
      ...(fSettings.autoPickupBacklog
        ? allTickets
            // A person took its work out again: only a person starts it over.
            .filter((t) => t.status === 'backlog' && !ticketMergeUndone(this.db, t.id))
            .sort(byPriority)
        : []),
    ];
    if (queue.length === 0) {
      // The chain ends only once its last ticket run is through: a parallel sibling still working
      // must be merged and moved to Done by its own pipeline when it finishes.
      if (chain && this.busyTicketRuns(projectId) === 0 && !this.switchedOn(projectId)) {
        this.chainOff(projectId);
      }
      return [];
    }
    if (chain) this.chainOn(projectId);

    const started: { ticket: Ticket; run: Run }[] = [];
    const serialize = fSettings.serializeOverlappingTickets;
    if (serialize) await this.refreshBranchFootprints(projectId);
    // Read once, and again only after a start was tried: nothing awaits between two deferrals, so
    // the busy runs cannot change there, and a run started in this pass counts with its claims.
    let footprints = serialize ? this.overlapFootprints(projectId) : [];
    let refused: { ticketId: string; error: unknown } | null = null;
    let unexpected = 0;
    for (const queued of queue) {
      // A run that failed at its start turned the chain off: the rest of the queue would fail as well.
      if (chain && !this.autoChainProjects.has(projectId)) break;
      // As it is now: a person may have postponed, moved or deleted it while the ones before it started.
      const next = this.find(queued.id);
      if (next?.status !== queued.status || next.startAt !== null || next.external?.triage) continue;
      // What was started together can shrink meanwhile, too.
      if (next.blockedBy.length > 0 || (only && !only.has(next.id))) continue;
      const places = full();
      if (places.working && places.waiting) break;
      // The budget counts every run started in this pass too.
      if (this.dailyBudgetExhausted(projectId, perDay)) {
        this.lookAgain(projectId, LIMIT_LOOK_MS);
        break;
      }
      if (this.runs.activeRunForTicket(next.id) || this.startingTickets.has(next.id)) continue;
      if (this.wouldWaitForCosts(next) ? places.waiting : places.working) continue;
      // M5 layer 1: wait for a busy run that edits the same files; a lower-priority ticket may fill the slot.
      const wait = serialize ? overlapWait(next, footprints) : null;
      if (wait) {
        this.deferForOverlap(next, wait.ticketId);
        continue;
      }
      try {
        started.push(
          await this.start(
            next.id,
            { permissionMode: next.permissionMode ?? 'auto', persona: next.persona },
            { unattended: true },
          ),
        );
        unexpected = 0;
      } catch (error) {
        // Someone started it by hand in the meantime: take the next one.
        if (this.runs.activeRunForTicket(next.id) || this.startingTickets.has(next.id)) continue;
        refused ??= { ticketId: next.id, error };
        // What is wrong with one task does not hold the others back.
        if (error instanceof HttpError && error.statusCode < 500) continue;
        if (only) this.startList.putOff(next.id);
        unexpected += 1;
        // Two in a row look like more than the tasks: the others wait for the next look.
        if (unexpected === 1 && queued !== queue.at(-1)) continue;
        if (unexpected === 1 && started.length > 0) continue;
        this.startRefused(projectId, refused.ticketId, refused.error);
        throw refused.error;
      } finally {
        if (serialize) footprints = this.overlapFootprints(projectId);
      }
    }
    if (refused) this.startRefused(projectId, refused.ticketId, refused.error);
    else if (started.length > 0) this.refusedStarts.delete(projectId);
    return started;
  }

  /**
   * Records an imported tickets file's sha256 for the project; false when that content was imported
   * before. Synchronous, so two pipelines cannot both claim the same content.
   */
  private claimTicketsFile(projectId: string, sha256: string): boolean {
    const stored = readProjectSettings(this.db, projectId).ingestedTicketFiles;
    const seen = Array.isArray(stored) ? stored.filter((x): x is string => typeof x === 'string') : [];
    if (seen.includes(sha256)) return false;
    writeProjectSettings(this.db, projectId, {
      ingestedTicketFiles: [...seen, sha256].slice(-INGESTED_TICKET_FILES_MAX),
    });
    return true;
  }

  private async handleRunCompleted(run: Run, opts: PipelineOptions = {}): Promise<void> {
    // With parallel tickets another run's dispatch may finalize Review tickets meanwhile; it must
    // not merge this run before its gates have passed.
    // Counted: an overlapping pass for the same run must not lift the guard while one is still going.
    this.pipelineRuns.set(run.id, (this.pipelineRuns.get(run.id) ?? 0) + 1);
    this.runs.pipelineBusy(run.id, true);
    // The agent's turn this pass is for. Passes of one run go one at a time; one whose turn is no
    // longer the latest when it gets to go (or at any later step) stands down: the pass of the newer
    // turn decides on its own checks.
    const turn = this.turnOf(run.id);
    const go = async (): Promise<void> => {
      if (!this.turnIsCurrent(run.id, turn)) return;
      let fresh: Run;
      try {
        fresh = this.runs.getRun(run.id);
      } catch {
        return; // removed meanwhile
      }
      // More work is asked for: the turn that message starts is the one to check.
      if (fresh.nextMessage) return;
      await this.runPipeline(fresh, opts, turn);
    };
    const ahead = this.pipelineTails.get(run.id);
    const pass = ahead ? ahead.then(go) : go();
    const tail = pass.catch(() => undefined);
    this.pipelineTails.set(run.id, tail);
    try {
      await pass;
    } finally {
      if (this.pipelineTails.get(run.id) === tail) this.pipelineTails.delete(run.id);
      this.runs.pipelineBusy(run.id, false);
      const left = (this.pipelineRuns.get(run.id) ?? 1) - 1;
      if (left > 0) this.pipelineRuns.set(run.id, left);
      else this.pipelineRuns.delete(run.id);
      this.releasePipelinePending(run.id);
      // Merged or held: the tickets that waited for its files may start now.
      if (run.projectId && !this.overlapBusyRuns(run.projectId).some((r) => r.id === run.id)) {
        this.releaseOverlapWaits(run.projectId);
      }
      if (run.projectId) this.goOnWithList(run.projectId);
    }
  }

  /** Those that finished before Emberline closed them by itself, or whose pass a restart cut off. */
  private async closePlanningRuns(): Promise<void> {
    for (const run of this.runs.titled('[Brainstorm]'))
      if (!this.passGoingOn(run.id)) await this.closePlanningRun(run.id);
  }

  /**
   * A finished run that looked for ideas or wrote the plan has no task on the board and nothing to
   * merge, so it does not wait for a review. One that changed other files does: nobody loses those.
   */
  private async closePlanningRun(id: string): Promise<void> {
    try {
      const before = this.runs.getRun(id);
      if (before.ticketId || before.state !== 'done') return;
      const diff = await this.runs.diff(id, 'branch');
      if (diff.files.some((file) => !file.path.startsWith('.emberline/'))) return;
      const run = this.runs.getRun(id);
      const { kind } = run.status;
      // A person closed it, or it was given more to do meanwhile. `working`: its own pass still goes on.
      if (run.stateChangedAt !== before.stateChangedAt || kind === 'done' || kind === 'needs_you') return;
      if (run.nextMessage) return;
      this.runs.closePlanned(id);
    } catch {
      // Its changes cannot be read, or it was removed: it stays as it is.
    }
  }

  private async runPipeline(
    run: Run,
    { finalizing = false, resumed = false }: PipelineOptions,
    turn: number | undefined,
  ): Promise<void> {
    if (!run.projectId || run.contender) return;
    // Checked right before each step that notes, asks or merges (see handleRunCompleted). A run set
    // aside (Match origin replaced the history its work is based on) has no turn left to finish.
    const stale = () => !this.turnIsCurrent(run.id, turn) || this.runs.wasSetAside(run.id);
    if (this.runs.wasSetAside(run.id)) return;
    let projectRow;
    try {
      projectRow = this.project(run.projectId);
    } catch {
      return;
    }

    // 0. If this was a standalone Brainstorming run, bring its plan or ideas to main,
    //    close the idle CLI process, and return immediately without triggering Kanban ticket pipelines.
    if (run.title?.includes('[Brainstorm]')) {
      if (run.worktreePath && run.worktreePath !== projectRow.path) {
        try {
          const since = Date.parse(run.createdAt);
          const found = await bringPlanningFiles(toProject(projectRow), run.worktreePath, this, since);
          if (!found && !stale())
            this.emit('notice', {
              kind: 'plan_unwritten',
              projectId: projectRow.id,
              at: new Date().toISOString(),
            });
        } catch (error) {
          this.noticeProject(projectRow.id, {
            file: BRAINSTORM_OUT_REL_PATH,
            rejectedAs: path.join(run.worktreePath, BRAINSTORM_OUT_REL_PATH),
            issue: (error as Error).message.slice(0, 500),
          });
        }
      }
      if (!run.endedAt) {
        // Not stopped: a stopped run asks nobody to look at what it changed, and cannot go on.
        await this.runs.closeHeldSession(run.id).catch(() => undefined);
      }
      if (!stale()) await this.closePlanningRun(run.id);
      return;
    }

    // The pass a restart cut off had held the run for a gate's request to the agent but not sent it
    // yet: this one only sends it, and the agent's next stop is the next pass.
    const pendingRequest = resumed ? this.pendingFixRequest(run) : null;
    if (pendingRequest) {
      if (stale()) return;
      await this.resumeFixRequest(run, pendingRequest);
      return;
    }

    const ticketRow = run.ticketId
      ? this.db.select().from(tickets).where(eq(tickets.id, run.ticketId)).get()
      : undefined;

    const plan = ticketRow && planOf(this.db, ticketRow.id);
    if (plan) return this.settleGroupPlan(run, plan, stale);

    // 1. Check if the agent wrote `.emberline/new-tickets.json` (or `tickets.json`, both are read) in
    //    its worktree or main workspace. A file committed where the run's branch started came from
    //    main, not from this run, and a content imported before is not imported again: either would
    //    recreate the same tickets.
    const projectId = run.projectId;
    const inherited: string[] = [];
    let duplicate = false;
    const hooksFor = (baseRef: () => Promise<string>, where: string): TicketsFileHooks => ({
      onRejected: (rejection) => {
        this.runs.note(run.id, 'tickets_file_rejected', {
          message: `${rejection.file}: ${rejection.issue}`.slice(0, 500),
          rejectedAs: rejection.rejectedAs,
        });
        this.noticeProject(projectId, rejection);
      },
      isInherited: async (relPath, raw) => committedWithContent(where, await baseRef(), relPath, raw),
      claim: (sha256) => this.claimTicketsFile(projectId, sha256),
      onSkipped: (reason, file, sha256) => {
        if (reason === 'inherited') {
          inherited.push(file);
          return;
        }
        duplicate = true;
        this.runs.note(run.id, 'tickets_file_duplicate', { file, sha256 });
      },
      // A pass whose turn is over leaves the files to the newer turn's pass (each is consumed when read).
      proceed: () => !stale(),
    });
    const worktreePath = run.worktreePath;
    const fromWorktree = worktreePath
      ? await ingestAgentTicketsFiles(
          worktreePath,
          hooksFor(
            // A detached main checkout has no branch: the project's default branch is main then.
            async () =>
              runBranchBase(
                worktreePath,
                (await mainWorkspaceBranch(projectRow.path)) ?? projectRow.defaultBranch,
              ),
            worktreePath,
          ),
        )
      : [];
    const fromMain =
      fromWorktree.length === 0 && projectRow.path !== run.worktreePath
        ? await ingestAgentTicketsFiles(
            projectRow.path,
            hooksFor(async () => 'HEAD', projectRow.path),
          )
        : [];
    const batches = fromWorktree.length > 0 ? fromWorktree : fromMain;
    if (inherited.length > 0)
      this.runs.note(run.id, 'tickets_file_inherited', { files: [...new Set(inherited)] });

    const draftDepth = (ticketRow?.depth ?? 0) + 1;
    const fSettingsForDepth = getFactorySettings(this.db);
    for (const ingested of batches) {
      if (ingested.tickets.length > 0 && this.leftToFactory(projectId, ticketRow?.id)) {
        this.runs.note(run.id, 'tickets_file_left_to_factory', { drafts: ingested.tickets.length });
      } else if (ingested.tickets.length > 0 && draftDepth > fSettingsForDepth.maxTicketDepth) {
        // S16: agent tickets spawning agent tickets must not grow without bound.
        this.runs.note(run.id, 'ticket_depth_limit', {
          drafts: ingested.tickets.length,
          depth: draftDepth,
          maxTicketDepth: fSettingsForDepth.maxTicketDepth,
        });
      } else if (ingested.tickets.length > 0) {
        const created: { draft: (typeof ingested.tickets)[number]; ticket: Ticket }[] = [];
        // Open tickets by normalized title; a done ticket with the same title does not block a new one.
        const byTitle = new Map<string, string>();
        for (const r of this.db
          .select({ key: tickets.key, title: tickets.title, status: tickets.status })
          .from(tickets)
          .where(eq(tickets.projectId, run.projectId))
          .all()) {
          const k = normalizeTicketTitle(r.title);
          if (r.status !== 'done' && !byTitle.has(k)) byTitle.set(k, r.key);
        }
        const refKey = (ref: string) => normalizeTicketRef(ref) ?? ref.toLowerCase();
        const skippedRefs = new Map<string, string>(); // skipped draft's ref -> key of the ticket that stands in for it
        for (const draft of ingested.tickets) {
          const titleKey = normalizeTicketTitle(draft.title);
          const existing = byTitle.get(titleKey);
          if (existing) {
            this.runs.note(run.id, 'ticket_draft_duplicate', { title: draft.title.slice(0, 200), existing });
            if (draft.ref) skippedRefs.set(refKey(draft.ref), existing);
            continue;
          }
          try {
            const ticket = this.create(
              run.projectId,
              {
                title: draft.title,
                body: bodyWithRoute(draft),
                persona: draft.persona,
                priority: draft.priority,
                status: 'ready',
              },
              draftDepth,
            );
            created.push({ draft, ticket });
            byTitle.set(titleKey, ticket.key);
          } catch (error) {
            // The drafts file is already consumed: skip the bad draft, keep the others.
            this.runs.note(run.id, 'ticket_draft_rejected', {
              title: draft.title.slice(0, 200),
              message: (error as Error).message.slice(0, 500),
            });
          }
        }
        // Board work, even without a code change: remembered on the run, so a later pass of it (a
        // re-pass after a gate's prompt, finalization after a restart) does not hold it as empty.
        if (created.length > 0) {
          this.runs.note(run.id, 'tickets_imported', {
            count: created.length,
            tickets: created.map((c) => c.ticket.key),
          });
        }
        const repointed = created.map((c) => ({
          ...c,
          draft: {
            ...c.draft,
            ...(c.draft.dependsOn
              ? { dependsOn: c.draft.dependsOn.map((d) => skippedRefs.get(refKey(d)) ?? d) }
              : {}),
          },
        }));
        this.applyDraftDependencies(run.id, run.projectId, repointed);
        if (ingested.autoDispatch) {
          this.chainOn(run.projectId);
        }
      }
    }

    const isFactoryOrchestratorTicket = Boolean(
      ticketRow?.title.startsWith('[Factory]') && run.persona === 'product_owner',
    );

    // If a Factory Orchestrator (PO) stopped to ask a clarifying question without writing
    // `.emberline/new-tickets.json`, automatically reply once so it writes the tickets immediately.
    if (
      isFactoryOrchestratorTicket &&
      batches.length === 0 &&
      !duplicate &&
      (!run.endedAt || run.resumable)
    ) {
      const nudge = () =>
        this.runs
          .prompt(
            run.id,
            'Autonomous Factory Mode: Do not ask clarifying questions or wait for user confirmation. Choose the simplest self-contained local option (e.g., localStorage / existing stack in PROJECT.md), update PROJECT.md, and write .emberline/new-tickets.json now so the specialist pipeline can start.',
            { automatic: true },
          )
          .catch(() => undefined);
      if (stale()) return;
      if (!this.runs.hasEvent(run.id, 'auto_nudged')) {
        this.runs.note(run.id, 'auto_nudged', { reason: 'no_ticket_drafts' });
        await nudge();
        return;
      }
      // The pass a restart cut off was this turn's nudge: it goes on as that one would have. The
      // prompt is sent if it never went out; either way the agent's next stop is the next pass.
      const thisTurn = resumed ? this.nudgeOfThisTurn(run.id) : null;
      if (thisTurn) {
        if (!thisTurn.delivered) await nudge();
        return;
      }
    }

    const browserCheck = Boolean(ticketRow) && !isFactoryOrchestratorTicket && isBrowserCheck(run);
    if (browserCheck && !stale() && (await this.settleBrowserCheck(run, projectRow.path, stale))) return;

    const projectSettings = effectiveFactorySettings(this.db, run.projectId);
    // The person asked to see this work first, whatever the project does.
    const waits = run.ticketId !== null && mergeWaits(this.db, run.ticketId);
    // Or their yes to a request of the assistant covers the merge.
    const agreed =
      run.ticketId !== null &&
      ticketRow?.status !== 'done' &&
      !waits &&
      mergeAgreed(this.db, run.ticketId, projectSettings.mergeWhenChecksPass);
    const fSettings = agreed || waits ? { ...projectSettings, mergeWhenChecksPass: agreed } : projectSettings;
    // The project opens a pull request in place of the merge.
    const opensPr =
      !agreed &&
      !waits &&
      this.openPullRequest !== undefined &&
      readPrFeedbackSettings(this.db, run.projectId).open;
    const inPipeline = () =>
      this.db
        .select({ id: tickets.id })
        .from(tickets)
        .where(
          and(
            eq(tickets.projectId, run.projectId),
            or(eq(tickets.status, 'ready'), sql`substr(${tickets.title}, 1, 9) = '[Factory]'`),
          ),
        )
        .limit(1)
        .get() !== undefined;
    const hasFactoryPipeline =
      fSettings.autoPickupReady &&
      (inPipeline() ||
        // The rest of a plan may be in other projects of the group: they wait for this merge.
        this.dependentsElsewhere(run).some((id) => this.row(id).status === 'ready'));

    // A run an earlier pass left held stays a factory run: its next stop lifts the hold even when
    // the chain ended meanwhile (a dispatch with an empty queue does not count a held, `done` run).
    // So does one whose review hold a person lifted since, until another outcome decides it, and any
    // successor of a held run (a `continued after a hold` one or any other handoff, also several
    // handoffs on): it carries that run's work on.
    // Not a run whose hold came from its own check below: the fix of its build does not merge it.
    const isFactoryRun =
      finalizing ||
      agreed ||
      this.autoChainProjects.has(run.projectId) ||
      // Also the last of the tasks that were started together: it is merged like the others.
      (run.ticketId !== null && this.startList.has(run.projectId, run.ticketId)) ||
      batches.length > 0 ||
      isFactoryOrchestratorTicket ||
      hasFactoryPipeline ||
      // A pull request waits for a person anyway, so a task that was started by hand gets one too.
      (opensPr &&
        ticketRow !== undefined &&
        ticketRow.status !== 'done' &&
        !browserCheck &&
        this.saidFinished(run, fSettings)) ||
      (ticketRow?.status !== 'done' &&
        !startedByHand(this.db, run.id) &&
        (this.stillHeld(run.id) ||
          reviewUnblockPending(this.db, run.id) ||
          continuesHeldWork(this.db, run.id)));
    // A run started to plan only cannot change anything, whatever its agent reports: its plan waits for
    // a person, who starts the work or is done with it, also where nothing merges by itself.
    if (
      run.permissionMode === 'plan' &&
      ticketRow &&
      ticketRow.status !== 'done' &&
      !browserCheck &&
      !isFactoryOrchestratorTicket &&
      !this.runs.hasEvent(run.id, 'tickets_imported') &&
      (!run.worktreePath ||
        run.worktreePath === projectRow.path ||
        // Loose files are of the project's setup, or of the run this one took over from.
        !(await runProducedChanges(run.worktreePath, projectRow.path, !run.predecessorRunId)))
    ) {
      if (stale()) return;
      this.runs.note(run.id, 'no_changes', { autoFix: false, planOnly: true });
      // Like any other run started by hand, it keeps its session open for the person.
      if (isFactoryRun) await this.closeAndGoOn(run);
      return;
    }

    if (!isFactoryRun) {
      if (ticketRow && ticketRow.status !== 'done' && !browserCheck)
        await this.checkByHandRun(run, projectRow.path, ticketRow, fSettings, stale);
      else if (!run.ticketId && this.runs.unattendedOrigin(run.id) === 'cron')
        await this.checkByHandRun(run, projectRow.path, undefined, fSettings, stale);
      return;
    }

    // The gates, the merge and Done apply to every factory-looking run, but only the factory itself
    // turns the chain on: its orchestrator ticket (unless its tickets file asked not to dispatch) or
    // a chaining dispatch (already on). A ticket a person started, or one a narrow dispatch started
    // because a person's change unblocked it, does not start the rest of the queue when it finishes.
    if (stale()) return;
    if (fSettings.autoPickupReady && isFactoryOrchestratorTicket && batches.every((b) => b.autoDispatch)) {
      this.chainOn(run.projectId);
    }

    // 1b. The agent's completion signal: a stop is not "done" unless the agent said so. Only for a
    //     run whose agent has the tool (its `emberline-mcp` checked in): a runner image without it,
    //     or a session started before the upgrade, advances the old way instead of stalling.
    if (stale()) return;
    if (
      fSettings.requireCompletionSignal &&
      ticketRow &&
      !isFactoryOrchestratorTicket &&
      this.hasCompletionTool(run)
    ) {
      const gate = await this.completionGate(run);
      // Held for a person, whose answer the open session waits for: the other tasks do not.
      if (gate === 'held' && !stale()) await this.goOn(run);
      if (gate !== 'passed') return;
    }

    // 1c. A check of the app that gave no result but changed files: they wait for a person, like those
    //     of a check that passed (settleBrowserCheck).
    if (
      browserCheck &&
      run.worktreePath &&
      run.worktreePath !== projectRow.path &&
      checkMustNotChange(this.db, run) &&
      !branchMergedBefore(this.db, run.id) &&
      (await runProducedChanges(run.worktreePath, projectRow.path))
    ) {
      if (stale()) return;
      this.runs.note(run.id, 'browser_check', {
        outcome: 'no_result' satisfies BrowserCheckHold,
        browser: this.runs.browserOf(run.id).mode !== 'no_tools',
      });
      await this.closeAndGoOn(run);
      return;
    }

    // 1d. A run that changed nothing and did not say why (no completion of this turn) is not done:
    //     its branch is already in main, so the merge would find nothing and the ticket would reach
    //     Done empty. It is held for a person instead, its session closed like other holds', and the
    //     rest of the queue goes on. Left out: the Factory orchestrator and any run whose tickets file
    //     created tickets, in this pass or an earlier one (board work, in a scratch file), a run
    //     working in the main workspace itself, and a branch merged before (a fast-forward by hand
    //     puts its commits on main's line).
    if (
      ticketRow &&
      !isFactoryOrchestratorTicket &&
      !this.runs.hasEvent(run.id, 'tickets_imported') &&
      run.worktreePath &&
      run.worktreePath !== projectRow.path &&
      !this.runs.latestCompletion(run.id) &&
      !branchMergedBefore(this.db, run.id) &&
      !(await runProducedChanges(run.worktreePath, projectRow.path))
    ) {
      if (stale()) return;
      // A check of the app changes nothing by design: what is missing is its result.
      if (browserCheck)
        this.runs.note(run.id, 'browser_check', {
          outcome: 'no_result' satisfies BrowserCheckHold,
          browser: this.runs.browserOf(run.id).mode !== 'no_tools',
        });
      else this.runs.note(run.id, 'no_changes', { autoFix: false });
      if (!run.endedAt) await this.runs.closeHeldSession(run.id).catch(() => undefined);
      if (this.autoChainProjects.has(run.projectId) && fSettings.autoPickupReady) {
        await this.dispatchNextReadyTicket(run.projectId).catch(() => undefined);
      }
      return;
    }

    // 1e–2d. The gates, in order: the run's worktree.yml must stay usable on main, an Auto Bootstrap
    //     must write its worktree commands, then the build/lint/test gate, the secret and anti-slop
    //     guard, the cross-provider critic and open blocking review feedback (runs/gates.ts). A gate
    //     that asked the agent for a fix or handed the hold to a person ends this pass: the agent's
    //     next stop runs the pipeline again (see HOLD_EVENTS). The secret guard, review feedback and
    //     code that nothing could check only block the merge; the rest of the pass (and the queue) goes on.
    const blockedBy = new Set<'secret_guard' | 'review' | 'unchecked'>();
    const gatePass: GatePass = {
      db: this.db,
      run,
      projectPath: projectRow.path,
      // What nothing could check does not leave by itself either.
      settings: opensPr ? { ...fSettings, mergeWhenChecksPass: true } : fSettings,
      ticket: ticketRow,
      orchestrator: isFactoryOrchestratorTicket,
      stale,
      note: (type, payload) => this.runs.note(run.id, type, payload),
      requestFix: (type, note, request) => this.requestFix(run, type, note, request),
      closeAndGoOn: () => this.closeAndGoOn(run),
      completionReminder: (separator) => this.completionReminder(run, separator),
      dockerEnv: () => this.runs.dockerEnvFor(run),
      // A factory step stays one, also when the queue ends meanwhile. Work that waits for a person
      // already is not checked again by itself.
      tryAgainLater: (message) =>
        blockedBy.size === 0 && this.tryChecksAgain(run, { finalizing: true }, message),
      recheck: this.recheckAsked(run.id),
    };
    for (const gate of [worktreeYmlGate, worktreeCommandsGate, buildGate, slopGate, criticGate]) {
      const outcome = await gate(gatePass);
      if (outcome.kind === 'halt') return;
      if (outcome.kind === 'merge_blocked') blockedBy.add(outcome.by);
    }

    // The agent worked again while this pass ran its checks: they looked at an older tree, so the
    // pass of its newer turn decides (one merge, after that turn's own checks).
    if (stale()) return;

    const review = reviewGate(gatePass);
    if (review.kind === 'merge_blocked') blockedBy.add(review.by);
    const reviewBlocked = blockedBy.has('review');

    // 3. Auto-merge the worktree into the main workspace so subsequent specialist personas branch off
    //    the updated codebase and Live Demo stays current — UNLESS Secret Guard blocked a credential leak!
    let mergeBlocked = blockedBy.size > 0;
    if (
      !mergeBlocked &&
      fSettings.mergeWhenChecksPass &&
      run.worktreePath &&
      run.worktreePath !== projectRow.path
    ) {
      // Layer 2 (M5): additive conflicts are healed in the run's worktree and checked again first.
      const heal: MergeHeal | undefined = fSettings.autoResolveAdditiveConflicts
        ? {
            defaultBranch: projectRow.defaultBranch,
            verify: () => verifyBuild(gatePass),
            note: (type, payload) => this.runs.note(run.id, type, payload),
          }
        : undefined;
      const merged = await this.mergeRunIntoMain(run, projectRow.path, ticketRow?.key ?? null, stale, heal);
      // The agent worked again before the merge began: nothing was merged, its newer turn's pass decides.
      if (!merged) return;
      // It worked again during the merge: what was merged is the commit these checks passed (the merge
      // took that one, not later ones); the rest (Done, a conflict, the session) is for that turn's pass.
      if (stale()) return;
      mergeBlocked = !merged.ok;
      // Layer 3 (M5): the agent's own session, or a resolver run on the same branch, takes the
      // conflict and the ticket stays in Review meanwhile. Otherwise the hold is for a person.
      if (!merged.ok && merged.autoFix) {
        const { resolution } = await this.conflictLadder.escalate({
          run,
          conflicts: merged.conflicts,
          mainHead: merged.mainHead,
          ...(merged.healFailure ? { healFailure: merged.healFailure } : {}),
          project: projectRow,
        });
        if (resolution !== 'manual') return;
        this.runs.note(run.id, 'merge_failed', {
          summary: merged.summary,
          conflicts: merged.conflicts,
          autoFix: false,
        });
      }
    }

    if (
      !mergeBlocked &&
      opensPr &&
      ticketRow &&
      !isFactoryOrchestratorTicket &&
      run.worktreePath &&
      run.worktreePath !== projectRow.path &&
      (await runProducedChanges(run.worktreePath, projectRow.path))
    ) {
      if (stale()) return;
      try {
        await this.openPullRequest?.(run.id);
      } catch (error) {
        if (stale()) return;
        this.runs.note(run.id, 'pull_request_failed', { message: (error as Error).message.slice(0, 500) });
      }
      if (stale()) return;
    }

    // Read again after the merge: the session may have ended meanwhile.
    try {
      run = this.runs.getRun(run.id);
    } catch {
      return; // removed meanwhile
    }

    // 4. Auto-move completed factory ticket to Done when enabled (keep it in Review when the merge was
    //    blocked by Secret Guard or refused because of conflicts, so a human resolves it).
    let movedToDone = false;
    if (!mergeBlocked && fSettings.mergeWhenChecksPass && run.ticketId) {
      try {
        this.moveToTop(run.ticketId, 'done');
        movedToDone = true;
      } catch {
        // ignore if ticket was removed
      }
    }

    // 5. Close the idle interactive CLI process for this completed factory step so it does not
    //    linger at the `>` prompt or fire idle notifications. A run held for review feedback keeps
    //    its session: the person's next step is usually a request for changes to it. A run held for
    //    anything else (merge conflict, secret guard), or because merging is off, is closed but stays
    //    resumable, so a person can continue it later instead of finding it cancelled.
    if (!run.endedAt && !reviewBlocked) {
      const held = mergeBlocked || !fSettings.mergeWhenChecksPass || this.pipelineOutcome(run.id) === 'held';
      await (
        held
          ? this.runs.closeHeldSession(run.id)
          : this.runs.stop(run.id, { source: 'system', reason: 'factory_step_finished' })
      ).catch(() => undefined);
    }

    // 6. Dispatch the next specialist ticket in the project's queue if auto-chaining is active;
    //    otherwise start only the tickets that were waiting for this one (like a manual move to Done).
    if (this.autoChainProjects.has(run.projectId) && fSettings.autoPickupReady) {
      await this.dispatchNextReadyTicket(run.projectId).catch(() => undefined);
      if (movedToDone && run.ticketId) this.dispatchUnblocked(this.dependentsElsewhere(run));
    } else if (movedToDone && run.ticketId) {
      this.dispatchUnblocked(dependentIds(this.db, run.ticketId));
    }
  }

  /**
   * Builds and tests the finished work of a task a person started outside the factory, or of a schedule
   * (no `ticket`), when the project's settings ask for it. The agent gets a failure to fix, like in a
   * factory step; the merge and Done stay with the person. A stop in the middle of a task's
   * conversation (an agent that can say it is done, and did not) and a turn without changes are not
   * checked.
   */
  private async checkByHandRun(
    run: Run,
    projectPath: string,
    ticket: typeof tickets.$inferSelect | undefined,
    settings: FactorySettings,
    stale: () => boolean,
  ): Promise<void> {
    const recheck = this.recheckAsked(run.id);
    if (!run.worktreePath || run.worktreePath === projectPath) return;
    if (!settings.selfHealingBuildGate && !recheck) return;
    // Nobody asked an agent without a task to say that it is done: only its blockers count.
    const finished = ticket
      ? this.saidFinished(run, settings)
      : !this.runs.latestCompletion(run.id)?.blockers.length;
    if (!recheck && !finished) return;
    if (!(await runProducedChanges(run.worktreePath, projectPath)) || stale()) return;
    if (!this.runs.hasEvent(run.id, STARTED_BY_HAND_EVENT)) this.runs.note(run.id, STARTED_BY_HAND_EVENT, {});
    const gate = await buildGate({
      db: this.db,
      run,
      projectPath,
      // Nothing merges by itself here, so code that nothing could check needs no hold either.
      settings: { ...settings, mergeWhenChecksPass: false },
      ticket,
      orchestrator: false,
      stale,
      note: (type, payload) => this.runs.note(run.id, type, payload),
      requestFix: (type, note, request) => this.requestFix(run, type, note, request),
      closeAndGoOn: () => this.closeAndGoOn(run),
      completionReminder: (separator) => this.completionReminder(run, separator),
      dockerEnv: () => this.runs.dockerEnvFor(run),
      tryAgainLater: (message) => this.tryChecksAgain(run, {}, message),
      recheck,
    });
    // Ends the hold of an earlier build that failed; no merge does it here.
    if (gate.kind === 'pass' && !stale() && this.stillHeld(run.id))
      this.runs.note(run.id, 'completion_accepted', {});
  }

  /**
   * Ends a check of the app in the browser by the result its agent reported, whoever started it. A
   * check that passed and changed nothing has nothing left to review: its ticket is Done. Problems,
   * an app that could not be tested, a pass without one step in the browser, or files nobody asked for
   * hold it for a person. False when there is no result, or when the agent was asked to fix what an
   * earlier check found: that goes through the checks and the merge like any other work.
   */
  private async settleBrowserCheck(run: Run, projectPath: string, stale: () => boolean): Promise<boolean> {
    const result = this.runs.latestCheckResult(run.id);
    if (!result) return false;
    const unseen = result.outcome === 'passed' && this.runs.browserOf(run.id).steps === 0;
    if (result.outcome !== 'passed' || unseen) {
      this.runs.note(
        run.id,
        'browser_check',
        unseen ? { ...result, outcome: 'not_tested' satisfies BrowserCheckHold, unseen } : result,
      );
      await this.closeAndGoOn(run);
      return true;
    }
    const changed =
      run.worktreePath !== projectPath && (await runProducedChanges(run.worktreePath, projectPath));
    if (stale()) return true;
    if (changed && checkMustNotChange(this.db, run)) {
      this.runs.note(run.id, 'browser_check', {
        ...result,
        outcome: 'left_files' satisfies BrowserCheckHold,
      });
      await this.closeAndGoOn(run);
      return true;
    }
    // Ends the hold of an earlier check that found problems.
    this.runs.note(run.id, 'completion_accepted', {});
    if (changed) return false;
    try {
      this.moveToTop(run.ticketId!, 'done');
    } catch {
      return true; // the ticket was removed
    }
    if (!run.endedAt)
      await this.runs
        .stop(run.id, { source: 'system', reason: 'factory_step_finished' })
        .catch(() => undefined);
    if (this.autoChainProjects.has(run.projectId)) {
      await this.dispatchNextReadyTicket(run.projectId).catch(() => undefined);
      this.dispatchUnblocked(this.dependentsElsewhere(run));
    } else this.dispatchUnblocked(dependentIds(this.db, run.ticketId!));
    return true;
  }

  /**
   * Whether the run's agent has the `ticket_complete` tool: a Claude CLI whose `emberline-mcp`
   * checked in. Secondary CLIs never have it; neither has a Claude run on an older runner image.
   */
  private hasCompletionTool(run: Run): boolean {
    return (
      providerAdapter(run.agent).completionSignal === 'tool' &&
      this.runs.hasEvent(run.id, 'completion_tool_ready')
    );
  }

  /** Whether a stop ends the task, as far as the agent can tell: one that has the tool said so. */
  private saidFinished(run: Run, settings: FactorySettings): boolean {
    if (!settings.requireCompletionSignal || !this.hasCompletionTool(run)) return true;
    const signal = this.runs.latestCompletion(run.id);
    return signal !== null && signal.blockers.length === 0;
  }

  /** The run's pull request was merged on the Git server: its task is Done, and what waited for it starts. */
  mergedOnForge(runId: string, number: number): void {
    const { ticketId } = this.runs.getRun(runId);
    if (!ticketId || this.row(ticketId).status === 'done') return;
    this.runs.note(runId, 'pr_merged', { number });
    this.update(ticketId, { status: 'done' });
  }

  /**
   * {@link COMPLETE_AGAIN} after `separator`, for a run whose agent has the tool; empty otherwise.
   * Every prompt that asks for more work ends with it (the gates here, a person's review feedback).
   */
  completionReminder(run: Run, separator: string): string {
    return this.hasCompletionTool(run) ? `${separator}${COMPLETE_AGAIN}` : '';
  }

  /**
   * A signal of this turn without blockers lets the pipeline go on. Blockers, or a second stop
   * without a signal, hold the ticket in Review for a person (HOLD_EVENTS, paged by
   * NotificationService); the first stop without one gets a single automatic nudge. Holds are lifted
   * by the agent's next stop like every other gate's.
   */
  private async completionGate(run: Run): Promise<'passed' | 'asked' | 'held'> {
    const signal =
      this.runs.latestCompletion(run.id) ??
      // A browser check ends with its own result; only one that passed gets here.
      (isBrowserCheck(run) && this.runs.latestCheckResult(run.id) ? { blockers: [] } : null);
    if (signal && signal.blockers.length === 0) {
      // Ends an earlier hold of this gate (stillHeld) even when no merge follows.
      this.runs.note(run.id, 'completion_accepted', {});
      return 'passed';
    }
    if (signal) {
      this.runs.note(run.id, 'completion_blocked', { blockers: signal.blockers });
      return 'held';
    }
    if (!this.runs.hasEvent(run.id, 'completion_nudged') && (!run.endedAt || run.resumable)) {
      // Noted first (a hold): a dispatch must not finalize the ticket while the agent answers.
      this.runs.note(run.id, 'completion_nudged', {});
      // Undelivered, no next stop will come: it waits for a person now (`completion_missing`).
      const asked = await this.sendFixRequest(run, {
        type: 'completion_nudged',
        note: {},
        request: COMPLETION_NUDGE,
      });
      return asked ? 'asked' : 'held';
    }
    this.runs.note(run.id, 'completion_missing', {});
    return 'held';
  }

  /**
   * Merges a finished run's worktree into the main workspace. Failures are recorded on the run
   * (`merge_failed`) instead of thrown; returns whether the work landed in main, and `autoFix` when
   * the conflict ladder takes the conflicts (the note says so: not yet a person's).
   */
  private async mergeRunIntoMain(
    run: Run,
    mainWorkspacePath: string,
    ticketKey: string | null,
    stale: () => boolean,
    heal?: MergeHeal,
  ): Promise<{
    ok: boolean;
    conflicts: string[];
    summary: string;
    autoFix: boolean;
    mainHead: string | null;
    healFailure?: HealFailure;
  } | null> {
    const ticket = run.ticketId
      ? (this.db
          .select({ key: tickets.key, title: tickets.title })
          .from(tickets)
          .where(eq(tickets.id, run.ticketId))
          .get() ?? null)
      : null;
    const commit = runCommit(this.db, run, ticket);
    const workingBranch = () => {
      const project = this.db.select().from(projects).where(eq(projects.id, run.projectId)).get();
      return project ? factoryWorkingBranch(this.db, project.id, project.defaultBranch) : null;
    };
    const res = await mergeRunBranch({
      run,
      mainWorkspacePath,
      ticketKey,
      stale,
      setAside: () => this.runs.wasSetAside(run.id),
      undone: () => mergeUndone(this.db, mainWorkspacePath, run.id),
      heal,
      commit,
      workingBranch,
    });
    // Refused before merging, or nothing new to merge for a pass whose turn is over: nothing to note.
    if (res === null || (res.alreadyMerged && stale())) return null;
    // Main's head as the merge saw it, read under its lock: a change queued behind it does not count.
    const head = res.ok ? null : res.mainHead;
    const autoFix = !res.ok && res.conflicts.length > 0 && this.conflictLadder.plan(run, head) !== 'manual';
    this.runs.note(run.id, res.ok ? 'merged_to_main' : 'merge_failed', {
      summary: res.summary,
      // The merge commit in main (the issue write-back quotes it).
      ...(res.ok && res.commitSha ? { commitSha: res.commitSha } : {}),
      // Its full id: Keep main pushed publishes only this exact commit.
      ...(res.ok && res.commitOid ? { commitOid: res.commitOid } : {}),
      // Main changed during the merge: its commit was not recorded for pushing.
      ...(res.ok && res.commitUnverified ? { commitUnverified: true } : {}),
      ...(res.conflicts.length > 0 ? { conflicts: res.conflicts } : {}),
      ...(autoFix ? { autoFix } : {}),
    });
    return {
      ok: res.ok,
      conflicts: res.conflicts,
      summary: res.summary,
      autoFix,
      mainHead: head,
      ...(res.healFailure ? { healFailure: res.healFailure } : {}),
    };
  }

  /**
   * What the run's latest completion pipeline (the one after its latest switch to `done`) decided:
   * `held` when it left the ticket in Review for a person (a HOLD_EVENTS note; a later turn of the
   * agent lifts it), `merged` when the work landed in main, null when it never got that far.
   */
  private pipelineOutcome(runId: string): 'held' | 'merged' | null {
    return pipelineOutcome(this.db, runId);
  }

  /**
   * Whether an earlier pipeline pass of this run left it held (see hold-outcome.ts). A hold that was
   * later merged, or whose agent later signalled completion (no merge follows when auto-sync and
   * auto-Done are off), does not count.
   */
  private stillHeld(runId: string): boolean {
    return stillHeld(this.db, runId);
  }

  list(projectId: string): Ticket[] {
    this.project(projectId);
    const rows = this.db
      .select()
      .from(tickets)
      .where(eq(tickets.projectId, projectId))
      .orderBy(asc(tickets.position))
      .all();
    return this.withDependencies(rows);
  }

  /** The board as an export document; `statuses` narrows the rows, counts always cover every column. */
  exportBoard(projectId: string, statuses: readonly TicketStatus[], now = new Date()): TicketExport {
    const project = this.project(projectId);
    const board = this.list(projectId);
    const elsewhere = this.db
      .select({ id: tickets.id, key: tickets.key, project: projects.name })
      .from(tickets)
      .innerJoin(projects, eq(projects.id, tickets.projectId))
      .where(
        and(
          inArray(
            tickets.id,
            board.flatMap((t) => t.dependsOn),
          ),
          ne(tickets.projectId, projectId),
        ),
      )
      .all();
    return buildTicketExport(
      project,
      board,
      statuses,
      now,
      new Map(elsewhere.map((t) => [t.id, `${t.key} (${t.project})`])),
    );
  }

  /** One action over several tickets of the board; see `applyBulkTicketAction`. */
  bulk(projectId: string, body: BulkTicketBody): BulkTicketResult {
    return applyBulkTicketAction(this.db, this, projectId, body);
  }

  get(id: string): Ticket {
    return this.withDependencies([this.row(id)])[0] as Ticket;
  }

  /** Dependencies of the given tickets with one query; `blockedBy` holds those not yet `done`. */
  dependenciesOf(ids: string[]): Map<string, TicketDependencies> {
    return loadDependencies(this.db, ids);
  }

  private withDependencies(rows: TicketRow[]): Ticket[] {
    const deps = this.dependenciesOf(rows.map((r) => r.id));
    const waits = this.overlapWaits(rows, deps);
    return rows.map((row) => toTicket(row, deps.get(row.id), waits.get(row.id) ?? null));
  }

  /**
   * `waitingOn` of the unblocked `ready` rows: the first busy ticket whose footprint their claims
   * overlap. Uses the cached branch footprints only, so a list call never runs git.
   */
  private overlapWaits(
    rows: TicketRow[],
    deps: Map<string, TicketDependencies>,
  ): Map<string, TicketOverlapWait> {
    const waits = new Map<string, TicketOverlapWait>();
    const candidates = rows.filter(
      (r) => r.status === 'ready' && (deps.get(r.id)?.blockedBy.length ?? 0) === 0,
    );
    if (candidates.length === 0 || !getFactorySettings(this.db).serializeOverlappingTickets) return waits;
    const busyByProject = new Map<string, BusyFootprint[]>();
    for (const row of candidates) {
      let busy = busyByProject.get(row.projectId);
      if (!busy) {
        busy = this.overlapFootprints(row.projectId);
        busyByProject.set(row.projectId, busy);
      }
      const wait = overlapWait(row, busy);
      if (wait) waits.set(row.id, wait);
    }
    return waits;
  }

  /**
   * Whether the run still counts for overlap: it holds a slot, or its finished turn is still settling
   * or going through the pipeline (its branch is not merged or held yet).
   */
  private busyForOverlap(run: Pick<Run, 'id' | 'ticketId' | 'handedOffTo' | 'state'>): boolean {
    if (!run.ticketId || run.handedOffTo) return false;
    return occupiesTicketSlot(run.state) || this.passGoingOn(run.id);
  }

  /**
   * The project's runs that count for overlap, newest first: the run columns overlap reads, from the
   * slot-holding states and the runs settling or in the pipeline only (no events, telemetry or
   * attention, which a full run list loads for every run of every project).
   */
  private overlapBusyRuns(projectId: string): OverlapRun[] {
    const pending = [...this.settlingRuns.keys(), ...this.pipelineRuns.keys(), ...this.checkRetries.keys()];
    const busyState = inArray(runs.state, [...ACTIVE_RUN_STATES]);
    return this.db
      .select({
        id: runs.id,
        ticketId: runs.ticketId,
        handedOffTo: runs.handedOffTo,
        state: runs.state,
        worktreePath: runs.worktreePath,
      })
      .from(runs)
      .where(
        and(
          eq(runs.projectId, projectId),
          isNotNull(runs.ticketId),
          isNull(runs.handedOffTo),
          onKnownAgent(),
          pending.length > 0 ? or(busyState, inArray(runs.id, pending)) : busyState,
        ),
      )
      .orderBy(desc(runs.createdAt))
      .all()
      .map((row) => ({ ...row, state: row.state as Run['state'] }))
      .filter((run) => this.busyForOverlap(run));
  }

  /** The busy runs' footprints: their tickets' claims ∪ the cached files their branches changed. */
  private overlapFootprints(projectId: string): BusyFootprint[] {
    const busy = this.overlapBusyRuns(projectId);
    if (busy.length === 0) return [];
    const ids = [...new Set(busy.map((r) => r.ticketId as string))];
    const byId = new Map(
      this.db
        .select({ id: tickets.id, key: tickets.key, body: tickets.body })
        .from(tickets)
        .where(inArray(tickets.id, ids))
        .all()
        .map((row) => [row.id, row]),
    );
    const footprints: BusyFootprint[] = [];
    for (const run of busy) {
      const ticket = byId.get(run.ticketId as string);
      if (!ticket) continue;
      const paths = busyFootprint(claimedPaths(ticket.body), this.branchFootprints.changed(run.id));
      footprints.push({ ticketId: ticket.id, key: ticket.key, paths });
    }
    return footprints;
  }

  /** Reads what each busy run's branch changed against the merge target (cached per branch tip). */
  private async refreshBranchFootprints(projectId: string): Promise<void> {
    const busy = this.overlapBusyRuns(projectId);
    this.branchFootprints.retain(new Set(busy.map((r) => r.id)));
    const projectRow = this.project(projectId);
    const inWorktree = busy.filter((r) => r.worktreePath && r.worktreePath !== projectRow.path);
    if (inWorktree.length === 0) return;
    const target = await mergeTarget(projectRow).catch(() => projectRow.defaultBranch);
    await Promise.all(inWorktree.map((r) => this.branchFootprints.refresh(r, target)));
  }

  /** Notes the deferral and shows it on the card (once per ticket waited for). */
  private deferForOverlap(ticket: Ticket, waitsFor: string): void {
    let deferred = this.overlapDeferred.get(ticket.projectId);
    if (!deferred) {
      deferred = new Map();
      this.overlapDeferred.set(ticket.projectId, deferred);
    }
    if (deferred.get(ticket.id) === waitsFor) return;
    deferred.set(ticket.id, waitsFor);
    this.publishTickets([ticket.id]);
  }

  /**
   * A busy run of the project was merged, held or ended: tickets deferred for overlap get another
   * dispatch (only those, unless the project chains) and their cards drop or update `waitingOn`.
   */
  private releaseOverlapWaits(projectId: string): void {
    const deferred = this.overlapDeferred.get(projectId);
    if (!deferred || deferred.size === 0) return;
    const ids = [...deferred.keys()];
    this.overlapDeferred.delete(projectId);
    this.publishTickets(ids);
    this.dispatchUnblocked(ids);
  }

  /** Resolves the batch's refs/keys (or the default tiers), stores the edges and notes the outcome on the run (if any). */
  private applyDraftDependencies(
    runId: string | null,
    projectId: string,
    created: (CreatedDraft & { ticket: Ticket })[],
  ): void {
    if (created.length === 0) return;
    const note = (type: string, payload: Record<string, unknown>) => {
      if (runId) this.runs.note(runId, type, payload);
    };
    try {
      const { edges, dropped, keyById } = storeDraftDependencies(this.db, projectId, created);
      for (const d of dropped) {
        note('dependency_dropped', {
          ticket: keyById.get(d.ticketId) ?? d.ticketId,
          ref: d.ref,
          reason: d.reason,
        });
      }
      for (const { ticket } of created) {
        const next = this.find(ticket.id);
        if (next) this.emit('ticket', next);
      }
      if (edges.length > 0) {
        note('dependencies_applied', {
          edges: edges.map((e) => ({
            ticket: keyById.get(e.ticketId) ?? e.ticketId,
            dependsOn: keyById.get(e.dependsOnId) ?? e.dependsOnId,
          })),
          message: `${edges.length} ticket dependenc${edges.length === 1 ? 'y' : 'ies'} applied`,
        });
      }
    } catch (error) {
      note('dependency_error', { message: (error as Error).message.slice(0, 500) });
    }
  }

  /** Runs created for the project in the last 24 hours. */
  runsLast24h(projectId: string): number {
    const since = new Date(Date.now() - 24 * 60 * 60_000);
    // The clean-up may have removed some of the day's finished runs already; they count too.
    const started = (table: typeof runs | typeof removedRuns) =>
      this.db
        .select({ n: count() })
        .from(table)
        .where(
          and(eq(table.projectId, projectId), isNull(table.predecessorRunId), gte(table.createdAt, since)),
        )
        .get()?.n ?? 0;
    return started(runs) + started(removedRuns);
  }

  /** When the project is below its daily limit again; null while it is. */
  private dailyLimitUntil(projectId: string): Date | null {
    const limit = projectLimits(this.db, projectId).perDay;
    if (!this.dailyBudgetExhausted(projectId, limit)) return null;
    const newest = (table: typeof runs | typeof removedRuns) =>
      this.db
        .select({ at: table.createdAt })
        .from(table)
        .where(and(eq(table.projectId, projectId), isNull(table.predecessorRunId)))
        .orderBy(desc(table.createdAt))
        .limit(limit)
        .all()
        .map((r) => r.at.getTime());
    const nth = [...newest(runs), ...newest(removedRuns)].sort((a, b) => b - a)[limit - 1];
    return nth === undefined ? null : new Date(nth + 24 * 60 * 60_000);
  }

  dailyBudgetExhausted(projectId: string, max = projectLimits(this.db, projectId).perDay): boolean {
    return max > 0 && this.runsLast24h(projectId) >= max;
  }

  /** Like {@link get}, but `undefined` instead of a 404 for a deleted ticket. */
  find(id: string): Ticket | undefined {
    const row = this.db.select().from(tickets).where(eq(tickets.id, id)).get();
    return row ? this.withDependencies([row])[0] : undefined;
  }

  newestRun(id: string): Run | undefined {
    return this.runs.latestRunForTicket(id);
  }

  /**
   * `depth` is set by the factory for agent-created tickets; people always create depth 0.
   * `external` links the ticket to a forge issue in the same insert; the unique index on
   * (project, source, id) throws if that issue already has a ticket.
   */
  create(projectId: string, input: CreateTicketBody, depth = 0, external?: IssueLink): Ticket {
    const project = this.project(projectId);
    const body = CreateTicketBodySchema.parse(input);
    assertTestAccountChoice(this.db, projectId, body.testAccount);
    const now = new Date();
    const row = this.db.transaction((tx) => {
      const seqKey = ticketSeqKey(projectId);
      const stored = tx
        .select({ value: settings.value })
        .from(settings)
        .where(eq(settings.key, seqKey))
        .get()?.value;
      // The highest number in use too: a project from before the sequence starts after its tickets.
      const last = tx
        .select({ n: max(tickets.number) })
        .from(tickets)
        .where(eq(tickets.projectId, projectId))
        .get();
      const number = Math.max(typeof stored === 'number' ? stored : 0, last?.n ?? 0) + 1;
      tx.insert(settings)
        .values({ key: seqKey, value: number })
        .onConflictDoUpdate({ target: settings.key, set: { value: number } })
        .run();
      return tx
        .insert(tickets)
        .values({
          id: randomUUID(),
          projectId,
          number,
          key: `${keyPrefix(project.slug)}-${number}`,
          title: body.title,
          body: body.body,
          status: body.status,
          priority: body.priority,
          labels: this.asSpelled(projectId, body.labels),
          persona: resolvePersona(body.persona),
          permissionMode: body.permissionMode,
          testAccount: body.testAccount,
          startAt: body.startAt ? new Date(body.startAt) : null,
          position: edgePosition(this.db, projectId, body.status, 'bottom'),
          depth,
          ...(external
            ? {
                externalSource: external.source,
                externalId: external.externalId,
                externalNumber: external.number,
                externalUrl: external.url,
                externalState: external.state,
                externalLabels: external.labels,
                externalSyncedAt: now,
                externalTriage: external.triage ?? false,
                externalText: external.mark,
              }
            : {}),
          createdAt: now,
          updatedAt: now,
        })
        .returning()
        .get();
    });
    return this.publish(row);
  }

  /** The tickets already linked to these issues of the provider, by the issue's external id. */
  linkedTickets(projectId: string, source: ForgeProvider, externalIds: string[]): Map<string, Ticket> {
    const out = new Map<string, Ticket>();
    if (externalIds.length === 0) return out;
    const rows = this.db
      .select()
      .from(tickets)
      .where(
        and(
          eq(tickets.projectId, projectId),
          eq(tickets.externalSource, source),
          inArray(tickets.externalId, externalIds),
        ),
      )
      .all();
    for (const [i, ticket] of this.withDependencies(rows).entries())
      out.set(rows[i]!.externalId as string, ticket);
    return out;
  }

  /** The issues among these whose imported ticket was deleted (label sync skips them). */
  tombstonedIssues(projectId: string, source: ForgeProvider, externalIds: string[]): Set<string> {
    if (externalIds.length === 0) return new Set();
    const rows = this.db
      .select({ externalId: issueTombstones.externalId })
      .from(issueTombstones)
      .where(
        and(
          eq(issueTombstones.projectId, projectId),
          eq(issueTombstones.externalSource, source),
          inArray(issueTombstones.externalId, externalIds),
        ),
      )
      .all();
    return new Set(rows.map((r) => r.externalId));
  }

  /**
   * One ticket per issue. An issue that already has a ticket (also one created a moment ago by a
   * concurrent import) yields that ticket in `existing`; a second one is never created. The lookup
   * runs synchronously right before the insert, so within this process it is the guard; the unique
   * index is the backstop (another process, or a lookup that missed) and resolves to the winner.
   * Every ticket is mapped and validated first, so a bad issue creates nothing.
   */
  importIssues(
    projectId: string,
    source: ForgeProvider,
    issues: ImportedIssue[],
    status: 'backlog' | 'ready',
    { triage = false }: { triage?: boolean } = {},
  ): { created: Ticket[]; existing: Ticket[] } {
    const mapped = issues.map((issue) => ({
      issue,
      input: CreateTicketBodySchema.parse(mapIssueToTicket(issue, source, status)),
    }));
    const created: Ticket[] = [];
    const existing: Ticket[] = [];
    for (const { issue, input } of mapped) {
      const link = (): Ticket | undefined =>
        this.linkedTickets(projectId, source, [issue.externalId]).get(issue.externalId);
      const already = link();
      if (already) {
        existing.push(already);
        continue;
      }
      try {
        // Importing an issue again (a person chose it) lifts its tombstone.
        this.db
          .delete(issueTombstones)
          .where(
            and(
              eq(issueTombstones.projectId, projectId),
              eq(issueTombstones.externalSource, source),
              eq(issueTombstones.externalId, issue.externalId),
            ),
          )
          .run();
        created.push(
          this.create(projectId, input, 0, {
            source,
            externalId: issue.externalId,
            number: issue.number,
            url: issue.url,
            state: issue.state,
            labels: issue.labels,
            triage,
            mark: issueMark(issue),
          }),
        );
      } catch (err) {
        const winner = isUniqueViolation(err) ? link() : undefined;
        if (!winner) throw err;
        existing.push(winner);
      }
    }
    return { created, existing };
  }

  /**
   * Refreshes the issue link of linked tickets from the forge: state, labels, whether its text is
   * another one now, and the sync time. It never moves, edits or deletes a ticket (a closed issue only
   * shows as closed). Tickets whose link changed are published; returns them.
   */
  syncIssueLinks(
    projectId: string,
    source: ForgeProvider,
    issues: (Pick<ForgeIssue, 'externalId' | 'state' | 'labels'> &
      Partial<Pick<ForgeIssue, 'title' | 'body'>>)[],
    at = new Date(),
  ): Ticket[] {
    const linked = this.linkedTickets(
      projectId,
      source,
      issues.map((i) => i.externalId),
    );
    const changed: string[] = [];
    for (const issue of issues) {
      const ticket = linked.get(issue.externalId);
      if (!ticket) continue;
      const before = ticket.external;
      // Labels are a set: the forge's order is no change.
      const sorted = (labels: string[]) => [...labels].sort().join('\n');
      const { title, body } = issue;
      const row = this.row(ticket.id);
      const mark = title === undefined || body === undefined ? null : issueMark({ title, body });
      const made = row.externalText ?? mark;
      const other = mark === null ? row.externalNewText : mark === made ? null : mark;
      const same =
        before?.state === issue.state &&
        sorted(before.labels) === sorted(issue.labels) &&
        other === row.externalNewText;
      this.db
        .update(tickets)
        .set({
          externalState: issue.state,
          externalLabels: issue.labels,
          externalSyncedAt: at,
          externalText: made,
          externalNewText: other,
        })
        .where(eq(tickets.id, ticket.id))
        .run();
      if (!same) changed.push(ticket.id);
    }
    if (changed.length === 0) return [];
    this.publishTickets(changed);
    return changed.map((id) => this.get(id));
  }

  /** The task takes the title and text its issue has now. The agent and model named in the old text stay. */
  takeIssueText(id: string, issue: ImportedIssue): Ticket {
    const row = this.row(id);
    const { title, body } = mapIssueToTicket(issue, row.externalSource!, 'backlog');
    const route = routingTag(row.body);
    const text = route
      ? withRouteTag(body, { agent: route.agent, model: route.model as AgentModelId })
      : body;
    const mark = issueMark(issue);
    this.db
      .update(tickets)
      .set({ externalText: mark, externalNewText: null })
      .where(eq(tickets.id, id))
      .run();
    return this.update(id, { title, body: text }, { byPerson: true });
  }

  /** The task keeps its own text; only a later change of the issue is told again. */
  keepOwnText(id: string): Ticket {
    const { externalNewText } = this.row(id);
    return externalNewText === null
      ? this.get(id)
      : this.publish(
          this.db
            .update(tickets)
            .set({ externalText: externalNewText, externalNewText: null })
            .where(eq(tickets.id, id))
            .returning()
            .get(),
        );
  }

  /**
   * Done from outside the board, where nothing merges: refused while an agent works on the task, and
   * while a run of it has a branch unless the person wants that work left out.
   */
  refuseUnmergedDone(ticket: Ticket, withoutMerging = false): void {
    const facts = runFacts(this.db, [ticket.id]).get(ticket.id);
    if (facts?.live)
      throw conflict(`An agent is still working on ${ticket.key}. Stop it first.`, 'run_active');
    if (facts?.branch && !withoutMerging)
      throw conflict(`${ticket.key} may hold work that is not in the project yet.`, 'merge_required');
  }

  /**
   * `byPerson`: a tickets route, so a move or an edit is the person's triage of an untrusted issue
   * import (a reorder inside its column is not). The pipeline and the roadmap never clear it.
   */
  update(id: string, input: UpdateTicketBody, { byPerson = false }: ByPerson = {}): Ticket {
    const current = this.row(id);
    const { dependsOn, startAt, ...patch } = UpdateTicketBodySchema.parse(input);
    if (patch.status && patch.status !== current.status) this.contenders.refuseWhileOpen(id);
    const blockedBefore = dependsOn ? this.dependenciesOf([id]) : undefined;
    if (patch.persona) patch.persona = resolvePersona(patch.persona);
    assertTestAccountChoice(this.db, current.projectId, patch.testAccount);
    if (patch.labels) patch.labels = this.asSpelled(current.projectId, patch.labels);
    const set: Partial<TicketRow> = { ...patch, updatedAt: new Date() };
    if (startAt !== undefined) set.startAt = startAt === null ? null : new Date(startAt);
    // Who gives it a time wants it done: that is its triage.
    if (startAt) set.externalTriage = false;
    if (!['backlog', 'ready'].includes(patch.status ?? current.status)) set.startAt = null;
    // A label sorts the board and says nothing about the issue's text, so it is no triage either.
    const reorderOnly =
      dependsOn === undefined &&
      !startAt &&
      Object.entries(patch).every(
        ([k, v]) =>
          v === undefined || k === 'position' || k === 'labels' || (k === 'status' && v === current.status),
      );
    if (byPerson && current.externalTriage && !reorderOnly) set.externalTriage = false;
    // Moved to another column without an explicit slot: at the bottom, and in Done on top.
    if (patch.status && patch.status !== current.status && patch.position === undefined) {
      set.position = edgePosition(
        this.db,
        current.projectId,
        patch.status,
        patch.status === 'done' ? 'top' : 'bottom',
      );
    }
    const ticket = this.publish(
      this.db.transaction(() => {
        if (dependsOn) replaceDependencies(this.db, current, dependsOn);
        return this.db.update(tickets).set(set).where(eq(tickets.id, id)).returning().get();
      }),
    );
    if ((patch.status && patch.status !== current.status) || (patch.title && patch.title !== current.title)) {
      this.publishDependents(id);
    }
    if (patch.status && patch.status !== current.status)
      this.emit('moved', ticket, current.status as TicketStatus);
    // A person closed a ticket by hand: the tickets waiting for it may start now (the whole queue
    // when the factory already chains this project); a plain board move starts nothing else.
    if (patch.status === 'done' && current.status !== 'done') {
      this.failedInARow.delete(current.projectId);
      this.dispatchUnblocked(dependentIds(this.db, id));
    } else if (blockedBefore && ticket.status !== 'done') {
      const freed = unblockedSince(this.db, [id], blockedBefore);
      this.dispatchUnblocked(freed);
    }
    return ticket;
  }

  /** Labels as the project writes them already, so that "Bug" and "bug" do not become two. */
  private asSpelled(projectId: string, labels: readonly string[]): string[] {
    if (labels.length === 0) return [];
    const rows = this.db
      .select({ labels: tickets.labels })
      .from(tickets)
      .where(eq(tickets.projectId, projectId))
      .orderBy(asc(tickets.number))
      .all();
    return uniqueLabels(
      labels,
      rows.flatMap((row) => row.labels),
    );
  }

  /** Stores more files for a task and returns its text (`body`, else the saved one) with them listed. */
  async bodyWithFiles(
    id: string,
    body: string | undefined,
    attachments: readonly FactoryAttachmentInput[],
  ): Promise<string> {
    const files = await persistTaskAttachments(this.project(this.row(id).projectId).path, attachments);
    return withAttachedFiles(body ?? this.row(id).body, files);
  }

  /** A person deleted a file given to these tasks: their text says so where it named the file. */
  forgetAttachment(ids: readonly string[], stored: string, name: string): void {
    for (const id of ids) {
      const lines = this.row(id).body.split('\n');
      const body = lines
        .map((line) =>
          line.startsWith(`- \`${stored}\``)
            ? `- ${name}: deleted by the person. There is nothing to open.`
            : line,
        )
        .join('\n');
      this.db.update(tickets).set({ body, updatedAt: new Date() }).where(eq(tickets.id, id)).run();
    }
    this.publishTickets([...ids]);
  }

  /** The tasks that still have work ahead and are given to `persona`. */
  openWith(persona: AgentPersona): number {
    const row = this.db
      .select({ n: count() })
      .from(tickets)
      .where(and(eq(tickets.persona, persona), ne(tickets.status, 'done')))
      .get();
    return row?.n ?? 0;
  }

  /** Gives every open task of a deleted persona to its stand-in; finished ones keep its name. */
  moveOpenTasks(from: AgentPersona, to: AgentPersona): number {
    const rows = this.db
      .update(tickets)
      .set({ persona: to, updatedAt: new Date() })
      .where(and(eq(tickets.persona, from), ne(tickets.status, 'done')))
      .returning({ id: tickets.id })
      .all();
    this.publishTickets(rows.map((r) => r.id));
    return rows.length;
  }

  /** `blockedBy` of the tickets waiting for `id` shows its status and title: republish them. */
  private publishDependents(id: string): void {
    this.publishTickets(dependentIds(this.db, id));
  }

  /** Takes these dependencies away and starts nothing; the caller publishes the tickets. */
  endDependencies(edges: readonly Edge[]): void {
    for (const { ticketId, dependsOnId } of edges)
      this.db
        .delete(ticketDependencies)
        .where(
          and(eq(ticketDependencies.ticketId, ticketId), eq(ticketDependencies.dependsOnId, dependsOnId)),
        )
        .run();
  }

  publishTickets(ids: string[]): void {
    if (ids.length === 0) return;
    const rows = this.db.select().from(tickets).where(inArray(tickets.id, ids)).all();
    for (const ticket of this.withDependencies(rows)) this.emit('ticket', ticket);
  }

  /** Refused (`run_active`) while an agent is still working on the ticket, as the bulk delete refuses it. */
  remove(id: string): void {
    const row = this.row(id);
    const live = this.db
      .select({ id: runs.id })
      .from(runs)
      .where(and(eq(runs.ticketId, id), liveRun()))
      .get();
    if (live || this.startingTickets.has(id))
      throw conflict(`an agent is still working on ${row.key}; stop its run first`, 'run_active');
    this.contenders.refuseWhileOpen(id);
    const waiting = dependentIds(this.db, id);
    const blockedBefore = this.dependenciesOf(waiting);
    // Its runs outlive it (ticketId goes null); a hold they had is nobody's to answer any more.
    for (const run of this.db.select({ id: runs.id }).from(runs).where(eq(runs.ticketId, id)).all()) {
      this.runs.note(run.id, 'ticket_removed', { key: row.key });
    }
    this.db.transaction((tx) => {
      tx.delete(tickets).where(eq(tickets.id, id)).run();
      // A person removed an imported ticket: label sync must not bring the issue back.
      if (row.externalSource && row.externalId) {
        tx.insert(issueTombstones)
          .values({
            projectId: row.projectId,
            externalSource: row.externalSource,
            externalId: row.externalId,
            createdAt: new Date(),
          })
          .onConflictDoNothing()
          .run();
      }
    });
    this.emit('removed', { id, projectId: row.projectId });
    // Their edge to it went with it (ON DELETE CASCADE).
    this.publishTickets(waiting);
    const freed = unblockedSince(this.db, waiting, blockedBefore);
    this.dispatchUnblocked(freed);
  }

  /**
   * Queues a run for the ticket on branch `emberline/<key>-<slug>`; the scheduler starts it when
   * a slot and quota are available. One live run per ticket.
   */
  async start(
    id: string,
    input: StartTicketBody,
    opts: {
      unattended?: boolean;
      /**
       * Appended after the dependency context (e.g. review feedback on an earlier run). A string is
       * clipped to fit the prompt limit; a function gets the room left and builds a section that
       * fits (it may throw to refuse the start).
       */
      extraPromptSection?: string | ((room: number) => string);
      /** The ticket's active run may be one of these when it is idle: it is stopped (system, `reason`) and replaced. */
      replaceIdleRun?: { ids: string[]; reason: string };
    } & ByPerson = {},
  ): Promise<{ ticket: Ticket; run: Run }> {
    const ticket = this.get(id);
    if (this.startingTickets.has(id)) throw conflict('this ticket already has a running agent');
    this.contenders.refuseWhileOpen(id);
    const active = this.runs.activeRunForTicket(id);
    if (active) {
      if (!opts.replaceIdleRun?.ids.includes(active.id))
        throw conflict('this ticket already has a running agent');
      if (active.state === 'rate_limited')
        throw conflict('the run is waiting for its quota — stop it or wait');
      if (active.state !== 'done' && active.state !== 'waiting_input') {
        throw conflict('the run is still working — stop it or wait');
      }
    }
    // Built before anything changes: a section that cannot be built refuses the start cleanly.
    const told = [ticket.id, ...ticket.dependsOn];
    const memory = includesProjectSummary(this.db, ticket);
    const summary = memory ? projectSummary(this.db, ticket.projectId, told) : '';
    const { prompt, summaryLength } = this.startPrompt(
      ticket,
      opts.extraPromptSection ?? '',
      summary,
      memory,
    );
    // So is a mode the run's agent cannot honour (before an idle run is replaced).
    const request = this.runRequest(ticket, input, opts.unattended, prompt);
    this.runs.assertStartable(request.body, request.origin);
    // A person starting it is its triage; an unattended start never is.
    if (opts.byPerson && !opts.unattended && ticket.external?.triage) {
      this.db.update(tickets).set({ externalTriage: false }).where(eq(tickets.id, id)).run();
    }
    this.startingTickets.add(id);
    try {
      if (active && opts.replaceIdleRun)
        await this.runs.stop(active.id, { source: 'system', reason: opts.replaceIdleRun.reason });
      const started = await this.startUnguarded(ticket, input, opts.unattended, prompt);
      // Also when it was left out: only starts that had a summary to give are compared.
      if (memory ? summary : hasProjectSummary(this.db, ticket.projectId, told))
        this.runs.note(started.run.id, 'project_summary', { length: summaryLength });
      return started;
    } finally {
      this.startingTickets.delete(id);
    }
  }

  /**
   * Starts the task with two agents side by side, by a person's choice only. Each gets the same prompt
   * and a branch of its own, and falls back on the persona's other agents, never on the other one.
   */
  async startTwo(id: string, input: StartTwoAgentsBody): Promise<{ ticket: Ticket; runs: Run[] }> {
    const { agents, ...start } = StartTwoAgentsBodySchema.parse(input);
    const ticket = this.get(id);
    this.contenders.refuseWhileOpen(id);
    if (this.startingTickets.has(id) || this.runs.activeRunForTicket(id))
      throw conflict('this ticket already has a running agent');
    const persona = resolvePersona(start.persona ?? ticket.persona);
    // A plan's result is a list of tasks and a check's is a report: neither has two versions to merge.
    if (!hasTwoVersions({ persona, title: ticket.title, prompt: ticket.body ?? '' }))
      throw conflict('Two agents can work only on a task that changes files.', 'two_agents_unsuited');
    if (!existsSync(path.join(this.project(ticket.projectId).path, '.git')))
      throw conflict(
        'Two agents need a git repository, so that each can work on a branch of its own.',
        'two_agents_unsuited',
      );
    for (const choice of agents) this.runs.refuseUnknownModel(choice);
    const chains = agents.map((choice) => resolveRunRoutes(this.db, persona, choice, ticket.projectId));
    const heads = chains.map((chain) => chain[0]!) as [Route, Route];
    if (sameRoute(...heads)) throw badRequest('Choose two different agents, or two models of one agent.');
    const memory = includesProjectSummary(this.db, ticket);
    const summary = memory ? projectSummary(this.db, ticket.projectId, [ticket.id, ...ticket.dependsOn]) : '';
    const { prompt } = this.startPrompt(ticket, '', summary, memory);
    const requests = (['a', 'b'] as const).map((contender, i) => {
      const { body, origin } = this.runRequest(ticket, start, false, prompt);
      const routes = chains[i]!.filter((route) => !sameRoute(route, heads[1 - i]!));
      return { body, origin: { ...origin, contender, routes, routeIndex: 0 } };
    });
    // Both are checked before either starts.
    for (const { body, origin } of requests) this.runs.assertStartable(body, origin);
    if (ticket.external?.triage)
      this.db.update(tickets).set({ externalTriage: false }).where(eq(tickets.id, id)).run();
    this.startingTickets.add(id);
    const started: Run[] = [];
    try {
      for (const { body, origin } of requests) started.push(await this.scheduler.submit(body, origin));
    } catch (error) {
      // One agent alone is not what the person asked for.
      for (const run of started) this.contenders.drop(run.id);
      if (this.get(id).status !== ticket.status) this.moveToTop(id, ticket.status);
      throw error;
    } finally {
      this.startingTickets.delete(id);
    }
    if (ticket.completion) this.db.update(tickets).set({ completion: null }).where(eq(tickets.id, id)).run();
    return { ticket: this.moveToTop(id, 'in_progress'), runs: this.contenders.current(id) };
  }

  /**
   * Starts a branch beside its original (branches.ts), which becomes the first of the two agents on the
   * task. `noted` hears of the branch's run before anyone sees it.
   */
  async startBranch(
    original: Run,
    { prompt, ...from }: Pick<RunOrigin, 'routes' | 'point' | 'conversationOf'> & { prompt: string },
    noted: (run: Run) => void,
  ): Promise<Run> {
    const id = original.ticketId!;
    if (this.startingTickets.has(id)) throw conflict('this ticket is already starting an agent');
    this.startingTickets.add(id);
    try {
      this.contenders.pair(original.id);
      let run: Run;
      try {
        run = await this.scheduler.submit(
          {
            projectId: original.projectId,
            prompt,
            permissionMode: original.permissionMode,
            persona: original.persona,
          },
          {
            ...from,
            routeIndex: 0,
            ticketId: id,
            contender: 'b',
            ...(original.branch ? { branch: original.branch } : {}),
            ...(original.title ? { title: original.title } : {}),
            queued: noted,
          },
        );
      } catch (error) {
        this.contenders.unpair(original.id);
        throw error;
      }
      this.db.update(tickets).set({ completion: null }).where(eq(tickets.id, id)).run();
      this.moveToTop(id, 'in_progress');
      this.contenders.republish(id);
      return this.runs.getRun(run.id);
    } finally {
      this.startingTickets.delete(id);
    }
  }

  /**
   * A person keeps one of the two results, or neither. The kept run goes on as if it had been the only
   * one: once it is finished its checks run, and it merges by itself only where that is turned on.
   */
  keepResult(id: string, runId: string | null): Ticket {
    const { status } = this.row(id);
    const kept = this.contenders.keep(id, runId);
    if (!kept) return status === 'done' ? this.get(id) : this.moveToTop(id, 'backlog');
    this.followRun(id, kept.state);
    if (kept.state === 'done') this.completeRunWhenSettled(kept);
    return this.publish(this.row(id));
  }

  /** One of two results was deleted with its run: the task goes on with the other. */
  private keepWhatIsLeft(): void {
    for (const { ticketId, run } of this.contenders.leftAlone())
      if (!this.startingTickets.has(ticketId) && !this.runs.isBeingDeleted(run.projectId))
        this.keepResult(ticketId, run.id);
  }

  /** The task follows both agents: it is in review once neither is at work any more. */
  private followContender(run: Run, ticketId: string): void {
    const { status } = this.row(ticketId);
    const target = this.contenders.columnFor(ticketId, (runId) => this.scheduler.takingOver(runId));
    if (target && target !== status) this.moveToTop(ticketId, target);
    this.contenders.republish(ticketId);
    // Its slot is free, and nothing of it merges now: the other ready tasks go on meanwhile.
    if ((run.state === 'done' || run.state === 'failed') && this.autoChainProjects.has(run.projectId))
      void this.dispatchNextReadyTicket(run.projectId).catch(() => undefined);
  }

  private async startUnguarded(
    ticket: Ticket,
    input: StartTicketBody,
    unattended: boolean | undefined,
    prompt: string,
  ): Promise<{ ticket: Ticket; run: Run }> {
    const id = ticket.id;
    const request = this.runRequest(ticket, input, unattended, prompt);
    const run = await this.scheduler.submit(request.body, request.origin);
    // A fresh run must signal again; the old completion would hand stale work to dependents. A
    // handoff successor or a resumed session continues the same work and does not come here.
    // moveToTop bumps updatedAt and broadcasts the ticket.
    if (ticket.completion) this.db.update(tickets).set({ completion: null }).where(eq(tickets.id, id)).run();
    return { ticket: this.moveToTop(id, 'in_progress', input.position), run };
  }

  /** The run a ticket start submits. */
  private runRequest(
    ticket: Ticket,
    input: StartTicketBody,
    unattended: boolean | undefined,
    prompt: string,
  ): { body: CreateRunBody; origin: RunOrigin } {
    const { permissionMode = ticket.permissionMode ?? 'auto', persona } = StartTicketBodySchema.parse(input);
    const tag = routingTag(ticket.body ?? '');
    const slug = slugify(ticket.title).slice(0, 40).replace(/-+$/, '');
    return {
      body: {
        projectId: ticket.projectId,
        prompt,
        permissionMode,
        persona: persona ?? ticket.persona,
        ...(tag ? { agent: tag.agent, model: tag.model as AgentModelId } : {}),
      },
      origin: {
        ticketId: ticket.id,
        ...(unattended ? { unattended: 'factory' as const } : {}),
        branch: `emberline/${ticket.key.toLowerCase()}${slug ? `-${slug}` : ''}`,
        title: `${ticket.key} ${ticket.title}`,
      },
    };
  }

  /**
   * The ticket prompt, what its finished direct dependencies handed over, then `extra` (review
   * feedback for a fresh attempt), then the project summary. Kept within the run prompt limit: `extra`
   * is a person's direct feedback, so it gets its room before the dependency context. A string is
   * clipped (never refused); a function builds its section for the room it is given. Last comes what
   * the group tells (`memory`: also its projects and their work). The summary goes in whole or, when
   * the rest leaves no room for it, not at all.
   */
  private startPrompt(
    ticket: Ticket,
    extra: string | ((room: number) => string),
    summary: string,
    memory: boolean,
  ): { prompt: string; summaryLength: number } {
    const plans = planOf(this.db, ticket.id) !== undefined;
    const base = plans ? ticketPrompt(ticket) : this.promptWithExistingTickets(ticket, ticketPrompt(ticket));
    const extraRoom = Math.max(0, RUN_PROMPT_MAX - base.length - 2);
    const built = (typeof extra === 'function' ? extra(extraRoom) : extra).trim();
    const section = built && extraRoom > 1 ? clipText(built, extraRoom) : '';
    const reserved = section ? section.length + 2 : 0;
    const withDeps = this.promptWithDependencyContext(ticket, base, RUN_PROMPT_MAX - reserved);
    const task = section ? `${withDeps}\n\n${section}` : withDeps;
    if (plans) {
      // The projects and their tasks, instead of what an agent of one project is told of the others.
      const projects = groupPlanContext(
        this.db,
        ticket.projectId,
        ticket.id,
        RUN_PROMPT_MAX - task.length - 2,
      );
      return { prompt: projects ? `${task}\n\n${projects}` : task, summaryLength: 0 };
    }
    const group = groupContext(this.db, ticket.projectId, {
      dependsOn: ticket.dependsOn,
      leaveOut: [ticket.id],
      memory,
      max: RUN_PROMPT_MAX - task.length - 2,
    });
    const told = group ? `\n\n${group}` : '';
    const fits = summary !== '' && task.length + 2 + summary.length + told.length <= RUN_PROMPT_MAX;
    return {
      prompt: `${task}${fits ? `\n\n${summary}` : ''}${told}`,
      summaryLength: fits ? summary.length : 0,
    };
  }

  /** A planning (`product_owner`) ticket's prompt plus the project's other tickets, so it writes no duplicates. */
  private promptWithExistingTickets(ticket: Ticket, base: string): string {
    if (ticket.persona !== 'product_owner') return base;
    const rows = this.db
      .select({ key: tickets.key, title: tickets.title, status: tickets.status })
      .from(tickets)
      .where(and(eq(tickets.projectId, ticket.projectId), ne(tickets.id, ticket.id)))
      .orderBy(desc(tickets.createdAt))
      .all();
    const room = Math.min(EXISTING_TICKETS_MAX, RUN_PROMPT_MAX - base.length - 2);
    const section = room > 0 ? existingTicketsSection(rows, room) : '';
    return section ? `${base}\n\n${section}` : base;
  }

  /**
   * The ticket prompt plus what its finished direct dependencies handed over (summary, handoff),
   * for every agent. Kept within `max` (the run prompt limit).
   */
  private promptWithDependencyContext(ticket: Ticket, base: string, max: number): string {
    if (ticket.dependsOn.length === 0) return base;
    const finished = this.db
      .select({ key: tickets.key, title: tickets.title, completion: tickets.completion })
      .from(tickets)
      // What another project handed over comes with the rest about the group.
      .where(and(inArray(tickets.id, ticket.dependsOn), eq(tickets.projectId, ticket.projectId)))
      .all()
      .flatMap((dep) =>
        dep.completion ? [{ key: dep.key, title: dep.title, completion: dep.completion }] : [],
      );
    const room = Math.min(DEPENDENCY_SECTION_MAX, max - base.length - 2);
    const section = room > 0 ? dependencyContextSection(finished, room) : '';
    return section ? `${base}\n\n${section}` : base;
  }

  /**
   * Sends a follow-up prompt (Review -> In progress): typed into the live session, or, when the
   * latest run's process has ended, delivered by resuming its Claude session. Files go to the
   * worktree of the run that gets it.
   */
  async prompt(
    id: string,
    message: string,
    attachments: readonly ProjectMaterial[] = [],
  ): Promise<{ ticket: Ticket; run: Run }> {
    const ticket = this.get(id);
    this.contenders.refuseWhileOpen(id);
    const active = this.runs.activeRunForTicket(id);
    const send = (to: Run, deliver: (text: string) => Promise<Run>) =>
      sendWithFiles(to.worktreePath, message, attachments, deliver);
    let run: Run;
    if (active && !active.endedAt && active.state !== 'queued') {
      // Typed into the live session, or a one-shot CLI that has exited is respawned with it.
      run = await send(active, (text) => this.runs.prompt(active.id, text));
    } else if (active?.state === 'queued') {
      throw conflict('the agent has not started yet; it is queued');
    } else if (active) {
      // Rate limited with its process gone: continue it now with this prompt.
      run = await send(active, (text) => this.runs.resume(active.id, text));
    } else {
      const latest = this.runs.latestRunForTicket(id);
      if (!latest?.resumable) throw conflict('no agent session to continue for this ticket; start a new run');
      run = await send(latest, (text) => this.runs.resume(latest.id, text));
    }
    return { ticket: ticket.status === 'in_progress' ? ticket : this.moveToTop(id, 'in_progress'), run };
  }

  private followRun(ticketId: string, state: Run['state']): void {
    const row = this.db.select().from(tickets).where(eq(tickets.id, ticketId)).get();
    const target = row ? columnForRun(row.status as TicketStatus, state) : null;
    if (target) this.moveToTop(ticketId, target);
  }

  /** Or to the place a person chose. */
  private moveToTop(id: string, status: TicketStatus, place?: number): Ticket {
    const row = this.row(id);
    const position = place ?? edgePosition(this.db, row.projectId, status, 'top');
    const ticket = this.publish(
      this.db
        .update(tickets)
        // Only what waits can start by itself.
        .set({
          status,
          position,
          updatedAt: new Date(),
          ...(status === 'backlog' || status === 'ready' ? {} : { startAt: null }),
        })
        .where(eq(tickets.id, id))
        .returning()
        .get(),
    );
    if (status !== row.status) this.publishDependents(id);
    if (status === 'done') this.failedInARow.delete(row.projectId);
    if (status !== row.status) this.emit('moved', ticket, row.status as TicketStatus);
    return ticket;
  }

  private publish(row: TicketRow): Ticket {
    const ticket = this.withDependencies([row])[0] as Ticket;
    this.emit('ticket', ticket);
    return ticket;
  }

  private row(id: string): TicketRow {
    const row = this.db.select().from(tickets).where(eq(tickets.id, id)).get();
    if (!row) throw notFound('no such ticket');
    return row;
  }

  private project(id: string) {
    const project = this.db.select().from(projects).where(eq(projects.id, id)).get();
    if (!project) throw notFound('no such project');
    return project;
  }
}
