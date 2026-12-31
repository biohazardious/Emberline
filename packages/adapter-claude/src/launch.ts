/** The command line and environment of a Claude Code session. */
import {
  isAutonomousPermissionMode,
  type LaunchSpec,
  type LocalEndpoint,
  NO_CLOUD_KEYS,
  outputTokens,
} from '@emberline/adapter-sdk';
import { AUTONOMOUS_EXECUTION_POLICY, REPOSITORY_RULES, RUNNER_ENVIRONMENT } from './personas.js';
import {
  buildEmberlineMcpConfig,
  buildHookSettings,
  buildPlaywrightMcpConfig,
  CLAUDE_DIALOG_ENV,
  type ClaudeMcpServerSpec,
  type ClaudePermissionMode,
  COMPLETION_INSTRUCTION,
} from './settings.js';

export interface ClaudeLaunchOptions {
  runId: string;
  /** Per-run secret the hook presents to core. */
  hookToken: string;
  /** Base URL of core as reachable from the runner. */
  coreUrl: string;
  /** Executable names/paths inside the runner. */
  claudeCommand?: string;
  hookCommand?: string;
  permissionMode?: ClaudePermissionMode;
  /** Claude Code's own model id (`fable`, `opus`, `claude-opus-4-8`, ...); none or `auto` keeps its default. */
  model?: string;
  /** Initial prompt; empty starts an idle interactive session. */
  prompt?: string;
  /** Claude session id to continue (`--resume`). */
  resumeSessionId?: string;
  /** When true, passes `--mcp-config` wiring headless `@playwright/mcp`. */
  playwrightMcp?: boolean;
  /** Optional persona-scoped MCP servers from the Factory MCP Registry. */
  customMcpServers?: Record<string, ClaudeMcpServerSpec>;
  /** The run works on a ticket: its prompt gets the `ticket_complete` instruction. */
  ticketRun?: boolean;
  /** Optional active Skill / Rule Plugin instructions to append to the system prompt. */
  extraSystemPrompt?: string;
  /** The user's own model server, and the Claude Code settings folder kept for runs on one. */
  local?: { endpoint: LocalEndpoint; configDir: string };
}

/**
 * Claude Code on a model server of the user's own (experimental: Anthropic does not support it with
 * other models). Claude Code sends its login to whatever ANTHROPIC_BASE_URL names unless a token is
 * set, so one always is; and its own settings folder holds no login to send. Every name it has for a
 * model, the ones for background work included, is the server's model.
 */
function localEnv({ model, baseUrl, contextTokens }: LocalEndpoint): Record<string, string> {
  return {
    ANTHROPIC_BASE_URL: baseUrl,
    ANTHROPIC_MODEL: model,
    ANTHROPIC_DEFAULT_FABLE_MODEL: model,
    ANTHROPIC_DEFAULT_OPUS_MODEL: model,
    ANTHROPIC_DEFAULT_SONNET_MODEL: model,
    ANTHROPIC_DEFAULT_HAIKU_MODEL: model,
    ANTHROPIC_SMALL_FAST_MODEL: model,
    CLAUDE_CODE_SUBAGENT_MODEL: model,
    CLAUDE_CODE_AUTO_MODE_MODEL: model,
    CLAUDE_CODE_DISABLE_ADVISOR_TOOL: '1',
    CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1',
    CLAUDE_CODE_USE_BEDROCK: '',
    CLAUDE_CODE_USE_VERTEX: '',
    ...(contextTokens
      ? {
          CLAUDE_CODE_MAX_CONTEXT_TOKENS: String(contextTokens),
          CLAUDE_CODE_MAX_OUTPUT_TOKENS: String(outputTokens(contextTokens)),
        }
      : {}),
  };
}

/**
 * The servers with what the user entered for them taken out, and the variables that hold it. Every
 * agent can read the command line that names the servers, and none another's environment; Claude Code
 * fills `${NAME}` in. A text that names variables itself is left for Claude Code to fill in.
 */
function withoutValues(servers: Record<string, ClaudeMcpServerSpec>): {
  servers: Record<string, ClaudeMcpServerSpec>;
  env: Record<string, string>;
} {
  const env: Record<string, string> = {};
  const hidden = (value: string): string => {
    if (value === '' || value.includes('${')) return value;
    const name = `EMBERLINE_MCP_${Object.keys(env).length + 1}`;
    env[name] = value;
    return `\${${name}}`;
  };
  const hiddenValues = (values: Record<string, string>) =>
    Object.fromEntries(Object.entries(values).map(([k, v]) => [k, hidden(v)]));
  const without = Object.entries(servers).map(([id, server]): [string, ClaudeMcpServerSpec] => [
    id,
    {
      ...server,
      ...(server.args ? { args: server.args.map(hidden) } : {}),
      ...(server.url ? { url: hidden(server.url) } : {}),
      ...(server.env ? { env: hiddenValues(server.env) } : {}),
      ...(server.headers ? { headers: hiddenValues(server.headers) } : {}),
    },
  ]);
  return { servers: Object.fromEntries(without), env };
}

/** Claude's model families, as Claude Code's aliases name them. */
const CLAUDE_FAMILIES = ['fable', 'opus', 'sonnet', 'haiku'] as const;

const namesFamily = (model: string, family: string) => new RegExp(`(^|-)${family}(-|$)`).test(model);

/**
 * The Claude tier for a route's model, for the Claude fallback of a secondary CLI that is missing
 * (Claude's own launches pass Claude Code's id as it is). Claude's aliases stay what they are,
 * another provider's id maps to the Claude tier of its rank, and a discovered id that names a
 * Claude family (`claude-opus-5-5-high` on Antigravity) maps to that family.
 */
export function resolveClaudeCliModelFlag(model?: string): string | undefined {
  if (!model || model === 'auto') return undefined;
  if (model === 'o3' || model === 'astra') return 'opus';
  if (
    model === 'argon' ||
    model === 'gemini-pro' ||
    model === 'gemini-flash' ||
    model === 'gpt-4o' ||
    model === 'o4-mini' ||
    model === 'sol' ||
    model === 'terra'
  ) {
    return 'sonnet';
  }
  if (model === 'gemini-flash-lite' || model === 'gpt-4o-mini' || model === 'luna') return 'haiku';
  return CLAUDE_FAMILIES.find((family) => namesFamily(model, family));
}

/**
 * In `auto`/`bypassPermissions` the session starts unattended with pre-authorized Bash/Edit/Write
 * permissions and the autonomous non-interactive system prompt.
 */
export function buildLaunchSpec(options: ClaudeLaunchOptions): LaunchSpec {
  const isAutonomous = isAutonomousPermissionMode(options.permissionMode);
  const settings = buildHookSettings(
    options.hookCommand ?? 'emberline-hook',
    5,
    isAutonomous,
    options.permissionMode ?? 'default',
  );
  const customServerKeys = options.customMcpServers ? Object.keys(options.customMcpServers) : [];
  if (isAutonomous && settings.permissions?.allow && customServerKeys.length > 0) {
    const allowSet = new Set(settings.permissions.allow);
    for (const srvId of customServerKeys) {
      allowSet.add(`mcp__${srvId}__*`);
    }
    settings.permissions.allow = Array.from(allowSet);
  }
  // Claude in Chrome would offer to drive the user's own browser (its extension is found through the
  // account) in a dialog nobody answers; runs use the runner's headless Chromium instead.
  const { local } = options;
  const model = local ? local.endpoint.model : options.model;
  // As settings too: a project's own .claude/settings.json could name another server or model, and
  // these win over it.
  const args = [
    '--settings',
    JSON.stringify(local ? { ...settings, env: localEnv(local.endpoint) } : settings),
    '--no-chrome',
  ];
  const custom = withoutValues(options.customMcpServers ?? {});
  // `emberline` is added last so a registry server can never shadow it.
  const mergedServers: Record<string, ClaudeMcpServerSpec> = {
    ...(options.playwrightMcp ? buildPlaywrightMcpConfig().mcpServers : {}),
    ...custom.servers,
    ...buildEmberlineMcpConfig().mcpServers,
  };
  args.push('--mcp-config', JSON.stringify({ mcpServers: mergedServers }));
  // Core hands over Claude Code's own id (an alias or a discovered id); Fable runs as Fable.
  if (model && model !== 'auto') {
    args.push('--model', model);
  }
  if (isAutonomous) {
    // Auto mode asks a Claude model whether a command is safe; on another model nobody could answer
    // that, and the runner is the sandbox, as for every other CLI.
    const cliMode = options.permissionMode === 'bypassPermissions' || local ? 'bypassPermissions' : 'auto';
    args.push('--permission-mode', cliMode);
    let extraPolicy =
      model && namesFamily(model, 'fable')
        ? `${AUTONOMOUS_EXECUTION_POLICY}\n[FABLE DEEP-ANALYSIS MODE: Perform deep architectural synthesis, edge-case analysis, and root-cause verification before writing code.]`
        : AUTONOMOUS_EXECUTION_POLICY;
    extraPolicy = `${extraPolicy}\n\n${RUNNER_ENVIRONMENT}`;
    if (options.extraSystemPrompt?.trim()) {
      extraPolicy = `${extraPolicy}\n\n${options.extraSystemPrompt.trim()}`;
    }
    args.push('--append-system-prompt', extraPolicy);
  } else {
    if (options.permissionMode && options.permissionMode !== 'default') {
      args.push('--permission-mode', options.permissionMode);
    }
    // The autonomous policy carries REPOSITORY_RULES; an attended run gets them here.
    const baseline = `${RUNNER_ENVIRONMENT}\n\n${REPOSITORY_RULES}`;
    const extra = options.extraSystemPrompt?.trim();
    args.push('--append-system-prompt', extra ? `${baseline}\n\n${extra}` : baseline);
  }
  if (options.resumeSessionId) args.push('--resume', options.resumeSessionId);
  // `--` ends option parsing so a prompt starting with "-" is never read as a flag.
  if (options.prompt) {
    args.push('--', options.ticketRun ? `${options.prompt}\n\n${COMPLETION_INSTRUCTION}` : options.prompt);
  }
  return {
    file: options.claudeCommand ?? 'claude',
    args,
    env: {
      ...custom.env,
      EMBERLINE_RUN_ID: options.runId,
      EMBERLINE_HOOK_TOKEN: options.hookToken,
      EMBERLINE_CORE_URL: options.coreUrl,
      DISABLE_AUTOUPDATER: '1',
      // Each run gets a fresh git worktree, and Claude Code (2.1.300+) only inherits folder trust up to
      // the git root, so every run would stop at the "trust this folder?" dialog. The runner container
      // is the sandbox boundary; this tells Claude Code so.
      CLAUDE_CODE_SANDBOXED: '1',
      ...CLAUDE_DIALOG_ENV,
      ...(local
        ? {
            ...NO_CLOUD_KEYS,
            ...localEnv(local.endpoint),
            ANTHROPIC_AUTH_TOKEN: local.endpoint.key,
            CLAUDE_CONFIG_DIR: local.configDir,
          }
        : {}),
    },
  };
}
