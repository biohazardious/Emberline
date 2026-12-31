/** The CLIs without hooks of their own: Antigravity, Copilot and Aider, on the SDK's generic wrapper. */
import {
  buildWrappedCliLaunchSpec,
  cliServers,
  CLI_TOOL_TIMEOUT_MS,
  DEFAULT_CONTEXT_TOKENS,
  headlessAskProblem,
  isAutonomousPermissionMode,
  type LaunchSpec,
  LOCAL_DIR_SETUP,
  type LocalEndpoint,
  type McpServerSpec,
  NO_CLOUD_KEYS,
  outputTokens,
} from '@emberline/adapter-sdk';
import type { ClaudePermissionMode } from './settings.js';

/** Wrapped CLIs that run a prompt with `-p`: nobody can answer their approval questions. Names as the web shows them. */
const HEADLESS_AGENT_NAMES: ReadonlyMap<string, string> = new Map([
  ['antigravity', 'Antigravity'],
  ['copilot', 'Copilot'],
]);

/**
 * Why `agent` (one of the CLIs this package launches) cannot run a prompt in `mode`, or null.
 * Only `auto` and `bypassPermissions` run unattended; Claude Code itself asks in its own terminal.
 */
export function headlessModeProblem(
  agent: string,
  mode: ClaudePermissionMode | undefined,
  hasPrompt: boolean,
): string | null {
  const name = HEADLESS_AGENT_NAMES.get(agent);
  return name ? headlessAskProblem(name, mode, hasPrompt) : null;
}

export type SecondaryAgent = 'antigravity' | 'copilot' | 'aider';

export interface SecondaryCliLaunchOptions {
  agent: SecondaryAgent;
  /** The CLI's own model id, passed to its `--model`; none leaves the CLI on its default. */
  model?: string;
  runId: string;
  hookToken: string;
  coreUrl: string;
  hookCommand?: string;
  permissionMode?: ClaudePermissionMode;
  prompt?: string;
  resumeSessionId?: string;
  extraEnv?: Record<string, string>;
  /** The user's own model server (Aider only). */
  endpoint?: LocalEndpoint;
  /** The live browser's tools (not Aider, which has no MCP). */
  browserTools?: boolean;
  /** The servers a person added (not Aider either). */
  mcpServers?: Record<string, McpServerSpec>;
}

/** Copilot's `--additional-mcp-config`, read from the environment so no quoting is needed. */
const copilotMcpConfig = (servers: ReturnType<typeof cliServers>) =>
  JSON.stringify({
    mcpServers: Object.fromEntries(
      Object.entries(servers).map(([name, server]) => [
        name,
        { type: 'local', ...server, tools: ['*'], timeout: CLI_TOOL_TIMEOUT_MS },
      ]),
    ),
  });

/** A CLI that is missing says so and ends the run: another agent in its place would be one nobody chose. */
const notInstalled = (name: string) =>
  `{ echo "${name} is not installed. Install it in Settings, under Agents."; (exit 127); }`;

/**
 * Aider's flags for a run on the user's own server. Each model it uses is the server's, and it reads
 * neither the user's settings nor a login: flags win over its config files and any .env.
 */
const AIDER_LOCAL_FLAGS = [
  '--model "openai/$EMBERLINE_LOCAL_MODEL"',
  '--weak-model "openai/$EMBERLINE_LOCAL_MODEL"',
  '--editor-model "openai/$EMBERLINE_LOCAL_MODEL"',
  '--openai-api-base "$EMBERLINE_LOCAL_URL"',
  '--openai-api-key "$EMBERLINE_LOCAL_KEY"',
  '--config "$EMBERLINE_LOCAL_DIR/aider.conf.yml"',
  '--env-file "$EMBERLINE_LOCAL_DIR/aider.env"',
  '--model-metadata-file "$EMBERLINE_LOCAL_DIR/aider.models.json" ',
].join(' ');
const AIDER_LOCAL_SETUP =
  `${LOCAL_DIR_SETUP}: > "$EMBERLINE_LOCAL_DIR/aider.conf.yml"; : > "$EMBERLINE_LOCAL_DIR/aider.env"; ` +
  'printf "%s" "$EMBERLINE_LOCAL_MODEL_INFO" > "$EMBERLINE_LOCAL_DIR/aider.models.json"; ';

function aiderLocalEnv(endpoint: LocalEndpoint): Record<string, string> {
  const context = endpoint.contextTokens ?? DEFAULT_CONTEXT_TOKENS;
  return {
    ...NO_CLOUD_KEYS,
    EMBERLINE_LOCAL_URL: `${endpoint.baseUrl}/v1`,
    EMBERLINE_LOCAL_KEY: endpoint.key,
    EMBERLINE_LOCAL_MODEL: endpoint.model,
    EMBERLINE_LOCAL_MODEL_INFO: JSON.stringify({
      [`openai/${endpoint.model}`]: {
        max_input_tokens: context,
        max_output_tokens: outputTokens(context),
        input_cost_per_token: 0,
        output_cost_per_token: 0,
        litellm_provider: 'openai',
        mode: 'chat',
      },
    }),
  };
}

/**
 * Builds a launch spec for Antigravity, Copilot or Aider on the SDK's generic wrapper, which reports
 * `working` -> `done` / `failed` through `emberline-hook`. Codex and OpenCode have their own packages.
 */
export function buildSecondaryCliLaunchSpec(options: SecondaryCliLaunchOptions): LaunchSpec {
  const autoApprove = isAutonomousPermissionMode(options.permissionMode);
  const modelFlag = options.model && options.model !== 'auto' ? `--model ${options.model} ` : '';
  const extraEnv: Record<string, string> = {};

  // Every CLI below has first-run questions (folder trust, update offers, onboarding) that would wait
  // in the PTY for an answer nobody gives; each one is pre-answered with a flag, an env var, or a
  // config entry that `emberline-cli-seed` merges into the runner's home before the CLI starts.
  let cliCmd: string;
  if (options.agent === 'antigravity') {
    const bin = process.env.EMBERLINE_ANTIGRAVITY_COMMAND?.trim() || 'agy';
    // The wrapper refuses what would change something, so that agy goes on without it.
    const planFlag = options.permissionMode === 'plan' ? '--mode plan ' : '';
    const continueFlag = `${options.resumeSessionId ? '-c ' : ''}${planFlag}`;
    cliCmd = options.prompt
      ? `if command -v ${bin} >/dev/null 2>&1; then ${bin} ${continueFlag}${modelFlag}-p "$EMBERLINE_PROMPT"; elif command -v antigravity >/dev/null 2>&1; then antigravity ${continueFlag}${modelFlag}-p "$EMBERLINE_PROMPT"; else ${notInstalled('Antigravity')}; fi`
      : `if command -v ${bin} >/dev/null 2>&1; then ${bin} ${continueFlag}; else ${notInstalled('Antigravity')}; fi`;
  } else if (options.agent === 'copilot') {
    const bin = process.env.EMBERLINE_COPILOT_COMMAND?.trim() || 'copilot';
    // Unattended runs may use every tool and never ask; otherwise -p denies what needs approval.
    const servers = cliServers(options);
    const some = Object.keys(servers).length > 0;
    if (some) extraEnv.EMBERLINE_MCP_CONFIG = copilotMcpConfig(servers);
    const mcp = some ? '--additional-mcp-config "$EMBERLINE_MCP_CONFIG" ' : '';
    const flags = `${autoApprove ? '--allow-all --no-ask-user ' : ''}${mcp}${modelFlag}`;
    extraEnv.COPILOT_AUTO_UPDATE = 'false';
    cliCmd = options.prompt
      ? `if command -v ${bin} >/dev/null 2>&1; then ${bin} ${flags}-p "$EMBERLINE_PROMPT"; else ${notInstalled('Copilot')}; fi`
      : `if command -v ${bin} >/dev/null 2>&1; then ${`${bin} ${flags}`.trim()}; else ${notInstalled('Copilot')}; fi`;
  } else {
    const bin = process.env.EMBERLINE_AIDER_COMMAND?.trim() || 'aider';
    // First-run questions (gitignore, release notes, analytics, model warnings, URLs, updates) would
    // wait on the PTY; --no-gitignore also keeps aider from editing the project's .gitignore.
    const quiet =
      '--no-gitignore --no-show-release-notes --no-show-model-warnings --no-check-update --analytics-disable --no-detect-urls ';
    // Aider's commits carry the session's commit identity as it is: no "(aider)" in the author or
    // committer name, no "aider: " prefix and no Co-authored-by trailer.
    const noAttribution =
      '--no-attribute-author --no-attribute-committer --no-attribute-commit-message-author ' +
      '--no-attribute-commit-message-committer --no-attribute-co-authored-by ';
    const { endpoint } = options;
    if (endpoint) Object.assign(extraEnv, aiderLocalEnv(endpoint));
    // Without `ask` Aider edits files whatever the mode, as it only asks about commands.
    const plan = options.permissionMode === 'plan' ? '--chat-mode ask ' : '';
    const flags = `${autoApprove ? '--yes-always ' : ''}${plan}${quiet}${noAttribution}${endpoint ? AIDER_LOCAL_FLAGS : modelFlag}`;
    const start = `${endpoint ? AIDER_LOCAL_SETUP : ''}${bin} ${flags}`;
    cliCmd = options.prompt ? `${start}--message "$EMBERLINE_PROMPT"` : start.trim();
  }

  return buildWrappedCliLaunchSpec({
    agent: options.agent,
    runId: options.runId,
    hookToken: options.hookToken,
    coreUrl: options.coreUrl,
    hookCommand: options.hookCommand,
    prompt: options.prompt,
    command: cliCmd,
    autoApprove,
    // agy's output goes through a script of ours, which knows what agy said last.
    writesAnswer: options.agent === 'antigravity',
    // Antigravity reads its MCP servers from a file of its own: `emberline-cli-seed` adds them there.
    browserTools: options.browserTools && options.agent !== 'aider',
    mcpServers: options.agent === 'aider' ? undefined : options.mcpServers,
    // Aider reports a failed login and still exits 0.
    statusCheck:
      options.agent === 'aider'
        ? (log) =>
            `if [ "$STATUS" -eq 0 ] && grep -qi "not able to authenticate" "${log}" 2>/dev/null; then STATUS=1; fi`
        : undefined,
    extraEnv: options.extraEnv,
    env: extraEnv,
  });
}
