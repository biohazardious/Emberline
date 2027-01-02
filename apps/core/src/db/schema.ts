import type {
  AnalysisArea,
  AnalysisScope,
  AnalysisStep,
  AnalysisTopic,
  AssistantMessage,
  AssistantProposal,
  AssistantPushTarget,
  AssistantReport,
  AssistantRoute,
  Contender,
  EndpointApi,
  EndpointCheck,
  EndpointKind,
  Deployment,
  EndpointModel,
  FindingLevel,
  GroupPlanTask,
  NextMessage,
  PermissionMode,
  Route,
  TicketCompletion,
  RemovedOutcome,
  RunBilling,
} from '@emberline/protocol';
import { sql } from 'drizzle-orm';
import {
  check,
  customType,
  index,
  integer,
  primaryKey,
  real,
  sqliteTable,
  text,
  uniqueIndex,
} from 'drizzle-orm/sqlite-core';
import type { StoredFile } from '../assistant/files.js';
import type { UsageSoFar } from '../runs/transcript-usage.js';
import { openSecret, sealSecret } from '../secrets/box.js';

/** Free-form key/value settings (JSON values). */
/** Times are ISO texts. */
export interface StoredReminder {
  at: string;
  /** The question it is about: `attention.occurrence`. */
  occurrence: string;
  setAt: string;
  /** It was due, and the person was told again. */
  told: boolean;
}

export const settings = sqliteTable('settings', {
  key: text('key').primaryKey(),
  value: text('value', { mode: 'json' }).$type<unknown>().notNull(),
});

/** The token, sealed at rest (enc:v1:, secrets/box.ts). Random nonces: never filter by it. */
const secretText = customType<{ data: string; driverData: string }>({
  dataType: () => 'text',
  toDriver: (v) => sealSecret(v),
  fromDriver: (v) => openSecret(v),
});

/**
 * Forge accounts: one per server host. The token is stored like the other secrets (encrypted at
 * rest, secrets/box.ts) and never returned by the API.
 */
export const forgeAccounts = sqliteTable(
  'forge_accounts',
  {
    id: text('id').primaryKey(),
    provider: text('provider', { enum: ['github', 'gitlab', 'gitea', 'azure'] }).notNull(),
    /** Web origin (+ optional sub-path), normalised: `https://github.com`. */
    serverUrl: text('server_url').notNull(),
    apiUrl: text('api_url').notNull(),
    username: text('username'),
    token: secretText('token').notNull(),
    createdAt: integer('created_at', { mode: 'timestamp_ms' }).notNull(),
    updatedAt: integer('updated_at', { mode: 'timestamp_ms' }).notNull(),
  },
  (t) => [uniqueIndex('forge_accounts_server_url_idx').on(t.serverUrl)],
);

/**
 * Servers that run models on the user's own hardware. `id` is part of the ids of their models
 * (`local/<id>/<model>`), so it never changes. The key is sealed at rest and never returned by the API.
 */
export const modelEndpoints = sqliteTable('model_endpoints', {
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  kind: text('kind').$type<EndpointKind>().notNull(),
  /** `http(s)://host[:port][/path]`, without `/v1`. */
  baseUrl: text('base_url').notNull(),
  apiKey: secretText('api_key'),
  apis: text('apis', { mode: 'json' }).$type<EndpointApi[]>().notNull(),
  models: text('models', { mode: 'json' }).$type<EndpointModel[]>().notNull(),
  maxParallel: integer('max_parallel').notNull().default(1),
  lastCheck: text('last_check', { mode: 'json' }).$type<EndpointCheck>(),
  createdAt: integer('created_at', { mode: 'timestamp_ms' }).notNull(),
  updatedAt: integer('updated_at', { mode: 'timestamp_ms' }).notNull(),
});

/**
 * One row per paged attention occurrence (`Run.attention.occurrence`): a logged occurrence is never
 * paged again, across restarts too. Rows older than 30 days are pruned daily.
 */
export const notificationLog = sqliteTable('notification_log', {
  occurrence: text('occurrence').primaryKey(),
  event: text('event').notNull(),
  sentAt: integer('sent_at', { mode: 'timestamp_ms' }).notNull(),
  outcome: text('outcome', { enum: ['sent', 'suppressed', 'failed', 'held'] }).notNull(),
});

/** Login sessions. `id` is the SHA-256 of the cookie token; the token itself is never stored. */
/** Browsers that get notifications over Web Push. Address and secret together let anyone send to one. */
export const pushDevices = sqliteTable('push_devices', {
  /** SHA-256 of the endpoint, base64url. */
  id: text('id').primaryKey(),
  endpoint: secretText('endpoint').notNull(),
  p256dh: text('p256dh').notNull(),
  auth: secretText('auth').notNull(),
  name: text('name').notNull(),
  createdAt: integer('created_at', { mode: 'timestamp_ms' }).notNull(),
});

export const sessions = sqliteTable('sessions', {
  id: text('id').primaryKey(),
  createdAt: integer('created_at', { mode: 'timestamp_ms' }).notNull(),
  expiresAt: integer('expires_at', { mode: 'timestamp_ms' }).notNull(),
  userAgent: text('user_agent'),
  /** The client address that signed in (`request.ip`); a session is only valid from it. Null: from before 0.3.3. */
  clientIp: text('client_ip'),
  /** sha256 of the per-login key the browser keeps in localStorage. Null: from before 0.5.0, sign in again. */
  keyHash: text('key_hash'),
});

export const projects = sqliteTable('projects', {
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  slug: text('slug').notNull().unique(),
  repoUrl: text('repo_url'),
  defaultBranch: text('default_branch').notNull().default('main'),
  /** Absolute path inside the shared workspaces volume. */
  path: text('path').notNull(),
  /** Factory metadata: application type & structured tech stack. */
  appType: text('app_type').notNull().default('custom'),
  description: text('description').notNull().default(''),
  techStack: text('tech_stack', { mode: 'json' }).$type<Record<string, string> | null>(),
  createdAt: integer('created_at', { mode: 'timestamp_ms' }).notNull(),
  /** Which SSH key an ssh remote uses: Emberline's shared key or this project's own (ssh-keys/store.ts). */
  sshKeyChoice: text('ssh_key_choice', { enum: ['shared', 'own'] })
    .notNull()
    .default('shared'),
  /** When a person archived it (project-archive.ts); null while it is in use. */
  archivedAt: integer('archived_at', { mode: 'timestamp_ms' }),
});

/**
 * SSH keys core authenticates with to ssh remotes: at most one shared key (`scope` = 'shared') and
 * one per project (`scope` = the project id, `projectId` set, deleted with the project). The private
 * key is sealed like the other secrets (enc:v1:, secrets/box.ts) and only opened in memory.
 */
export const sshKeys = sqliteTable(
  'ssh_keys',
  {
    id: text('id').primaryKey(),
    scope: text('scope').notNull().unique(),
    projectId: text('project_id').references(() => projects.id, { onDelete: 'cascade' }),
    algorithm: text('algorithm', { enum: ['ed25519'] }).notNull(),
    /** The OpenSSH public line: `ssh-ed25519 AAAA… emberline` (or `emberline-<project slug>`). */
    publicKey: text('public_key').notNull(),
    /** `SHA256:…` as `ssh-keygen -l` prints it. */
    fingerprint: text('fingerprint').notNull(),
    privateKeyEnc: text('private_key_enc').notNull(),
    createdAt: integer('created_at', { mode: 'timestamp_ms' }).notNull(),
  },
  (t) => [
    check(
      'ssh_keys_scope_check',
      sql`(${t.scope} = 'shared' and ${t.projectId} is null) or ${t.scope} = ${t.projectId}`,
    ),
  ],
);

/**
 * Test logins of a project's own app, for checks in the browser. The password is sealed at rest and
 * goes only to the agent of a run that may use it (test-accounts/store.ts).
 */
export const testAccounts = sqliteTable(
  'test_accounts',
  {
    id: text('id').primaryKey(),
    projectId: text('project_id')
      .notNull()
      .references(() => projects.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    username: text('username').notNull(),
    password: secretText('password').notNull(),
    note: text('note').notNull().default(''),
    createdAt: integer('created_at', { mode: 'timestamp_ms' }).notNull(),
    updatedAt: integer('updated_at', { mode: 'timestamp_ms' }).notNull(),
  },
  (t) => [index('test_accounts_project_idx').on(t.projectId)],
);

/**
 * Values the project's compose file asks for, entered by a person. Sealed at rest; they go only into
 * the environment of core's own `docker compose` commands (docker/compose-values.ts).
 */
export const composeValues = sqliteTable(
  'compose_values',
  {
    projectId: text('project_id')
      .notNull()
      .references(() => projects.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    value: secretText('value').notNull(),
    updatedAt: integer('updated_at', { mode: 'timestamp_ms' }).notNull(),
  },
  (t) => [primaryKey({ columns: [t.projectId, t.name] })],
);

/**
 * Host keys a person trusted for an ssh remote (the pinned GitHub, GitLab and Bitbucket keys are
 * not stored: @emberline/protocol's PINNED_SSH_HOST_KEYS). `host` is lower case; `key` the base64 blob.
 */
export const sshHostKeys = sqliteTable(
  'ssh_host_keys',
  {
    host: text('host').notNull(),
    port: integer('port').notNull().default(22),
    keyType: text('key_type').notNull(),
    key: text('key').notNull(),
    fingerprint: text('fingerprint').notNull(),
    trustedAt: integer('trusted_at', { mode: 'timestamp_ms' }).notNull(),
  },
  (t) => [primaryKey({ columns: [t.host, t.port, t.keyType] })],
);

/** Per-project settings as one JSON document (issue sync, and the wizard's `gates`). */
export const projectSettings = sqliteTable('project_settings', {
  projectId: text('project_id')
    .primaryKey()
    .references(() => projects.id, { onDelete: 'cascade' }),
  settings: text('settings', { mode: 'json' }).$type<Record<string, unknown>>().notNull(),
});

/**
 * The approved `.emberline/worktree.yml` of a project: runs always use this content, never the
 * file in the workspace, until a person approves a changed version. The wizard's own file is
 * stored as approved at creation.
 */
export const projectWorktreeConfig = sqliteTable('project_worktree_config', {
  projectId: text('project_id')
    .primaryKey()
    .references(() => projects.id, { onDelete: 'cascade' }),
  content: text('content').notNull(),
  sha256: text('sha256').notNull(),
  approvedAt: integer('approved_at', { mode: 'timestamp_ms' }).notNull(),
  approvedBy: text('approved_by').notNull(),
});

/**
 * Issues whose imported ticket a person deleted: label sync does not import them again. A manual
 * import of the issue removes its tombstone.
 */
export const issueTombstones = sqliteTable(
  'issue_tombstones',
  {
    projectId: text('project_id')
      .notNull()
      .references(() => projects.id, { onDelete: 'cascade' }),
    externalSource: text('external_source', { enum: ['github', 'gitlab', 'gitea', 'azure'] }).notNull(),
    externalId: text('external_id').notNull(),
    createdAt: integer('created_at', { mode: 'timestamp_ms' }).notNull(),
  },
  (t) => [primaryKey({ columns: [t.projectId, t.externalSource, t.externalId] })],
);

/** Board tickets (docs/DESIGN.md §3.4). The column mirrors the latest run while one is active. */
export const tickets = sqliteTable(
  'tickets',
  {
    id: text('id').primaryKey(),
    projectId: text('project_id')
      .notNull()
      .references(() => projects.id, { onDelete: 'cascade' }),
    /** Per-project sequence number behind the key (EMB-<number>). */
    number: integer('number').notNull(),
    key: text('key').notNull(),
    title: text('title').notNull(),
    body: text('body').notNull().default(''),
    persona: text('persona').notNull().default('coder'),
    /** The permission mode a person chose for the task (null: the default). */
    permissionMode: text('permission_mode').$type<PermissionMode>(),
    /** Which test account its agent signs in with (`TestAccountChoice`); null when nobody chose. */
    testAccount: text('test_account'),
    /** When it starts by itself, once. */
    startAt: integer('start_at', { mode: 'timestamp_ms' }),
    status: text('status').notNull(),
    priority: integer('priority').notNull().default(1),
    /** What a person sorts the board by; the labels of an issue are in `externalLabels`. */
    labels: text('labels', { mode: 'json' }).$type<string[]>().notNull().default([]),
    position: real('position').notNull(),
    /** Agent-ticket generation: 0 = created by a person, n + 1 = created by a run of a depth-n ticket. */
    depth: integer('depth').notNull().default(0),
    /** Latest `ticket_complete` signal: { runId, summary, handoff, blockers, at }. */
    completion: text('completion', { mode: 'json' }).$type<TicketCompletion>(),
    /** Issue link (null for tickets created on the board): provider, the provider's stable id, visible number. */
    externalSource: text('external_source', { enum: ['github', 'gitlab', 'gitea', 'azure'] }),
    externalId: text('external_id'),
    externalNumber: integer('external_number'),
    externalUrl: text('external_url'),
    externalState: text('external_state', { enum: ['open', 'closed'] }),
    externalLabels: text('external_labels', { mode: 'json' }).$type<string[]>(),
    externalSyncedAt: integer('external_synced_at', { mode: 'timestamp_ms' }),
    /** Mark of the issue's title and text the task was made from; null for one imported before there were marks. */
    externalText: text('external_text'),
    /** Mark of its text now, when that is another one and a person has not decided about it. */
    externalNewText: text('external_new_text'),
    /**
     * Label sync imported it from an author not in trustedAuthors: no automatic dispatch starts it
     * until a person moves or edits it (which clears this).
     */
    externalTriage: integer('external_triage', { mode: 'boolean' }).notNull().default(false),
    createdAt: integer('created_at', { mode: 'timestamp_ms' }).notNull(),
    updatedAt: integer('updated_at', { mode: 'timestamp_ms' }).notNull(),
  },
  (t) => [
    uniqueIndex('tickets_project_number_idx').on(t.projectId, t.number),
    // The board lists a project's tickets in position order without a sort step.
    index('tickets_project_position_idx').on(t.projectId, t.position),
    // One ticket per issue: the guard that makes imports idempotent, also under concurrent imports.
    uniqueIndex('tickets_external_idx').on(t.projectId, t.externalSource, t.externalId),
  ],
);

/** How a finished run was closed: by a person, or `planned` when all it did was work on the plan. */
export type RunResolution = 'merged' | 'dismissed' | 'planned' | 'undone' | 'not_kept';

/** One agent session working on a project, optionally for a ticket. */
export const runs = sqliteTable(
  'runs',
  {
    id: text('id').primaryKey(),
    projectId: text('project_id')
      .notNull()
      .references(() => projects.id, { onDelete: 'cascade' }),
    ticketId: text('ticket_id').references(() => tickets.id, { onDelete: 'set null' }),
    agent: text('agent').notNull(),
    persona: text('persona').notNull().default('coder'),
    state: text('state').notNull(),
    prompt: text('prompt').notNull().default(''),
    permissionMode: text('permission_mode').notNull().default('default'),
    branch: text('branch'),
    worktreePath: text('worktree_path').notNull(),
    /** Display title for the agent terminal (e.g. "DP-1 Fix login"); null uses the project name. */
    title: text('title'),
    ptydSessionId: text('ptyd_session_id'),
    agentSessionId: text('agent_session_id'),
    transcriptPath: text('transcript_path'),
    /** SHA-256 of the per-run hook token; the token only lives in the agent's env. */
    hookTokenHash: text('hook_token_hash').notNull(),
    lastEvent: text('last_event'),
    stateChangedAt: integer('state_changed_at', { mode: 'timestamp_ms' }).notNull(),
    createdAt: integer('created_at', { mode: 'timestamp_ms' }).notNull(),
    endedAt: integer('ended_at', { mode: 'timestamp_ms' }),
    /** Set when a user stopped the run; a cancelled run never resumes or turns `done` again. */
    cancelledAt: integer('cancelled_at', { mode: 'timestamp_ms' }),
    /** Automatic retries after temporary provider errors since the last finished turn. */
    autoRetryCount: integer('auto_retry_count').notNull().default(0),
    /** When the scheduler retries the run (it waits as `rate_limited` until then); null otherwise. */
    autoRetryAt: integer('auto_retry_at', { mode: 'timestamp_ms' }),
    /** Model the run started with; null on rows from before 0.2.0 (read from the prompt's route tag). */
    model: text('model'),
    /** `login` (the CLI's sign-in) or `api_key` (the key from Settings). */
    credential: text('credential').notNull().default('login'),
    /** Fallback chain snapshot taken at enqueue (`Route[]`); `[]` on legacy rows. */
    routes: text('routes', { mode: 'json' })
      .$type<Route[]>()
      .notNull()
      .default(sql`'[]'`),
    /** Index into `routes` of the route this run uses. */
    routeIndex: integer('route_index').notNull().default(0),
    /** Run this one took over from after a quota handoff. */
    predecessorRunId: text('predecessor_run_id'),
    /** Successor that took over; a handed-off run is `done` but did not finish its work. */
    handedOffTo: text('handed_off_to'),
    /** Automatic handoffs so far in this ticket attempt (copied +1 to a successor). */
    handoffCount: integer('handoff_count').notNull().default(0),
    /** When a person last looked at the finished run; counts only from its latest state change on. */
    seenAt: integer('seen_at', { mode: 'timestamp_ms' }),
    /** When a person merged or dismissed the finished run; counts only from its latest state change on. */
    resolvedAt: integer('resolved_at', { mode: 'timestamp_ms' }),
    /**
     * Which of the two agents on one task this run is, until a person keeps one result. While it is set
     * the run never merges; the result that was not kept has it for good (tickets/contenders.ts).
     */
    contender: text('contender').$type<Contender>(),
    /** How it was closed, with `resolvedAt`. */
    resolution: text('resolution').$type<RunResolution>(),
    /** The run's work as it was when a person last asked for changes (review/snapshot.ts). */
    reviewedCommit: text('reviewed_commit'),
    reviewedAt: integer('reviewed_at', { mode: 'timestamp_ms' }),
    /** What a person wrote for the agent's next turn, until it is delivered (runs/next-message.ts). */
    nextMessage: text('next_message', { mode: 'json' }).$type<NextMessage>(),
    /** Until when a person let its question rest (runs/reminders.ts). */
    reminder: text('reminder', { mode: 'json' }).$type<StoredReminder>(),
  },
  (t) => [
    // A project's runs by age (usage by day); its prefix serves every project_id lookup.
    index('runs_project_created_idx').on(t.projectId, t.createdAt),
    // A ticket's latest or active run: the board card and the review-ready check.
    index('runs_ticket_created_idx').on(t.ticketId, t.createdAt),
    // Scheduler sweeps by state, /metrics counts per state, and event retention's age cut-off.
    index('runs_state_changed_idx').on(t.state, t.stateChangedAt),
    // The few runs that every look at the open ones wants, among all the finished.
    index('runs_open_idx')
      .on(t.createdAt)
      .where(sql`${t.endedAt} is null`),
    index('runs_session_idx')
      .on(t.ptydSessionId)
      .where(sql`${t.ptydSessionId} is not null`),
    index('runs_next_message_idx')
      .on(t.id)
      .where(sql`${t.nextMessage} is not null`),
    index('runs_reminder_idx')
      .on(t.id)
      .where(sql`${t.reminder} is not null`),
  ],
);

/** The files as an agent left them at the end of a turn; a branch of the run starts there (runs/points.ts). */
export const runPoints = sqliteTable(
  'run_points',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    runId: text('run_id')
      .notNull()
      .references(() => runs.id, { onDelete: 'cascade' }),
    at: integer('at', { mode: 'timestamp_ms' }).notNull(),
    /** The branch's tip then, and the files on top of it (the same commit when all was committed). */
    head: text('head').notNull(),
    commit: text('commit').notNull(),
  },
  (t) => [index('run_points_run_idx').on(t.runId)],
);

export const runEvents = sqliteTable(
  'run_events',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    runId: text('run_id')
      .notNull()
      .references(() => runs.id, { onDelete: 'cascade' }),
    ts: integer('ts', { mode: 'timestamp_ms' }).notNull(),
    source: text('source').notNull(),
    type: text('type').notNull(),
    /** New state when this event caused a transition. */
    state: text('state'),
    payload: text('payload', { mode: 'json' }).$type<unknown>(),
  },
  (t) => [
    index('run_events_run_idx').on(t.runId, t.id),
    index('run_events_type_run_idx').on(t.type, t.runId),
    // State-changing events only: the bounds behind run attention read these, not every hook event.
    index('run_events_state_idx')
      .on(t.runId, t.id)
      .where(sql`${t.state} IS NOT NULL`),
  ],
);

/**
 * What event retention (runs/event-retention.ts) removed from a finished run, so its usage totals
 * survive the rows: tool calls counted from the deleted `PreToolUse` events and the transcript's token
 * totals when it was readable (null: telemetry estimates from the tool calls). `throughEventId` is the
 * newest event the last pass covered; a run resumed after it is compacted again once it ages out.
 */
export const runEventCompactions = sqliteTable('run_event_compactions', {
  runId: text('run_id')
    .primaryKey()
    .references(() => runs.id, { onDelete: 'cascade' }),
  compactedAt: integer('compacted_at', { mode: 'timestamp_ms' }).notNull(),
  throughEventId: integer('through_event_id').notNull(),
  eventsRemoved: integer('events_removed').notNull(),
  toolCalls: integer('tool_calls').notNull(),
  inputTokens: integer('input_tokens'),
  outputTokens: integer('output_tokens'),
  cachedTokens: integer('cached_tokens'),
});

/**
 * What was counted of a run's transcript, and how far it was read (runs/transcript-usage.ts): after a
 * restart only the rest is read. `file` and `ino` tell a transcript that is not the one it was.
 */
export const runTranscriptUsage = sqliteTable('run_transcript_usage', {
  runId: text('run_id')
    .primaryKey()
    .references(() => runs.id, { onDelete: 'cascade' }),
  file: text('file').notNull(),
  ino: integer('ino').notNull(),
  readTo: integer('read_to').notNull(),
  soFar: text('so_far', { mode: 'json' }).$type<UsageSoFar>().notNull(),
});

/**
 * What is still told about a run after it was removed (runs/removed-runs.ts): old finished runs are
 * cleaned up, but the project summary, usage by day, the daily run limit and the away report look
 * further back than the runs that are kept.
 */
export const removedRuns = sqliteTable(
  'removed_runs',
  {
    runId: text('run_id').primaryKey(),
    projectId: text('project_id')
      .notNull()
      .references(() => projects.id, { onDelete: 'cascade' }),
    ticketId: text('ticket_id'),
    agent: text('agent').notNull(),
    persona: text('persona'),
    state: text('state').notNull(),
    predecessorRunId: text('predecessor_run_id'),
    createdAt: integer('created_at', { mode: 'timestamp_ms' }).notNull(),
    /** Its telemetry when it was removed. */
    inputTokens: integer('input_tokens').notNull(),
    outputTokens: integer('output_tokens').notNull(),
    cachedTokens: integer('cached_tokens').notNull(),
    toolCalls: integer('tool_calls').notNull(),
    durationSec: integer('duration_sec').notNull(),
    isEstimated: integer('is_estimated', { mode: 'boolean' }).notNull(),
    /** Length of the project summary its prompt had (0: none); null when that was not noted. */
    summaryLength: integer('summary_length'),
    /** Its newest merge note (`merge_undone` when its work was taken out again), if any. */
    mergeNote: text('merge_note'),
    mergeNoteAt: integer('merge_note_at', { mode: 'timestamp_ms' }),
    /** The start of its last message, for a task whose agent signalled no summary. */
    lastMessage: text('last_message'),
    /** Its news for the away report, when the automatic clean-up removed it. */
    outcome: text('outcome').$type<RemovedOutcome>(),
    outcomeAt: integer('outcome_at', { mode: 'timestamp_ms' }),
  },
  (t) => [
    index('removed_runs_project_created_idx').on(t.projectId, t.createdAt),
    index('removed_runs_outcome_idx').on(t.outcomeAt),
    index('removed_runs_ticket_idx').on(t.ticketId),
  ],
);

/** Tokens and cost of a task's run, kept after the run and its log are gone (usage/ticket-usage.ts). */
export const runUsage = sqliteTable(
  'run_usage',
  {
    /** No foreign key: the row outlives its run on purpose. */
    runId: text('run_id').primaryKey(),
    ticketId: text('ticket_id')
      .notNull()
      .references(() => tickets.id, { onDelete: 'cascade' }),
    agent: text('agent').notNull(),
    billing: text('billing').$type<RunBilling>().notNull(),
    /** False when its agent's log has no token counts. */
    measured: integer('measured', { mode: 'boolean' }).notNull(),
    inputTokens: integer('input_tokens').notNull(),
    outputTokens: integer('output_tokens').notNull(),
    cacheReadTokens: integer('cache_read_tokens').notNull(),
    cacheWriteTokens: integer('cache_write_tokens').notNull(),
    /** Estimated from list prices; null when it is not billed per token or a price is not known. */
    costUsd: real('cost_usd'),
    measuredAt: integer('measured_at', { mode: 'timestamp_ms' }).notNull(),
  },
  (t) => [index('run_usage_ticket_idx').on(t.ticketId)],
);

/**
 * What the agents cost in each month, from list prices (usage/costs.ts): a row for each run and month,
 * and one for the answers Emberline asks an agent for without a run. Kept when the run or its project
 * is deleted: the money is spent.
 */
export const costs = sqliteTable(
  'costs',
  {
    /** The run's id, or `answers`. */
    source: text('source').notNull(),
    /** The project of the run, also once both are gone; null for answers that belong to none. */
    projectId: text('project_id'),
    /** YYYY-MM, by core's time zone. */
    month: text('month').notNull(),
    agent: text('agent').notNull(),
    billing: text('billing').$type<RunBilling>().notNull(),
    /** Also for work a plan covers: what it would have cost. */
    usd: real('usd').notNull(),
    /** Some of it has no token counts, or a model without a known price. */
    unpriced: integer('unpriced', { mode: 'boolean' }).notNull(),
    updatedAt: integer('updated_at', { mode: 'timestamp_ms' }).notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.source, t.month, t.agent, t.billing] }),
    index('costs_month_idx').on(t.month),
  ],
);

/**
 * Exhausted usage windows per lane (agent + credential + pool). A window with `resumedAt` null
 * pauses dispatch on its lane until `resumeAt`; timers are derived from these rows, so they
 * survive restarts.
 */
export const quotaWindows = sqliteTable(
  'quota_windows',
  {
    id: text('id').primaryKey(),
    /** Lane the window blocks; pool `*` blocks every pool of the agent + credential. */
    agent: text('agent').notNull().default('claude'),
    credential: text('credential').notNull().default('login'),
    pool: text('pool').notNull().default('*'),
    /** Approximate window start (reset - 5h) when the reset time is known. */
    startedAt: integer('started_at', { mode: 'timestamp_ms' }),
    exhaustedAt: integer('exhausted_at', { mode: 'timestamp_ms' }).notNull(),
    resetsAt: integer('resets_at', { mode: 'timestamp_ms' }),
    resumeAt: integer('resume_at', { mode: 'timestamp_ms' }).notNull(),
    /** hook | screen | probe */
    source: text('source').notNull(),
    message: text('message'),
    /** Run whose limit opened the window. */
    runId: text('run_id'),
    resumedAt: integer('resumed_at', { mode: 'timestamp_ms' }),
  },
  (t) => [
    // Open pauses (`resumed_at is null`) by their resume time: the scheduler's every pass and its re-armed timer.
    index('quota_windows_open_idx').on(t.resumedAt, t.resumeAt),
    // A limit hit looks up its lane's open and latest window.
    index('quota_windows_lane_idx').on(t.agent, t.credential, t.pool, t.exhaustedAt),
  ],
);

/** Recurring cron jobs that automatically spawn agent runs on a schedule (Phase 2.2). */
export const scheduledJobs = sqliteTable(
  'scheduled_jobs',
  {
    id: text('id').primaryKey(),
    projectId: text('project_id')
      .notNull()
      .references(() => projects.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    cronExpr: text('cron_expr').notNull(),
    prompt: text('prompt').notNull(),
    permissionMode: text('permission_mode').notNull().default('acceptEdits'),
    enabled: integer('enabled', { mode: 'boolean' }).notNull().default(true),
    /** IANA zone; null means core's configured zone. */
    timeZone: text('time_zone'),
    overlapPolicy: text('overlap_policy').notNull().default('skip'),
    /** The agent its runs use; null follows the persona's routes. */
    agent: text('agent'),
    model: text('model').notNull().default('auto'),
    persona: text('persona').notNull().default('coder'),
    /** False: only its web address or a person starts it. */
    onSchedule: integer('on_schedule', { mode: 'boolean' }).notNull().default(true),
    /** SHA-256 of the web address's secret; null: the web address is off. */
    hookSecretHash: text('hook_secret_hash'),
    /** The last start through the web address was accepted then (also one that failed afterwards). */
    hookLastUsedAt: integer('hook_last_used_at', { mode: 'timestamp_ms' }),
    lastRunId: text('last_run_id').references(() => runs.id, { onDelete: 'set null' }),
    lastRunAt: integer('last_run_at', { mode: 'timestamp_ms' }),
    /** Why its last start failed; null once one worked again. */
    lastError: text('last_error'),
    nextRunAt: integer('next_run_at', { mode: 'timestamp_ms' }).notNull(),
    createdAt: integer('created_at', { mode: 'timestamp_ms' }).notNull(),
  },
  (t) => [index('scheduled_jobs_project_idx').on(t.projectId)],
);

/** The times a scheduled job was due or started by hand, the newest 50 of each, and what came of them. */
export const scheduledJobStarts = sqliteTable(
  'scheduled_job_starts',
  {
    id: text('id').primaryKey(),
    jobId: text('job_id')
      .notNull()
      .references(() => scheduledJobs.id, { onDelete: 'cascade' }),
    at: integer('at', { mode: 'timestamp_ms' }).notNull(),
    /** `skipped`: the run before was still going. */
    outcome: text('outcome', { enum: ['started', 'skipped', 'failed'] }).notNull(),
    /** Null also when the clean-up deleted the run. */
    runId: text('run_id').references(() => runs.id, { onDelete: 'set null' }),
    /** Why it could not start. */
    reason: text('reason'),
  },
  (t) => [
    index('scheduled_job_starts_job_idx').on(t.jobId, t.at),
    index('scheduled_job_starts_run_idx').on(t.runId),
  ],
);

/** Persistent line comments on a run's diff (Phase 4 code review). */
export const reviewComments = sqliteTable(
  'review_comments',
  {
    id: text('id').primaryKey(),
    runId: text('run_id')
      .notNull()
      .references(() => runs.id, { onDelete: 'cascade' }),
    filePath: text('file_path').notNull(),
    /** Null for a file-level comment. */
    line: integer('line'),
    /** `modified` (new code) or `original` (removed code). */
    side: text('side').notNull(),
    body: text('body').notNull(),
    /** open -> sent (in a "request changes" prompt) -> addressed (agent's turn ended) -> resolved. */
    status: text('status').notNull().default('open'),
    /** fix | change | question | approve */
    intent: text('intent').notNull().default('fix'),
    /** blocking | important | suggestion */
    priority: text('priority').notNull().default('important'),
    /** The commented line's text at creation (trimmed, <= 500); null for file-level comments. */
    anchorText: text('anchor_text'),
    /** The file's content hash at creation. */
    anchorHash: text('anchor_hash'),
    /** Incremented each time the comment is sent. */
    round: integer('round').notNull().default(0),
    verifiedAt: integer('verified_at', { mode: 'timestamp_ms' }),
    /** Run the comment was carried to by a "new run" send. */
    carriedTo: text('carried_to'),
    createdAt: integer('created_at', { mode: 'timestamp_ms' }).notNull(),
    sentAt: integer('sent_at', { mode: 'timestamp_ms' }),
    resolvedAt: integer('resolved_at', { mode: 'timestamp_ms' }),
  },
  (t) => [index('review_comments_run_idx').on(t.runId)],
);

/** Files the user marked as viewed, with the diff signature they saw. */
export const reviewFileViews = sqliteTable(
  'review_file_views',
  {
    runId: text('run_id')
      .notNull()
      .references(() => runs.id, { onDelete: 'cascade' }),
    filePath: text('file_path').notNull(),
    signature: text('signature').notNull(),
    viewedAt: integer('viewed_at', { mode: 'timestamp_ms' }).notNull(),
  },
  (t) => [uniqueIndex('review_file_views_run_file_idx').on(t.runId, t.filePath)],
);

export const ticketDependencies = sqliteTable(
  'ticket_dependencies',
  {
    ticketId: text('ticket_id')
      .notNull()
      .references(() => tickets.id, { onDelete: 'cascade' }),
    dependsOnId: text('depends_on_id')
      .notNull()
      .references(() => tickets.id, { onDelete: 'cascade' }),
    createdAt: integer('created_at', { mode: 'timestamp_ms' }).notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.ticketId, t.dependsOnId] }),
    index('ticket_dependencies_depends_on_idx').on(t.dependsOnId),
  ],
);

/** Projects that belong to one product. What they share is told to their agents (tickets/project-group.ts). */
export const projectGroups = sqliteTable('project_groups', {
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  createdAt: integer('created_at', { mode: 'timestamp_ms' }).notNull(),
});

/** A project is in one group at most, so its id is the key. */
export const projectGroupMembers = sqliteTable(
  'project_group_members',
  {
    projectId: text('project_id')
      .primaryKey()
      .references(() => projects.id, { onDelete: 'cascade' }),
    groupId: text('group_id')
      .notNull()
      .references(() => projectGroups.id, { onDelete: 'cascade' }),
    /** What the project is for, in one line. */
    role: text('role').notNull().default(''),
    /** The file that describes what others can use of it, relative to its folder; empty for none. */
    contractFile: text('contract_file').notNull().default(''),
    addedAt: integer('added_at', { mode: 'timestamp_ms' }).notNull(),
  },
  (t) => [index('project_group_members_group_idx').on(t.groupId)],
);

/** Rules every agent in the group gets, as Markdown files. */
export const groupInstructions = sqliteTable(
  'group_instructions',
  {
    id: text('id').primaryKey(),
    groupId: text('group_id')
      .notNull()
      .references(() => projectGroups.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    content: text('content').notNull(),
    enabled: integer('enabled', { mode: 'boolean' }).notNull().default(true),
    createdAt: integer('created_at', { mode: 'timestamp_ms' }).notNull(),
  },
  (t) => [uniqueIndex('group_instructions_name_idx').on(t.groupId, t.name)],
);

/** What a skill is, whoever gives it: a folder with a SKILL.md. */
const skillColumns = () => ({
  name: text('name').notNull(),
  description: text('description').notNull(),
  enabled: integer('enabled', { mode: 'boolean' }).notNull().default(true),
  /** What is in `files`, so that a list need not read them. */
  listing: text('listing', { mode: 'json' }).$type<{ path: string; sizeBytes: number }[]>().notNull(),
  /** Base64, by path inside the folder. */
  files: text('files', { mode: 'json' }).$type<Record<string, string>>().notNull(),
  createdAt: integer('created_at', { mode: 'timestamp_ms' }).notNull(),
});

/** Skills every agent in the group can open. */
export const groupSkills = sqliteTable(
  'group_skills',
  {
    id: text('id').primaryKey(),
    ownerId: text('group_id')
      .notNull()
      .references(() => projectGroups.id, { onDelete: 'cascade' }),
    ...skillColumns(),
  },
  (t) => [uniqueIndex('group_skills_name_idx').on(t.ownerId, t.name)],
);

/** Skills every agent in one project can open. */
export const projectSkills = sqliteTable(
  'project_skills',
  {
    id: text('id').primaryKey(),
    ownerId: text('project_id')
      .notNull()
      .references(() => projects.id, { onDelete: 'cascade' }),
    ...skillColumns(),
  },
  (t) => [uniqueIndex('project_skills_name_idx').on(t.ownerId, t.name)],
);

/** `projectId` uses `usesId`, both in the same group. A project that leaves takes its rows with it. */
export const projectGroupUses = sqliteTable(
  'project_group_uses',
  {
    projectId: text('project_id')
      .notNull()
      .references(() => projectGroupMembers.projectId, { onDelete: 'cascade' }),
    usesId: text('uses_id')
      .notNull()
      .references(() => projectGroupMembers.projectId, { onDelete: 'cascade' }),
  },
  (t) => [
    primaryKey({ columns: [t.projectId, t.usesId] }),
    index('project_group_uses_uses_idx').on(t.usesId),
  ],
);

/** A feature planned across a group: the task that makes the plan, and the tasks it proposes. */
export const groupPlans = sqliteTable(
  'group_plans',
  {
    ticketId: text('ticket_id')
      .primaryKey()
      .references(() => tickets.id, { onDelete: 'cascade' }),
    /** Null once the group is deleted; the task still makes no tasks by itself. */
    groupId: text('group_id').references(() => projectGroups.id, { onDelete: 'set null' }),
    /** Null until the agent proposed something. */
    tasks: text('tasks', { mode: 'json' }).$type<GroupPlanTask[]>(),
    /** What the person decided: `added` or `dismissed`; null while it is open. */
    decision: text('decision').$type<'added' | 'dismissed'>(),
    createdAt: integer('created_at', { mode: 'timestamp_ms' }).notNull(),
  },
  (t) => [index('group_plans_group_idx').on(t.groupId)],
);

/** The person's own servers that projects are deployed to, each with a key of its own (deploy/servers.ts). */
export const deployServers = sqliteTable('deploy_servers', {
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  host: text('host').notNull(),
  port: integer('port').notNull(),
  user: text('user').notNull(),
  publicKey: text('public_key').notNull(),
  /** Sealed at rest and never returned by the API. */
  privateKey: secretText('private_key').notNull(),
  /** The key the person trusts the server by; null until then. */
  hostKeyType: text('host_key_type'),
  hostKey: text('host_key'),
  createdAt: integer('created_at', { mode: 'timestamp_ms' }).notNull(),
});

/** Each time a project was deployed, with the place and the command of that time. */
export const deployments = sqliteTable(
  'deployments',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    projectId: text('project_id')
      .notNull()
      .references(() => projects.id, { onDelete: 'cascade' }),
    /** Its folder on the server while it runs. */
    job: text('job').notNull(),
    serverId: text('server_id').references(() => deployServers.id, { onDelete: 'set null' }),
    serverName: text('server_name').notNull(),
    folder: text('folder').notNull(),
    commit: text('commit').notNull(),
    subject: text('subject').notNull(),
    state: text('state').$type<Deployment['state']>().notNull(),
    phase: text('phase').$type<Deployment['phase']>(),
    left: text('left').$type<Deployment['left']>(),
    error: text('error'),
    missing: text('missing', { mode: 'json' }).$type<string[]>().notNull().default([]),
    /** The end of what the server printed, with secrets hidden. */
    log: text('log').notNull().default(''),
    createdAt: integer('created_at', { mode: 'timestamp_ms' }).notNull(),
    finishedAt: integer('finished_at', { mode: 'timestamp_ms' }),
  },
  (t) => [index('deployments_project_idx').on(t.projectId)],
);

/**
 * What a person said yes to on one card of the assistant, followed until all of it is done. Apart from
 * the messages, so that emptying the chat ends nothing.
 */
export const assistantRequests = sqliteTable(
  'assistant_requests',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    /** The chat that is told; null: the one about all projects. */
    chatId: text('chat_id').references(() => projects.id, { onDelete: 'cascade' }),
    /** The chat of this group is told instead. Once the group is gone, the chat about all projects is. */
    chatGroupId: text('chat_group_id').references(() => projectGroups.id, { onDelete: 'set null' }),
    /** Null for a feature across a group, whose tasks the group starts itself. */
    projectId: text('project_id').references(() => projects.id, { onDelete: 'cascade' }),
    ticketIds: text('ticket_ids', { mode: 'json' }).$type<string[]>().notNull(),
    /** The yes covers the merge of work that passes its checks. */
    merge: integer('merge', { mode: 'boolean' }).notNull().default(false),
    /** The person looks at the work before it is merged, whatever the project does. */
    hold: integer('hold', { mode: 'boolean' }).notNull().default(false),
    /** The yes covers this push, once everything is merged. */
    pushTo: text('push_to', { mode: 'json' }).$type<AssistantPushTarget>(),
    /** The person is asked to deploy it once everything is merged. */
    deploy: integer('deploy', { mode: 'boolean' }).notNull().default(false),
    /** The name of the place they want it at; null when they named none. */
    deployPlace: text('deploy_place'),
    state: text('state').$type<'open' | 'done' | 'stopped'>().notNull().default('open'),
    /** What was told last of each task (by its id), so that nothing is told twice, also after a restart. */
    told: text('told', { mode: 'json' }).$type<Record<string, string>>().notNull(),
    createdAt: integer('created_at', { mode: 'timestamp_ms' }).notNull(),
  },
  (t) => [index('assistant_requests_state_idx').on(t.state)],
);

/** The chats with the assistant: one per project, one per group, and one about all projects. */
export const assistantMessages = sqliteTable(
  'assistant_messages',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    /** Null: the chat of a group, or the one about all projects. */
    projectId: text('project_id').references(() => projects.id, { onDelete: 'cascade' }),
    /** The group whose chat it is in. */
    groupId: text('group_id').references(() => projectGroups.id, { onDelete: 'cascade' }),
    role: text('role').$type<AssistantMessage['role']>().notNull(),
    state: text('state').$type<AssistantMessage['state']>().notNull(),
    text: text('text').notNull(),
    /** The person's files, kept in core's data folder (assistant/files.ts). */
    files: text('files', { mode: 'json' }).$type<StoredFile[]>(),
    by: text('by'),
    /** The names of the files the model that answered could not look into. */
    unseen: text('unseen', { mode: 'json' }).$type<string[]>(),
    proposal: text('proposal', { mode: 'json' }).$type<AssistantProposal>(),
    refused: text('refused'),
    decision: text('decision').$type<NonNullable<AssistantMessage['decision']>>(),
    /** The tasks made from the proposal. */
    ticketIds: text('ticket_ids', { mode: 'json' }).$type<string[]>(),
    startError: text('start_error'),
    /** What became of the person's yes to it, or for a report, what it tells of. */
    requestId: integer('request_id').references(() => assistantRequests.id, { onDelete: 'set null' }),
    /** The same for tasks in several projects: one request for each of them. */
    requestIds: text('request_ids', { mode: 'json' }).$type<number[]>(),
    /** What was deployed because of the person's yes to it. */
    deploymentId: integer('deployment_id').references(() => deployments.id, { onDelete: 'set null' }),
    /** News of a request, written by Emberline itself. */
    report: text('report', { mode: 'json' }).$type<AssistantReport>(),
    /** It may tell of a project that uses only local models, so no cloud model gets it as history. */
    localOnly: integer('local_only', { mode: 'boolean' }).notNull().default(false),
    createdAt: integer('created_at', { mode: 'timestamp_ms' }).notNull(),
  },
  (t) => [
    index('assistant_messages_project_idx').on(t.projectId),
    index('assistant_messages_group_idx').on(t.groupId),
  ],
);

/** Tokens of answers whose agent keeps no log of them, for a week (usage/unsaved-answers.ts). */
export const unsavedAnswers = sqliteTable(
  'unsaved_answers',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    agent: text('agent').$type<'claude' | 'codex'>().notNull(),
    at: integer('at', { mode: 'timestamp_ms' }).notNull(),
    input: integer('input').notNull(),
    output: integer('output').notNull(),
    cacheRead: integer('cache_read').notNull(),
    cacheCreation: integer('cache_creation').notNull(),
  },
  (t) => [index('unsaved_answers_at_idx').on(t.at)],
);

/** Each time a project was looked over (analysis/service.ts). */
export const analyses = sqliteTable(
  'analyses',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    projectId: text('project_id')
      .notNull()
      .references(() => projects.id, { onDelete: 'cascade' }),
    state: text('state').$type<'running' | 'done' | 'stopped'>().notNull().default('running'),
    steps: text('steps', { mode: 'json' }).$type<AnalysisStep[]>().notNull(),
    /** Who was chosen to read the project; null: Emberline chooses. */
    route: text('route', { mode: 'json' }).$type<AssistantRoute>(),
    /** Findings of the analysis before that are gone; null when nothing was looked at before. */
    closed: integer('closed'),
    /** The commit it looked at; null when it is not known. */
    commit: text('commit'),
    scope: text('scope').$type<AnalysisScope>().notNull().default('full'),
    tokens: integer('tokens').notNull().default(0),
    /** It started by itself. */
    scheduled: integer('scheduled', { mode: 'boolean' }).notNull().default(false),
    createdAt: integer('created_at', { mode: 'timestamp_ms' }).notNull(),
    finishedAt: integer('finished_at', { mode: 'timestamp_ms' }),
  },
  (t) => [index('analyses_project_idx').on(t.projectId), index('analyses_state_idx').on(t.state)],
);

export const analysisFindings = sqliteTable(
  'analysis_findings',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    analysisId: integer('analysis_id')
      .notNull()
      .references(() => analyses.id, { onDelete: 'cascade' }),
    topic: text('topic').$type<AnalysisTopic>().notNull(),
    area: text('area').$type<AnalysisArea>().notNull(),
    level: text('level').$type<FindingLevel>().notNull(),
    problem: text('problem').notNull(),
    fix: text('fix').notNull(),
    why: text('why').notNull(),
    file: text('file'),
    line: integer('line'),
    detail: text('detail').notNull(),
    by: text('by').notNull(),
    /** The same finding has the same mark in every analysis of the project. */
    mark: text('mark').notNull(),
    /** The person leaves it as it is, and why. */
    hidden: integer('hidden', { mode: 'boolean' }).notNull().default(false),
    leftReason: text('left_reason'),
    /** No analysis before had it; null: none before looked at its topic. */
    fresh: integer('fresh', { mode: 'boolean' }),
    /** How many places or vulnerabilities it stands for: a verdict does not cover new ones. Null: not known. */
    places: integer('places'),
    falseAlarm: integer('false_alarm', { mode: 'boolean' }).notNull().default(false),
    judge: text('judge').$type<'agent' | 'person'>(),
    alarmReason: text('alarm_reason'),
    ticketId: text('ticket_id').references(() => tickets.id, { onDelete: 'set null' }),
    issueNumber: integer('issue_number'),
    issueUrl: text('issue_url'),
  },
  (t) => [
    index('analysis_findings_analysis_idx').on(t.analysisId),
    index('analysis_findings_ticket_idx').on(t.ticketId),
  ],
);

/** Archived run deliverables (APKs, installers, firmware). Rows outlive their run on purpose, so `runId` has no foreign key. */
export const buildOutputs = sqliteTable(
  'build_outputs',
  {
    id: text('id').primaryKey(),
    projectId: text('project_id')
      .notNull()
      .references(() => projects.id, { onDelete: 'cascade' }),
    runId: text('run_id').notNull(),
    ticketId: text('ticket_id'),
    name: text('name').notNull(),
    /** Worktree-relative path the file was copied from. */
    sourcePath: text('source_path').notNull(),
    /** Archive-relative path of the copy. */
    storedPath: text('stored_path').notNull(),
    sizeBytes: integer('size_bytes').notNull(),
    sourceMtime: integer('source_mtime', { mode: 'timestamp_ms' }).notNull(),
    archivedAt: integer('archived_at', { mode: 'timestamp_ms' }).notNull(),
    pinned: integer('pinned', { mode: 'boolean' }).notNull().default(false),
    /** SHA-256 (hex) of the bytes copied, to recognise the same file archived from another run. */
    sha256: text('sha256').notNull(),
    /** What a program runs on, such as `linux/amd64` (outputs/program-file.ts); null for other files. */
    platform: text('platform'),
    /**
     * Set when the quota or the user deleted the file: the row stays as a tombstone (hidden from
     * the list and the usage) so the same build is never copied back.
     */
    evictedAt: integer('evicted_at', { mode: 'timestamp_ms' }),
  },
  (t) => [
    index('build_outputs_project_archived_idx').on(t.projectId, t.archivedAt),
    uniqueIndex('build_outputs_run_source_idx').on(t.runId, t.sourcePath),
  ],
);
