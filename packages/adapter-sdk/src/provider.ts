/**
 * The provider contract core dispatches every run through (docs/DESIGN.md §3.3). One implementation
 * per agent CLI, registered in core by agent id; core itself never reads a CLI's wording.
 *
 * Signal precedence, per CLI: hooks first, then the session transcript, the screen last.
 */
import type { AgentState, LaunchSpec } from './index.js';
import type { HookPayloadLike, LimitOptions, RateLimitInfo, TransientErrorInfo } from './limits.js';
import type { LocalEndpoint } from './local.js';
import type { TimelineFormat } from './timeline.js';

export type AgentPermissionMode = 'default' | 'acceptEdits' | 'auto' | 'plan' | 'bypassPermissions';

/** One MCP server entry as `--mcp-config` (or a CLI's own config) takes it. */
export interface McpServerSpec {
  command?: string;
  args?: string[];
  env?: Record<string, string>;
  url?: string;
  /** Sent with every request to `url`; often a key. */
  headers?: Record<string, string>;
  type?: 'stdio' | 'sse' | 'http';
}

/**
 * What a wrapped CLI gets for the browser: the live browser's tools, and Emberline's own to open the
 * run's preview and to report how a check ended. Both find their run themselves (packages/hook).
 */
export const CLI_BROWSER_SERVERS = {
  emberline_browser: { command: 'emberline-browser-mcp', args: [] },
  emberline: { command: 'emberline-mcp', args: ['--cli'] },
} as const satisfies Record<string, { command: string; args: readonly string[] }>;
/** The preview tool waits up to 6 minutes for a container to be built. */
export const CLI_TOOL_TIMEOUT_MS = 7 * 60_000;
/** `npx` may have to download a server a person added. */
export const CLI_START_TIMEOUT_MS = 60_000;

/** Serves a wrapped CLI every server a person added in Settings (packages/hook, `tools-mcp.ts`). */
const CLI_TOOLS_SERVER = { emberline_tools: { command: 'emberline-tools-mcp', args: [] } } as const;

/** The MCP servers a wrapped CLI is started with. */
export function cliServers(
  ctx: Pick<ProviderLaunchContext, 'browserTools' | 'mcpServers'>,
): Record<string, { command: string; args: readonly string[] }> {
  return { ...(ctx.browserTools ? CLI_BROWSER_SERVERS : {}), ...(ctx.mcpServers ? CLI_TOOLS_SERVER : {}) };
}

/** The variables those servers need, for a CLI that starts its servers with a cleaned environment. */
export const CLI_SERVER_ENV = [
  'EMBERLINE_RUN_ID',
  'EMBERLINE_HOOK_TOKEN',
  'EMBERLINE_CORE_URL',
  'EMBERLINE_BROWSER_TOOLS',
  'EMBERLINE_MCP_SERVERS',
] as const;

/** Everything a provider needs to build the command line for one agent session. */
export interface ProviderLaunchContext {
  runId: string;
  hookToken: string;
  coreUrl: string;
  hookCommand?: string;
  permissionMode: AgentPermissionMode;
  /**
   * The CLI's own model id (core resolved the route's model through the catalog), passed to the
   * CLI's `--model` as it is; undefined leaves the CLI on its own default.
   */
  model?: string;
  prompt?: string;
  resumeSessionId?: string;
  /** A run that goes on in a conversation of its own: a CLI that keeps one per run drops the old one. */
  newConversation?: boolean;
  /** Provider credentials and settings for this run (API keys scoped to this agent). */
  extraEnv: Record<string, string>;
  /**
   * The user's own model server this run works on. Core sets it only for an adapter that names an
   * `endpointApi`, and then gives no provider credentials in `extraEnv`.
   */
  endpoint?: LocalEndpoint;
  /** The run gets the live browser's tools; core sets it only for an adapter with `browserTools`. */
  browserTools?: boolean;
  /** The servers a person added in Settings for this role and project; none: undefined. */
  mcpServers?: Record<string, McpServerSpec>;
  /** Claude-native extras; adapters whose `hooks` are `wrapper` ignore them. */
  claude: {
    command?: string;
    /** The run works on a ticket (its prompt carries the completion instruction). */
    ticketRun?: boolean;
    extraSystemPrompt?: string;
    /** Claude Code's settings folder for runs on `endpoint`: never the one with the user's login. */
    localConfigDir?: string;
  };
}

/** A persona's instructions, resolved by core from its catalog. */
export interface PersonaBrief {
  roleTitle: string;
  systemPrompt: string;
  /** Quality rules appended after the persona's prompt; empty for none. */
  rules: string;
}

/** A permission prompt a CLI shows in its terminal; choice `i` is selected by its number `i + 1`. */
export interface PermissionPrompt {
  /** What it wants to do, as the CLI words it. */
  text: string;
  options: string[];
  /** The choice its cursor is on. */
  selected: number;
}

export interface ProviderAdapter {
  readonly id: string;
  readonly displayName: string;
  /**
   * How the CLI reports its state: through its own hooks wired by a settings file (`native`, Claude
   * Code: full state tracking, MCP servers, skill prompts), or through Emberline's wrapper script
   * that runs one turn and reports start, edits, completion and failure (`wrapper`). A wrapped CLI
   * exits once its turn is done, so text typed into it afterwards is lost.
   */
  readonly hooks: 'native' | 'wrapper';
  /** How a ticket run says it is finished: the `ticket_complete` MCP tool, or the CLI's exit code. */
  readonly completionSignal: 'tool' | 'exit';
  /** The CLI takes MCP servers, so its runs can use the live browser and those a person added. */
  readonly browserTools: boolean;
  /**
   * The CLI cannot be kept from changing files itself, so in Plan only the project's folder is locked
   * against changes around it.
   */
  readonly planNeedsLock?: true;
  /** The API the CLI needs to work with a model server of the user's own; none: it cannot. */
  readonly endpointApi?: 'chat' | 'responses' | 'messages';
  /** Command line and environment for ptyd, including the CLI's hook and settings installation. */
  launch(ctx: ProviderLaunchContext): LaunchSpec;
  /** Folds a persona's instructions into the first prompt the CLI receives. */
  decoratePrompt(prompt: string, persona: PersonaBrief | undefined): string;
  /** Why the CLI cannot run a prompt in `mode` (it would deny every approval silently), or null. */
  headlessProblem(mode: AgentPermissionMode | undefined, hasPrompt: boolean): string | null;
  /** The next state after a hook, or undefined when it is unchanged. */
  nextState(
    current: AgentState,
    event: string,
    payload: HookPayloadLike,
    options?: LimitOptions,
  ): AgentState | undefined;
  /**
   * A usage limit reported by a hook (with whatever transcript excerpt the hook carries), or undefined.
   * `nextState` returns `rate_limited` exactly when this finds one.
   */
  rateLimitFromHook(
    event: string,
    payload: HookPayloadLike,
    options?: LimitOptions,
  ): RateLimitInfo | undefined;
  /** The last usage-limit banner on a terminal snapshot (serialized ANSI), or undefined. */
  rateLimitFromScreen(ansi: string, options?: LimitOptions): RateLimitInfo | undefined;
  /** The permission prompt open on a terminal snapshot, for a CLI that asks there. */
  permissionFromScreen?(ansi: string): PermissionPrompt | undefined;
  /** A turn that died on a temporary provider or network error worth retrying, or undefined. */
  transientErrorFromHook(
    event: string,
    payload: HookPayloadLike,
    options?: LimitOptions,
  ): TransientErrorInfo | undefined;
  /** Reads the CLI's session log for the run's Activity. Without one, Activity comes from its hooks. */
  readonly timeline?: TimelineFormat;
}

export function isAutonomousPermissionMode(mode: AgentPermissionMode | undefined): boolean {
  return mode === 'auto' || mode === 'bypassPermissions';
}

/** The permission picker's labels for the modes in which a CLI would ask. */
const ASKING_MODE_LABELS: ReadonlyMap<AgentPermissionMode, string> = new Map([
  ['default', 'Ask'],
  ['acceptEdits', 'Accept edits'],
]);

/**
 * For a CLI that runs a prompt headless (`-p`): nobody can answer its approval questions, so in an
 * asking mode it denies, silently, every action that needs approval. `plan` is read-only by request,
 * and without a prompt the CLI runs interactively.
 */
export function headlessAskProblem(
  displayName: string,
  mode: AgentPermissionMode | undefined,
  hasPrompt: boolean,
): string | null {
  const label = ASKING_MODE_LABELS.get(mode ?? 'default');
  if (!hasPrompt || !label) return null;
  return `${displayName} runs without a terminal to answer in, so in ${label} mode it would refuse every command without telling anyone. Start it in Autonomous mode, or pick another agent.`;
}

/** The task of a prompt that {@link decorateWithPersona} framed, and what leads it; any other prompt as it is. */
export function withoutPersona(prompt: string): string {
  const task = '\n\n---\nTask:\n';
  const lead = prompt.startsWith('[Role: ') ? 0 : prompt.indexOf('\n\n[Role: ') + 2;
  const at = lead === 1 ? -1 : prompt.indexOf(task, lead);
  return at < 0 ? prompt : prompt.slice(0, lead) + prompt.slice(at + task.length);
}

/** The prompt framing every CLI without a system-prompt flag shares: role, rules, then the task. */
export function decorateWithPersona(prompt: string, persona: PersonaBrief | undefined): string {
  if (!prompt || !persona) return prompt;
  const rules = persona.rules ? `\n\n${persona.rules}` : '';
  return `[Role: ${persona.roleTitle}]\n${persona.systemPrompt}${rules}\n\n---\nTask:\n${prompt}`;
}
