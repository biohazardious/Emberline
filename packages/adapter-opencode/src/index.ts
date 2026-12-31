/**
 * OpenCode adapter (docs/DESIGN.md §3.3): OpenCode on a model server of the user's own. Emberline
 * hands it its whole configuration for one run, so the user's own OpenCode settings and logins are
 * neither read nor changed. Checked with OpenCode 2.6.6.
 */
import {
  buildWrappedCliLaunchSpec,
  cliServers,
  CLI_TOOL_TIMEOUT_MS,
  decorateWithPersona,
  DEFAULT_CONTEXT_TOKENS,
  headlessAskProblem,
  isAutonomousPermissionMode,
  type LaunchSpec,
  LOCAL_DIR_SETUP,
  type LocalEndpoint,
  localErrorFromHook,
  nextStateFromHookWith,
  NO_CLOUD_KEYS,
  outputTokens,
  type ProviderAdapter,
  type ProviderLaunchContext,
} from '@emberline/adapter-sdk';
import { openCodeTimeline } from './timeline.js';

export { BACKGROUND_STEP, openCodeTimeline } from './timeline.js';

export const OPENCODE_ADAPTER_ID = 'opencode';
/** What a run may do; `none`: only answer. */
type Access = 'edit' | 'read' | 'none';
/** The one provider OpenCode may use in an Emberline run. */
const PROVIDER = 'emberline';
/** The runner's script around `opencode run`; it logs, shows and ends a run. */
const RUNNER_SCRIPT = 'emberline-opencode.mjs';

/** `codemode: false` gives the model the tools themselves; otherwise it has to write code to call them. */
const serverConfig = (servers: ReturnType<typeof cliServers>) =>
  Object.fromEntries(
    Object.entries(servers).map(([name, { command, args }]) => [
      name,
      { type: 'local', command: [command, ...args], codemode: false, timeout: CLI_TOOL_TIMEOUT_MS },
    ]),
  );

interface QuestionOptions {
  /** The server is asked to think little. */
  lowEffort?: boolean;
  /** Files with pictures to look at, for a model that can. */
  pictures?: readonly string[];
  /** After this many steps the model has to answer. */
  steps?: number;
}

/**
 * OpenCode's whole configuration for one run, passed as OPENCODE_CONFIG_CONTENT, which wins over a
 * project's own opencode.json. The policies refuse every provider but the server, so no setting of
 * the project can send the work to a model in the cloud.
 */
export function openCodeConfig(
  endpoint: LocalEndpoint,
  access: Access,
  servers: ReturnType<typeof cliServers> = {},
  { lowEffort = false, pictures = [], steps }: QuestionOptions = {},
): Record<string, unknown> {
  const context = endpoint.contextTokens ?? DEFAULT_CONTEXT_TOKENS;
  const rule = (effect: 'allow' | 'deny') => (action: string) => ({ action, resource: '*', effect });
  const deny = rule('deny');
  return {
    model: `${PROVIDER}/${endpoint.model}`,
    update: 'disable',
    // Snapshots of the worktree pile up in the user's home; the run's branch is its undo.
    snapshot: false,
    providers: {
      [PROVIDER]: {
        name: 'Local',
        package: '@opencode/ai/providers/openai-compatible',
        settings: { baseURL: `${endpoint.baseUrl}/v1`, apiKey: '{env:EMBERLINE_LOCAL_KEY}' },
        models: {
          [endpoint.model]: {
            modelID: endpoint.model,
            capabilities: {
              tools: true,
              input: pictures.length > 0 ? ['text', 'image'] : ['text'],
              output: ['text'],
            },
            limit: { context, output: outputTokens(context) },
            ...(lowEffort ? { settings: { reasoningEffort: 'low' } } : {}),
          },
        },
      },
    },
    ...(steps ? { agents: { build: { steps } } } : {}),
    ...(access === 'edit' && Object.keys(servers).length > 0
      ? { mcp: { servers: serverConfig(servers) } }
      : {}),
    policies: [
      { action: 'provider.use', resource: '*', effect: 'deny' },
      { action: 'provider.use', resource: PROVIDER, effect: 'allow' },
    ],
    permissions:
      access === 'none'
        ? [deny('*')]
        : access === 'read'
          ? // Reading alone: OpenCode also has tools that make worktrees, sessions and automations.
            [deny('*'), ...['read', 'glob', 'grep'].map(rule('allow'))]
          : // Nobody is there to answer, and a web search would send the task to a search service.
            [deny('question'), deny('websearch')],
  };
}

const environment = (
  endpoint: LocalEndpoint,
  access: Access,
  servers: ReturnType<typeof cliServers> = {},
  question: QuestionOptions = {},
): Record<string, string> => ({
  ...NO_CLOUD_KEYS,
  EMBERLINE_LOCAL_KEY: endpoint.key,
  OPENCODE_CONFIG_CONTENT: JSON.stringify(openCodeConfig(endpoint, access, servers, question)),
  OPENCODE_DISABLE_AUTOUPDATE: '1',
  OPENCODE_DISABLE_MODELS_FETCH: '1',
  OPENCODE_DISABLE_FREE_MODELS: '1',
});

/** The state OpenCode keeps for a run, in the run's own folder. */
const ownState =
  `${LOCAL_DIR_SETUP}export OPENCODE_CONFIG_DIR="$EMBERLINE_LOCAL_DIR/opencode" ` +
  'OPENCODE_DB="$EMBERLINE_LOCAL_DIR/opencode.db"; mkdir -p "$OPENCODE_CONFIG_DIR"; ';
const FORGET = 'rm -f "$OPENCODE_DB" "$OPENCODE_DB-wal" "$OPENCODE_DB-shm"; ';

/**
 * Without these words a small model looks for the missing tools again and again, and never ends. They come
 * under the heading that the protocol's `withoutProjectSummary` knows, so nobody takes them for the person's.
 */
export const PLAN_ONLY =
  '## Plan only\nIn this session you have no tools to change files or to run commands. Read what you need, do not try to do the work, and end with the plan.';

export function buildOpenCodeLaunchSpec(ctx: ProviderLaunchContext): LaunchSpec {
  const { endpoint } = ctx;
  const state = ctx.newConversation ? ownState + FORGET : ownState;
  if (!endpoint) throw new Error('OpenCode runs on a model server of your own; this run names none.');
  const bin = process.env.EMBERLINE_OPENCODE_COMMAND?.trim() || 'opencode';
  // The same id each time: OpenCode makes the session at the first start and continues it at the next.
  const session = `ses_${ctx.runId.replaceAll(/[^A-Za-z0-9]/g, '')}`;
  const model = `--model "$EMBERLINE_LOCAL_MODEL" --session ${session}`;
  const access = ctx.permissionMode === 'plan' ? 'read' : 'edit';
  const browserTools = access === 'edit' && ctx.browserTools;
  const mcpServers = access === 'edit' ? ctx.mcpServers : undefined;
  const log = `\${EMBERLINE_LOCAL_HOME:-$HOME}/.claude/projects/emberline-opencode/${ctx.runId}.jsonl`;
  return buildWrappedCliLaunchSpec({
    agent: OPENCODE_ADAPTER_ID,
    runId: ctx.runId,
    hookToken: ctx.hookToken,
    coreUrl: ctx.coreUrl,
    hookCommand: ctx.hookCommand,
    prompt: ctx.prompt && access === 'read' ? `${ctx.prompt}\n\n${PLAN_ONLY}` : ctx.prompt,
    command: ctx.prompt
      ? `${state}EMBERLINE_OPENCODE_LOG="${log}" ${RUNNER_SCRIPT} ${model}`
      : `${state}${bin} --standalone --auto ${model}`,
    autoApprove: isAutonomousPermissionMode(ctx.permissionMode),
    browserTools,
    mcpServers,
    ...(ctx.prompt ? { transcriptPath: log } : {}),
    extraEnv: ctx.extraEnv,
    env: {
      ...environment(endpoint, access, cliServers({ browserTools, mcpServers })),
      EMBERLINE_LOCAL_MODEL: `${PROVIDER}/${endpoint.model}`,
      EMBERLINE_OPENCODE_COMMAND: bin,
    },
  });
}

/**
 * One question to the server without tools that change anything: the script prints only the answer.
 * Its state is a folder that is gone afterwards.
 */
export function openCodeQuestion(
  endpoint: LocalEndpoint,
  prompt: string,
  access: 'read' | 'none' = 'read',
  options: QuestionOptions = {},
): LaunchSpec {
  const script =
    // A question that was stopped was killed before it could tidy up.
    "find /tmp -maxdepth 1 -name 'emberline-question-*' -mmin +120 -exec rm -rf {} + 2>/dev/null; " +
    'D=$(mktemp -d /tmp/emberline-question-XXXXXX); trap \'rm -rf "$D"\' EXIT; export OPENCODE_CONFIG_DIR="$D" OPENCODE_DB="$D/opencode.db"; ' +
    `${RUNNER_SCRIPT} --model "$EMBERLINE_LOCAL_MODEL" "$@"`;
  return {
    file: 'sh',
    args: ['-c', script, 'sh', ...(options.pictures ?? []).flatMap((file) => ['--file', file])],
    env: {
      ...environment(endpoint, access, {}, options),
      // The project's own settings are for work on it, not for a question about it.
      OPENCODE_DISABLE_PROJECT_CONFIG: '1',
      EMBERLINE_LOCAL_MODEL: `${PROVIDER}/${endpoint.model}`,
      EMBERLINE_OPENCODE_COMMAND: process.env.EMBERLINE_OPENCODE_COMMAND?.trim() || 'opencode',
      EMBERLINE_OPENCODE_ANSWER_ONLY: '1',
      EMBERLINE_PROMPT: prompt,
    },
  };
}

export const openCodeAdapter: ProviderAdapter = {
  id: OPENCODE_ADAPTER_ID,
  displayName: 'OpenCode',
  hooks: 'wrapper',
  completionSignal: 'exit',
  browserTools: true,
  endpointApi: 'chat',
  launch: buildOpenCodeLaunchSpec,
  decoratePrompt: decorateWithPersona,
  headlessProblem: (mode, hasPrompt) => headlessAskProblem('OpenCode', mode, hasPrompt),
  nextState: (current, event, payload) =>
    nextStateFromHookWith({ isRateLimit: () => false }, current, event, payload),
  rateLimitFromHook: () => undefined,
  rateLimitFromScreen: () => undefined,
  transientErrorFromHook: localErrorFromHook,
  timeline: openCodeTimeline,
};
