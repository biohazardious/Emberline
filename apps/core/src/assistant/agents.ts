/**
 * How the agents without a structured, tool-free mode of their own answer for the assistant: Codex,
 * Copilot and Aider. Each starts without its tools. A flag its CLI does not know ends the command, so
 * a version that could not be held to that gives no answer.
 */
import type { AgentId } from '@emberline/protocol';
import { execCommand, lastWords } from '../command-exec.js';
import { inJson, jsonIn } from '../endpoints/local-only.js';

/** Codex's tools. Its newest models reach all of them through the code mode host. */
const CODEX_OFF = [
  'shell_tool',
  'unified_exec',
  'code_mode_host',
  'view_image',
  'apps',
  'plugins',
  'multi_agent',
  'multi_agent_v2',
  'goals',
  'sleep_tool',
  'image_generation',
  'tool_suggest',
  'hooks',
  'skill_mcp_dependency_install',
];
/** `codex exec` reads CODEX_API_KEY, not OPENAI_API_KEY. */
const CODEX_KEY =
  'if [ -n "${OPENAI_API_KEY:-}" ] && [ -z "${CODEX_API_KEY:-}" ]; then export CODEX_API_KEY="$OPENAI_API_KEY"; fi; exec "$0" "$@"';
/** What Codex reports when it did use a tool. */
const CODEX_WORK = new Set([
  'command_execution',
  'file_change',
  'mcp_tool_call',
  'web_search',
  'collab_tool_call',
]);

const env = (name: string, fallback: string): string => process.env[name]?.trim() || fallback;

interface Question {
  file: string;
  args: string[];
  env?: Record<string, string>;
}

/** `model`: as the CLI names it; without one it uses its own default. */
export function wordsCommand(agent: AgentId, prompt: string, model?: string): Question | null {
  const pick = model ? ['--model', model] : [];
  if (agent === 'codex')
    return {
      file: 'sh',
      args: [
        '-c',
        CODEX_KEY,
        env('EMBERLINE_CODEX_COMMAND', 'codex'),
        'exec',
        '--json',
        '--ephemeral',
        '--skip-git-repo-check',
        // Neither the person's MCP servers nor their rules.
        '--ignore-user-config',
        '--ignore-rules',
        // It would refuse a patch too, the one tool that some models keep.
        '--sandbox',
        'read-only',
        ...[
          'approval_policy="never"',
          'web_search="disabled"',
          'check_for_update_on_startup=false',
          // Its newest models start helper agents whatever `features.multi_agent` says.
          'agents.enabled=false',
          ...CODEX_OFF.map((feature) => `features.${feature}=false`),
        ].flatMap((setting) => ['-c', setting]),
        ...pick,
        prompt,
      ],
    };
  if (agent === 'copilot')
    return {
      file: env('EMBERLINE_COPILOT_COMMAND', 'copilot'),
      args: [
        '--available-tools=',
        ...['shell', 'write', 'read', 'url', 'memory'].map((tool) => `--deny-tool=${tool}`),
        '--disable-builtin-mcps',
        '--no-custom-instructions',
        '--no-ask-user',
        '--silent',
        ...pick,
        '-p',
        prompt,
      ],
      env: { COPILOT_AUTO_UPDATE: 'false', COPILOT_ALLOW_ALL: '' },
    };
  if (agent === 'aider')
    return {
      file: env('EMBERLINE_AIDER_COMMAND', 'aider'),
      // Aider has no tools: it adds files to the chat, edits, and runs commands it suggests.
      args: [
        ...['--chat-mode', 'ask', '--dry-run', '--no-git', '--map-tokens', '0'],
        ...['--no-suggest-shell-commands', '--no-detect-urls', '--no-auto-lint', '--no-auto-test'],
        ...['--no-stream', '--no-pretty', '--no-gitignore', '--no-check-update', '--analytics-disable'],
        ...['--no-show-release-notes', '--no-show-model-warnings', '--no-restore-chat-history'],
        ...['--chat-history-file', '/dev/null', '--input-history-file', '/dev/null'],
        ...pick,
        '--message',
        prompt,
      ],
    };
  return null;
}

interface CodexEvent {
  type?: string;
  message?: string;
  error?: { message?: string };
  item?: { type?: string; text?: string };
  usage?: { input_tokens?: number; output_tokens?: number };
}

/** The last message of a `codex exec --json` run, what it used, and whether it worked with a tool. */
export function readCodexEvents(stdout: string): {
  text: string;
  tokens: number | null;
  error: string | null;
  worked: boolean;
} {
  const said = { text: '', tokens: null as number | null, error: null as string | null, worked: false };
  for (const line of stdout.split('\n')) {
    let event: CodexEvent | null;
    try {
      event = JSON.parse(line) as CodexEvent | null;
    } catch {
      continue;
    }
    if (event?.item?.type && CODEX_WORK.has(event.item.type)) said.worked = true;
    if (event?.type === 'item.completed' && event.item?.type === 'agent_message')
      said.text = event.item.text ?? '';
    // Cached tokens are among the input tokens.
    if (event?.type === 'turn.completed' && event.usage)
      said.tokens = (event.usage.input_tokens ?? 0) + (event.usage.output_tokens ?? 0);
    if (event?.type === 'turn.failed' || event?.type === 'error')
      said.error = event.error?.message ?? event.message ?? 'no reason given';
  }
  return said;
}

/** One question to such an agent. The answer is JSON, unchecked against `schema`. */
export async function askInWords(
  agent: AgentId,
  name: string,
  question: {
    prompt: string;
    schema: string;
    model?: string;
    cwd: string;
    env: Record<string, string>;
    timeoutMs: number;
  },
): Promise<
  { ok: true; output: unknown; tokens: number | null } | { ok: false; reason: string; tokens?: number | null }
> {
  const command = wordsCommand(agent, inJson(question.prompt, question.schema), question.model);
  if (!command) return { ok: false, reason: `${name} cannot answer here` };
  let result;
  try {
    result = await execCommand({
      target: 'runner',
      ...command,
      env: { ...question.env, ...command.env },
      cwd: question.cwd,
      timeoutMs: question.timeoutMs,
    });
  } catch (error) {
    return { ok: false, reason: (error as Error).message };
  }
  if (result.timedOut) return { ok: false, reason: `${name} timed out` };
  const codex = agent === 'codex' ? readCodexEvents(result.stdout) : null;
  const tokens = codex?.tokens ?? null;
  if (codex?.worked) return { ok: false, reason: `${name} used a tool, so its answer was left out`, tokens };
  if (result.exitCode !== 0 || codex?.error) {
    const why = (codex?.error ?? lastWords(result))?.slice(0, 300);
    return { ok: false, reason: `${name} exited ${result.exitCode}${why ? `: ${why}` : ''}`, tokens };
  }
  const output = jsonIn(codex ? codex.text : result.stdout);
  return output === undefined
    ? { ok: false, reason: `${name} did not answer in the form asked for`, tokens }
    : { ok: true, output, tokens };
}
