/**
 * Codex CLI adapter (docs/DESIGN.md §3.3): `codex exec` under the SDK's generic wrapper, first-run
 * questions pre-answered by flags and `emberline-cli-seed`, completion by exit code, and usage-limit
 * detection from the failure hook, the session rollout and the screen (./ratelimit.ts).
 */
import {
  type AgentPermissionMode,
  buildWrappedCliLaunchSpec,
  CLI_SERVER_ENV,
  CLI_START_TIMEOUT_MS,
  cliServers,
  CLI_TOOL_TIMEOUT_MS,
  decorateWithPersona,
  isAutonomousPermissionMode,
  type LaunchSpec,
  LOCAL_DIR_SETUP,
  type LocalEndpoint,
  nextStateFromHookWith,
  NO_CLOUD_KEYS,
  type ProviderAdapter,
  type ProviderLaunchContext,
} from '@emberline/adapter-sdk';
import {
  rateLimitFromCodexHook,
  rateLimitFromCodexScreen,
  transientErrorFromCodexHook,
} from './ratelimit.js';

export * from './ratelimit.js';

export const CODEX_ADAPTER_ID = 'codex';

export interface CodexLaunchOptions {
  runId: string;
  hookToken: string;
  coreUrl: string;
  hookCommand?: string;
  permissionMode?: AgentPermissionMode;
  /** Codex CLI's own model id (core resolved it through the catalog); none or `auto` keeps its default. */
  model?: string;
  prompt?: string;
  extraEnv?: Record<string, string>;
  /** The user's own model server; Codex then runs with a home of its own, which holds no login. */
  endpoint?: LocalEndpoint;
  /** The live browser's tools. */
  browserTools?: boolean;
  /** The servers a person added. */
  mcpServers?: ProviderLaunchContext['mcpServers'];
  /** The `codex` executable; defaults to `$EMBERLINE_CODEX_COMMAND` or `codex`. */
  command?: string;
}

/**
 * The latest `rate_limits` record of this run's own session rollout: one written since the run
 * started (`$RUN_STARTED`, see the SDK wrapper) whose `session_meta` names the run's directory.
 * Another run's rollout may belong to another credential, and an old one states limits that have
 * long reset, so neither is read; when no rollout qualifies the probe prints nothing.
 */
export const CODEX_TRANSCRIPT_PROBE = [
  `find "\${CODEX_HOME:-$HOME/.codex}/sessions" -type f -name 'rollout-*.jsonl' -newer "$RUN_STARTED" -exec ls -tr {} + 2>/dev/null`,
  `while IFS= read -r f; do head -n 1 "$f" | grep -qF -e "\\"cwd\\":\\"$PWD\\"" -e "\\"cwd\\":\\"$(pwd -P)\\"" && grep -h '"rate_limits"' "$f"; done`,
].join(' | ');

/**
 * Codex's settings for a run on the user's own server, as `-c` flags: they win over every config
 * file, the project's too. Each model Codex uses for background work is the server's as well.
 */
function localFlags(endpoint: LocalEndpoint): string {
  const model = '\\"$EMBERLINE_LOCAL_MODEL\\"';
  const settings = [
    'model_provider=\\"emberline\\"',
    'model_providers.emberline.name=\\"Local\\"',
    'model_providers.emberline.base_url=\\"$EMBERLINE_LOCAL_URL\\"',
    'model_providers.emberline.env_key=\\"EMBERLINE_LOCAL_KEY\\"',
    'model_providers.emberline.wire_api=\\"responses\\"',
    `review_model=${model}`,
    `memories.consolidation_model=${model}`,
    `memories.extract_model=${model}`,
    'web_search=\\"disabled\\"',
    'analytics.enabled=false',
    ...(endpoint.contextTokens ? [`model_context_window=${endpoint.contextTokens}`] : []),
  ];
  return `${settings.map((s) => `-c "${s}"`).join(' ')} --model "$EMBERLINE_LOCAL_MODEL" `;
}

/** The run's MCP servers as `-c` flags. Codex cleans a server's environment, so it is told what to pass. */
const serverFlags = (options: Parameters<typeof cliServers>[0]): string =>
  Object.entries(cliServers(options))
    .flatMap(([name, { command, args }]) =>
      [
        `command=${JSON.stringify(command)}`,
        `args=${JSON.stringify(args)}`,
        `env_vars=${JSON.stringify(CLI_SERVER_ENV)}`,
        `startup_timeout_sec=${CLI_START_TIMEOUT_MS / 1000}`,
        `tool_timeout_sec=${CLI_TOOL_TIMEOUT_MS / 1000}`,
        'default_tools_approval_mode="approve"',
      ].map((setting) => `-c 'mcp_servers.${name}.${setting}' `),
    )
    .join('');

/** Codex has no planning mode for `exec`, and would only learn of the lock from its failing commands. */
const PLAN_ONLY =
  "Plan only: the project's folder is locked against changes in this session. Read what you need, change nothing, and end with the plan.";

export function buildCodexLaunchSpec(options: CodexLaunchOptions): LaunchSpec {
  const bin = options.command ?? (process.env.EMBERLINE_CODEX_COMMAND?.trim() || 'codex');
  const autoApprove = isAutonomousPermissionMode(options.permissionMode);
  const { endpoint } = options;
  const codexModel = endpoint
    ? localFlags(endpoint)
    : options.model && options.model !== 'auto'
      ? `--model ${options.model} `
      : '';
  // Codex's own sandbox (bubblewrap) cannot run inside the runner container, which is the sandbox.
  // `--full-auto` no longer exists; unattended means no approvals and no inner sandbox.
  const access = autoApprove ? '--dangerously-bypass-approvals-and-sandbox ' : '-s danger-full-access ';
  const noUpdate = '-c check_for_update_on_startup=false ';
  const servers = serverFlags(options);
  // `codex exec` reads CODEX_API_KEY, not OPENAI_API_KEY.
  const credentials = endpoint
    ? `${LOCAL_DIR_SETUP}export CODEX_HOME="$EMBERLINE_LOCAL_DIR/codex"; mkdir -p "$CODEX_HOME"; `
    : 'if [ -n "${OPENAI_API_KEY:-}" ] && [ -z "${CODEX_API_KEY:-}" ]; then export CODEX_API_KEY="$OPENAI_API_KEY"; fi; ';
  // The interactive UI asks to trust the repository root (where the worktree's .git lives).
  const trust =
    '-c "projects.\\"$(dirname "$(git rev-parse --path-format=absolute --git-common-dir 2>/dev/null || pwd)")\\".trust_level=\\"trusted\\"" ';
  const command = options.prompt
    ? `${credentials}EMBERLINE_STEP_HOOK="${options.hookCommand ?? 'emberline-hook'}" emberline-codex.mjs ${bin} exec --json ${noUpdate}${access}--skip-git-repo-check -o "$EMBERLINE_ANSWER_FILE" ${servers}${codexModel}"$EMBERLINE_PROMPT"`
    : `${credentials}${bin} ${noUpdate}${trust}${autoApprove ? '--dangerously-bypass-approvals-and-sandbox ' : ''}${servers}${codexModel}`.trim();
  return buildWrappedCliLaunchSpec({
    agent: CODEX_ADAPTER_ID,
    runId: options.runId,
    hookToken: options.hookToken,
    coreUrl: options.coreUrl,
    hookCommand: options.hookCommand,
    prompt:
      options.prompt && options.permissionMode === 'plan'
        ? `${PLAN_ONLY}\n\n${options.prompt}`
        : options.prompt,
    command,
    autoApprove,
    browserTools: options.browserTools,
    mcpServers: options.mcpServers,
    transcriptProbe: CODEX_TRANSCRIPT_PROBE,
    writesAnswer: true,
    reportsSteps: true,
    extraEnv: options.extraEnv,
    ...(endpoint
      ? {
          env: {
            ...NO_CLOUD_KEYS,
            EMBERLINE_LOCAL_URL: `${endpoint.baseUrl}/v1`,
            EMBERLINE_LOCAL_KEY: endpoint.key,
            EMBERLINE_LOCAL_MODEL: endpoint.model,
          },
        }
      : {}),
  });
}

export const codexAdapter: ProviderAdapter = {
  id: CODEX_ADAPTER_ID,
  displayName: 'Codex',
  hooks: 'wrapper',
  completionSignal: 'exit',
  browserTools: true,
  endpointApi: 'responses',
  launch: (ctx) =>
    buildCodexLaunchSpec({
      runId: ctx.runId,
      hookToken: ctx.hookToken,
      coreUrl: ctx.coreUrl,
      hookCommand: ctx.hookCommand,
      permissionMode: ctx.permissionMode,
      model: ctx.model,
      prompt: ctx.prompt,
      extraEnv: ctx.extraEnv,
      endpoint: ctx.endpoint,
      browserTools: ctx.browserTools,
      mcpServers: ctx.mcpServers,
    }),
  decoratePrompt: decorateWithPersona,
  // Its read-only sandbox is bubblewrap too, which cannot run inside the runner.
  planNeedsLock: true,
  // `codex exec` never stops to ask: its approval policy is `never` without a terminal.
  headlessProblem: () => null,
  nextState: (current, event, payload, options) =>
    nextStateFromHookWith(
      { isRateLimit: (e, p) => rateLimitFromCodexHook(e, p, options) !== undefined },
      current,
      event,
      payload,
    ),
  rateLimitFromHook: rateLimitFromCodexHook,
  rateLimitFromScreen: rateLimitFromCodexScreen,
  transientErrorFromHook: transientErrorFromCodexHook,
};
