/**
 * How the agents without a structured, tool-free mode of their own answer for the assistant: Codex,
 * Copilot and Aider. Each starts without its tools. A flag its CLI does not know ends the command, so
 * a version that could not be held to that gives no answer.
 */
import type { AgentId } from '@emberline/protocol';
import { z } from 'zod';
import { execCommand, type HowToRun, lastWords, withInput } from '../command-exec.js';
import { inJson, jsonIn } from '../endpoints/local-only.js';
import { signInFor } from '../sign-ins.js';
import type { Tokens } from '../usage/claude-usage.js';
import { noteAnswerCost } from '../usage/answer-costs.js';
import { noteAnswerTokens } from '../usage/unsaved-answers.js';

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
/** Those it reads files with. */
const CODEX_READS = new Set(['shell_tool', 'unified_exec', 'code_mode_host']);
/** `codex exec` reads CODEX_API_KEY, not OPENAI_API_KEY. */
const CODEX_KEY =
  'if [ -n "${OPENAI_API_KEY:-}" ] && [ -z "${CODEX_API_KEY:-}" ]; then export CODEX_API_KEY="$OPENAI_API_KEY"; fi; exec "$0" "$@"';
/** Copilot's tools that only look. */
const COPILOT_READS = 'view,grep,glob';
/** Copilot writes what it used to a file, which is handed on after its error output, below this line. */
const USAGE_LINE = 'emberline-usage';
const COPILOT_USAGE =
  'used=$(mktemp) || exit 1; "$0" "$@" --usage-output-file "$used"; code=$?; ' +
  `{ printf '\\n${USAGE_LINE}\\n'; cat "$used"; } >&2; rm -f "$used"; exit $code`;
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
  /** How the shell that hands it the prompt starts it, where that takes more than its name. */
  run?: string;
  env?: Record<string, string>;
}

/** The command reads the prompt on its standard input. `model`: as the CLI names it; without one it uses its own default. `pictures`: files to look at, for Codex and Copilot. `reads`: it may read the folder it starts in; null for an agent that cannot. */
export function wordsCommand(
  agent: AgentId,
  model?: string,
  pictures: readonly string[] = [],
  reads = false,
): Question | null {
  const pick = model ? ['--model', model] : [];
  if (reads && agent === 'aider') return null;
  if (agent === 'codex')
    return {
      file: env('EMBERLINE_CODEX_COMMAND', 'codex'),
      run: CODEX_KEY,
      args: [
        'exec',
        '--json',
        '--ephemeral',
        '--skip-git-repo-check',
        // Neither the person's MCP servers nor their rules.
        '--ignore-user-config',
        '--ignore-rules',
        // It would refuse a patch too, the one tool that some models keep. One that reads runs commands
        // for it, and Codex's own sandbox does not start in the runner: the runner's lock holds it.
        ...(reads
          ? ['--dangerously-bypass-approvals-and-sandbox']
          : ['--sandbox', 'read-only', '-c', 'approval_policy="never"']),
        ...[
          'web_search="disabled"',
          'check_for_update_on_startup=false',
          // Its newest models start helper agents whatever `features.multi_agent` says.
          'agents.enabled=false',
          ...CODEX_OFF.filter((feature) => !reads || !CODEX_READS.has(feature)).map(
            (feature) => `features.${feature}=false`,
          ),
        ].flatMap((setting) => ['-c', setting]),
        // It takes any number after it, so each one stands in its own argument.
        ...pictures.map((file) => `--image=${file}`),
        ...pick,
        '-',
      ],
    };
  if (agent === 'copilot')
    return {
      file: env('EMBERLINE_COPILOT_COMMAND', 'copilot'),
      args: [
        `--available-tools=${reads ? COPILOT_READS : ''}`,
        ...['shell', 'write', 'url', 'memory', ...(reads ? [] : ['read'])].map(
          (tool) => `--deny-tool=${tool}`,
        ),
        '--disable-builtin-mcps',
        '--no-custom-instructions',
        '--no-ask-user',
        '--silent',
        ...pictures.flatMap((file) => ['--attachment', file]),
        ...pick,
      ],
      run: COPILOT_USAGE,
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
        '--message-file',
        '/dev/stdin',
      ],
    };
  return null;
}

interface CodexEvent {
  type?: string;
  message?: string;
  error?: { message?: string };
  item?: { type?: string; text?: string };
  usage?: { input_tokens?: number; cached_input_tokens?: number; output_tokens?: number };
}

/** The last message of a `codex exec --json` run, what it used, and whether it worked with a tool. */
export function readCodexEvents(stdout: string): {
  text: string;
  tokens: number | null;
  used: Tokens | null;
  error: string | null;
  worked: boolean;
} {
  const said = {
    text: '',
    tokens: null as number | null,
    used: null as Tokens | null,
    error: null as string | null,
    worked: false,
  };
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
    if (event?.type === 'turn.completed' && event.usage) {
      const {
        input_tokens: input = 0,
        cached_input_tokens: cached = 0,
        output_tokens: output = 0,
      } = event.usage;
      said.tokens = input + output;
      said.used = { input: input - cached, output, cacheRead: cached, cacheCreation: 0 };
    }
    if (event?.type === 'turn.failed' || event?.type === 'error')
      said.error = event.error?.message ?? event.message ?? 'no reason given';
  }
  return said;
}

const CopilotUsage = z.object({
  modelMetrics: z.record(
    z.string(),
    z.object({ usage: z.object({ inputTokens: z.number(), outputTokens: z.number() }) }),
  ),
});

/** What Copilot's usage file says. */
export function readCopilotUsage(file: string): number | null {
  const { data } = CopilotUsage.safeParse(jsonIn(file));
  const used = Object.values(data?.modelMetrics ?? {}).map((m) => m.usage.inputTokens + m.usage.outputTokens);
  // Cached tokens are among the input tokens.
  return used.reduce((a, b) => a + b, 0) || null;
}

/** Aider's last lines say "Tokens: 1.2k sent, 340 received." */
export function readAiderUsage(stdout: string): number | null {
  const line = stdout.match(/^Tokens: ([\d.]+)(k?) sent, (?:.*, )?([\d.]+)(k?) received/m);
  if (!line) return null;
  const count = (n: string, k: string) => Math.round(Number(n) * (k ? 1_000 : 1));
  return count(line[1]!, line[2]!) + count(line[3]!, line[4]!) || null;
}

/** One question to such an agent. The answer is JSON, unchecked against `schema`. */
export async function askInWords(
  agent: AgentId,
  name: string,
  question: {
    prompt: string;
    schema: string;
    model?: string;
    /** Files to look at, where the runner can read them. */
    pictures?: readonly string[];
    cwd: string;
    env: Record<string, string>;
    timeoutMs: number;
    /** It may read the files in `cwd`. */
    reads?: boolean;
    how?: HowToRun;
  },
): Promise<
  | { ok: true; output: unknown; tokens: number | null }
  | { ok: false; reason: string; tokens?: number | null; wrongForm?: boolean }
> {
  const command = wordsCommand(agent, question.model, question.pictures, question.reads);
  if (!command) return { ok: false, reason: `${name} cannot answer here` };
  let result;
  try {
    result = await execCommand({
      target: 'runner',
      ...withInput(
        { file: command.file, args: command.args, env: { ...question.env, ...command.env } },
        inJson(question.prompt, question.schema),
        command.run,
      ),
      cwd: question.cwd,
      timeoutMs: question.timeoutMs,
      signIn: signInFor(agent),
      ...question.how,
    });
  } catch (error) {
    return { ok: false, reason: (error as Error).message };
  }
  if (result.timedOut) return { ok: false, reason: `${name} timed out` };
  const codex = agent === 'codex' ? readCodexEvents(result.stdout) : null;
  if (codex?.used) noteAnswerTokens('codex', codex.used);
  // A question that failed before it was asked used nothing.
  if (codex ? codex.used : result.exitCode === 0)
    noteAnswerCost(agent, question.env, { tokens: codex?.used ?? null, model: question.model });
  const [stderr = '', usage = ''] = result.stderr.split(`\n${USAGE_LINE}\n`);
  const tokens =
    agent === 'copilot'
      ? readCopilotUsage(usage)
      : agent === 'aider'
        ? readAiderUsage(result.stdout)
        : (codex?.tokens ?? null);
  if (codex?.worked && !question.reads)
    return { ok: false, reason: `${name} used a tool, so its answer was left out`, tokens };
  if (result.exitCode !== 0 || codex?.error) {
    const why = (codex?.error ?? lastWords({ ...result, stderr }))?.slice(0, 300);
    return { ok: false, reason: `${name} exited ${result.exitCode}${why ? `: ${why}` : ''}`, tokens };
  }
  const output = jsonIn(codex ? codex.text : result.stdout);
  return output === undefined
    ? { ok: false, reason: `${name} did not answer in the form asked for`, tokens, wrongForm: true }
    : { ok: true, output, tokens };
}
