/** API contracts: the settings changes the assistant proposes, which one press on their card applies. */
import { z } from 'zod';
import { AssistantRoute } from './assistant-route.js';

export const ASSISTANT_CHANGES_MAX = 10;
/** What stands in a message where a person typed a password or a key. */
export const HIDDEN_SECRET = '[secret]';

/** The settings the assistant can change by name. A value is a word: `on`, `off`, a number, a choice. */
export const AssistantSettingId = z.enum([
  'language',
  'theme',
  'default_agent',
  'merge',
  'second_review',
  'build_check',
  'hold_unchecked',
  'unfinished_code',
  'completion_signal',
  'auto_start',
  'take_backlog',
  'same_time',
  'per_project',
  'starts_per_day',
  'agent_tasks',
  'combine_lines',
  'one_after_other',
  'outputs_gb',
  'limit_new',
  'limit_running',
  'limit_failed',
  'commits_by',
  'token_limit',
  'local_only',
  'keep_pushed',
  'auto_pull',
  'notify',
  'tell_needs_you',
  'tell_ready',
  'tell_limit',
  'tell_limit_over',
  'tell_git',
  'tell_new_version',
  'mute_project',
  'quiet_hours',
  'backups',
  'backups_kept',
  'assistant_tokens',
  'cost_limit',
  'update_check',
]);
export type AssistantSettingId = z.infer<typeof AssistantSettingId>;

/** Where a setting holds: everywhere only, in one project only, or either. */
export const ASSISTANT_SETTING_SCOPE: Partial<Record<AssistantSettingId, 'project' | 'both'>> = {
  merge: 'both',
  second_review: 'both',
  build_check: 'both',
  hold_unchecked: 'both',
  unfinished_code: 'both',
  completion_signal: 'both',
  auto_start: 'both',
  per_project: 'both',
  starts_per_day: 'both',
  token_limit: 'project',
  local_only: 'project',
  keep_pushed: 'project',
  auto_pull: 'project',
  mute_project: 'project',
};

/** What can be added. Each has fields the person checks, and secrets only the person types. */
export const AssistantAddition = z.enum([
  'git_account',
  'repository',
  'ssh_key',
  'mcp_server',
  'sdk',
  'custom_sdk',
  'channel',
  'api_key',
  'server',
  'test_account',
]);
export type AssistantAddition = z.infer<typeof AssistantAddition>;

/** The parts of Settings a card can lead to, by the ids of its pages. */
export const AssistantSettingsPage = z.enum([
  'general',
  'providers',
  'local-models',
  'assistant',
  'quota',
  'autopilot',
  'git',
  'servers',
  'notifications',
  'backups',
  'uploads',
  'checks',
  'routing',
  'mcp_plugins',
  'sdks',
  'certificates',
  'docker',
]);
export type AssistantSettingsPage = z.infer<typeof AssistantSettingsPage>;

const Secret = z.object({ name: z.string(), optional: z.boolean() });

const common = {
  /** `left_out`: the person unticked it. */
  state: z.enum(['open', 'done', 'left_out']),
  /** Why it could not be applied; the card stays open for another try. */
  error: z.string().nullable(),
};

export const AssistantChange = z.discriminatedUnion('kind', [
  z.object({
    ...common,
    kind: z.literal('setting'),
    setting: AssistantSettingId,
    /** Null: everywhere. */
    projectId: z.string().nullable(),
    /** What it is now, as long as the change is open. */
    from: z.string(),
    to: z.string(),
    /** The projects with a value of their own, which a change for all of them replaces. */
    differing: z.array(z.string()).optional(),
    /** While it is open and can hold in one project or everywhere: its value by project id, `''` for everywhere. */
    now: z.record(z.string(), z.string()).optional(),
  }),
  z.object({
    ...common,
    kind: z.literal('agent'),
    /** A persona's id; `assistant` for who answers here. */
    persona: z.string(),
    route: AssistantRoute,
    from: z.string(),
    to: z.string(),
  }),
  z.object({
    ...common,
    kind: z.literal('tool'),
    type: z.enum(['mcp', 'skill']),
    id: z.string(),
    name: z.string(),
    on: z.boolean(),
    /** What an MCP server starts, or its address. */
    runs: z.string().nullable(),
    secrets: z.array(Secret),
  }),
  z.object({
    ...common,
    kind: z.literal('add'),
    what: AssistantAddition,
    /** The project it belongs to; null for one that is Emberline's. */
    projectId: z.string().nullable(),
    /** The kind of it that was picked: a Git provider, an SDK, a vendor. Not to be edited. */
    choice: z.string().nullable(),
    /** What stands in the card's fields; empty where the assistant did not know it. */
    fields: z.record(z.string(), z.string()),
    secrets: z.array(Secret),
    /** The fields whose value the person never wrote: the assistant filled them in. */
    unsaid: z.array(z.string()),
    /** Emberline has it already (an SSH key): it is only shown. */
    exists: z.boolean(),
    /** Once done: the public key to copy. */
    publicKey: z.string().nullable(),
  }),
]);
export type AssistantChange = z.infer<typeof AssistantChange>;

/** What the person's press says of one change, in the order of the card. */
export const AssistantChangeYes = z
  .object({
    use: z.boolean(),
    /** For a setting that can hold in one project or everywhere: where the person wants it. */
    projectId: z.string().nullable().optional(),
    fields: z.record(z.string(), z.string().max(2_000)).optional(),
    /** Used once and never stored with the message. */
    secrets: z.record(z.string(), z.string().max(2_000)).optional(),
    /** The person agreed to send a token to a server without encryption. */
    allowHttp: z.boolean().optional(),
  })
  .strict();
export type AssistantChangeYes = z.infer<typeof AssistantChangeYes>;

/** Fields of an addition that may stay empty. */
export const ASSISTANT_OPTIONAL_FIELDS: Partial<Record<AssistantAddition, readonly string[]>> = {
  custom_sdk: ['variables'],
};
