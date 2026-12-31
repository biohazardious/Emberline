/** Cross-provider review: a different AI CLI reviews a run's diff, read-only, in the runner. */
import { randomUUID } from 'node:crypto';
import { chmod, lstat, mkdir, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { type AgentId, type AgentModelId, CrossCriticIssue, type Language } from '@emberline/protocol';
import { resolveClaudeCliModelFlag } from '@emberline/adapter-claude';
import { z } from 'zod';
import {
  execCommand,
  type HowToRun,
  lastWords,
  RUNNER_BIN,
  runnerSystemCommand,
  withInput,
  withInputFile,
} from '../command-exec.js';
import type { Db } from '../db/index.js';
import { askLocalModel, projectIsLocalOnly } from '../endpoints/local-only.js';
import { execGitFile } from '../git-exec.js';
import { languageName } from '../i18n.js';
import { signInFor } from '../sign-ins.js';
import { noteAnswerCost } from '../usage/answer-costs.js';
import type { Tokens } from '../usage/claude-usage.js';
import { noteAnswerTokens } from '../usage/unsaved-answers.js';
import { SCRATCH_EXCLUDES } from './merge.js';
import { type Copies, inOwnFolder, LIST_NAME } from './own-folder.js';
import { branchBase } from './slop-guard.js';

/** Total diff text in the reviewer's prompt; what does not fit it reads itself ({@link withReviewDiff}). */
const MAX_DIFF_BYTES = 60_000;
const MAX_UNTRACKED_FILE_LINES = 200;
const REVIEW_TIMEOUT_MS = 5 * 60_000;
/** A local model reads a diff more slowly, and may have to be loaded first. */
const LOCAL_REVIEW_TIMEOUT_MS = 15 * 60_000;

export const RivalReview = z.object({
  verdict: z.enum(['PASS', 'NEEDS_FIX']),
  score: z.number().min(0).max(100),
  summary: z.string().min(1),
  issues: z.array(CrossCriticIssue).max(50),
});
export type RivalReview = z.infer<typeof RivalReview>;

/** JSON schema the CLIs enforce on their final answer (`--json-schema`). */
export const RIVAL_REVIEW_JSON_SCHEMA = JSON.stringify({
  type: 'object',
  properties: {
    verdict: { type: 'string', enum: ['PASS', 'NEEDS_FIX'] },
    score: { type: 'integer', minimum: 0, maximum: 100 },
    summary: { type: 'string' },
    issues: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          severity: { type: 'string', enum: ['critical', 'warning', 'nit'] },
          category: { type: 'string' },
          file: { type: 'string' },
          description: { type: 'string' },
          fixRecommendation: { type: 'string' },
        },
        required: ['severity', 'category', 'description', 'fixRecommendation'],
      },
    },
  },
  required: ['verdict', 'score', 'summary', 'issues'],
});

export interface ReviewerCommand {
  file: string;
  args: string[];
  /** What it reads on its standard input: the prompt, unless that is among its arguments. */
  input?: string;
  /** The file it reads there instead, for input with pictures in it. */
  inputFile?: string;
  /** Put before the arguments to ask again, in place of `input`, when it answered nothing. */
  ifEmpty?: string[];
  /** Set for a CLI that starts in a folder of its own, with these copies from the project. */
  copies?: Copies;
  /** As its provider names it, where it was chosen; what an answer costs depends on it. */
  model?: string;
}

/**
 * Claude Code with its reading tools and nothing else, in the folder it starts in and with only the
 * user's own settings. Not plan mode: that one leaves it all its tools, and answers with Sonnet when it
 * is asked for Haiku.
 */
export const CLAUDE_READ_ONLY: readonly string[] = [
  ...['--permission-mode', 'dontAsk'],
  ...['--tools', 'Read,Glob,Grep'],
  '--strict-mcp-config',
  ...['--setting-sources', 'user'],
];

/** Antigravity has no tool that lists a folder, and finds out only by trying that commands are refused. */
export const AGY_READS = `Commands are refused here, also ls and grep. ${LIST_NAME} has the path of every file: read it first, then the files with your tool for that.`;

/** Antigravity takes hooks, servers and plugins from any folder it works in, so it gets one of its own. */
const AGY_FOLDER = `You are in a folder with copies of the changed files, if there are any. The rest of the repository is not here, so do not report it as missing. ${AGY_READS}`;

/**
 * Antigravity cannot be started without its tools. Without a terminal it ends at the first use of one
 * that it would have to ask for, and with no answer; what a rule refuses it works around.
 */
const AGY_ONLY_READS = [
  'write_file(*)',
  'command(*)',
  'unsandboxed(*)',
  'mcp(*)',
  'read_url(*)',
  'execute_url(*)',
];
const agySettings = (noTools: boolean): string =>
  JSON.stringify({ permissions: { deny: noTools ? ['read_file(*)', ...AGY_ONLY_READS] : AGY_ONLY_READS } });
/** Antigravity uses the key in its environment only with this among its settings. */
const withGeminiKey = (arg: string): string =>
  arg.startsWith('{"permissions":') ? `{"modelProvider":"gemini",${arg.slice(1)}` : arg;

/**
 * The non-interactive command of a CLI that answers with structured output under `schema`, read-only
 * (it may read files but never edit or run commands). Both CLIs print a JSON envelope
 * whose `structured_output` holds the schema-checked answer. `cliModel` names
 * the model as the CLI does, in place of `model`; without it Antigravity uses its default.
 */
export function structuredCommand(
  agent: AgentId,
  prompt: string,
  model: AgentModelId,
  schema: string,
  cliModel?: string,
  noTools = false,
  /** For work that is not a review: how long it may take, and what Antigravity is told of its folder. */
  { timeoutMs = REVIEW_TIMEOUT_MS, folder = AGY_FOLDER } = {},
): ReviewerCommand | null {
  if (agent === 'claude') {
    const flag = cliModel ?? resolveClaudeCliModelFlag(model);
    return {
      file: process.env.EMBERLINE_CLAUDE_COMMAND?.trim() || 'claude',
      args: [
        '-p',
        '--output-format',
        'json',
        '--json-schema',
        schema,
        ...(noTools ? ['--permission-mode', 'dontAsk'] : CLAUDE_READ_ONLY),
        '--no-session-persistence',
        ...(flag ? ['--model', flag] : []),
      ],
      input: prompt,
    };
  }
  if (agent === 'antigravity') {
    const input = noTools ? prompt : `${prompt}\n\n${folder}`;
    return {
      // The raw binary: the runner's `agy` wrapper rewrites -p for interactive runs.
      file:
        process.env.EMBERLINE_AGY_COMMAND?.trim() ||
        path.join(process.env.EMBERLINE_TOOLS_DIR ?? '/opt/ai-tools', 'bin', 'agy'),
      args: [
        // Without -p it reads the prompt on its standard input.
        '--settings',
        agySettings(noTools),
        '--mode',
        'plan',
        '--output-format',
        'json',
        '--json-schema',
        schema,
        ...(cliModel ? ['--model', cliModel] : ['--effort', 'high']),
        '--print-timeout',
        `${Math.floor(timeoutMs / 1000) - 20}s`,
      ],
      input,
      model: cliModel,
      ...(noTools ? {} : { ifEmpty: ['-p', input], copies: { files: [] } }),
    };
  }
  return null;
}

export function supportsRivalReview(agent: AgentId): boolean {
  return agent === 'claude' || agent === 'antigravity';
}

interface DiffPart {
  file: string;
  text: string;
}

const bytes = (text: string) => Buffer.byteLength(text);

/** The run's changes against the branch it started from, plus untracked files, one part for each file. */
export async function collectReviewDiff(workspacePath: string): Promise<DiffPart[]> {
  const git = (args: string[]) =>
    execGitFile(['-C', workspacePath, '-c', 'core.quotePath=false', ...args], { timeout: 30_000 }).then(
      (r) => r.stdout,
    );
  const base = (await branchBase(workspacePath)) ?? 'HEAD';
  const parts = (await git(['diff', '--no-color', base]).catch(() => ''))
    .split(/^(?=diff --git )/m)
    .filter(Boolean)
    .map((text) => ({ file: /^diff --git .* "?b\/(.*?)"?$/m.exec(text)?.[1] ?? 'a file', text }));
  let size = parts.reduce((sum, part) => sum + bytes(part.text), 0);
  const untracked = (
    await git(['ls-files', '--others', '--exclude-standard', '--', '.', ...SCRATCH_EXCLUDES]).catch(() => '')
  )
    .split('\n')
    .filter(Boolean);
  for (const file of untracked) {
    const head = `--- /dev/null\n+++ b/${file} (new, untracked)\n`;
    if (size > MAX_DIFF_BYTES) {
      parts.push({ file, text: `${head}(not shown here: read the file itself)\n` });
      continue;
    }
    // Read beside the agents, as they see the file (a link of theirs resolves in the runner, never in ops).
    const text = await execCommand(
      runnerSystemCommand({
        file: RUNNER_BIN.head,
        args: ['-n', String(MAX_UNTRACKED_FILE_LINES + 1), '--', file],
        cwd: workspacePath,
      }),
    )
      .then((r) => (r.exitCode === 0 ? r.stdout : ''))
      .catch(() => '');
    const lines = text.split(/(?<=\n)/);
    const shown =
      lines.length > MAX_UNTRACKED_FILE_LINES
        ? `${lines.slice(0, MAX_UNTRACKED_FILE_LINES).join('')}(only its first ${MAX_UNTRACKED_FILE_LINES} lines are shown here: read the rest in the file)\n`
        : `${text}${text.endsWith('\n') ? '' : '\n'}`;
    size += bytes(shown);
    parts.push({ file, text: `${head}${shown}` });
  }
  return parts;
}

/** As much of `text` as fits in `room` bytes, in whole lines. */
function firstLines(text: string, room: number): string {
  const cut = Buffer.from(text).subarray(0, room).toString('utf8');
  return cut.slice(0, cut.lastIndexOf('\n') + 1);
}

/**
 * Hands `use` the changes as they go into the reviewer's prompt. When they are too long, as many files
 * as possible are in it whole, and all of the diff is in a file of the worktree for as long as `use`
 * takes: the reviewer is told where each of the others starts. `copies` are what it needs of the
 * worktree when it does not work there itself.
 */
export async function withReviewDiff<T>(
  workspacePath: string,
  use: (diff: string, copies: Copies) => Promise<T>,
): Promise<T> {
  const parts = await collectReviewDiff(workspacePath);
  let room = MAX_DIFF_BYTES;
  const shown = new Set<DiffPart>();
  for (const part of [...parts].sort((a, b) => bytes(a.text) - bytes(b.text))) {
    if (bytes(part.text) > room) break;
    room -= bytes(part.text);
    shown.add(part);
  }
  const files = [...new Set(parts.map((p) => p.file))];
  if (shown.size === parts.length) return use(parts.map((p) => p.text).join(''), { files });

  let line = 1;
  let index = '';
  let begun = '';
  for (const part of parts) {
    if (!shown.has(part)) {
      if (!begun) begun = `${firstLines(part.text, room)}… (${part.file} goes on)\n`;
      // A list that is itself too long ends in the file too.
      if (index.length < MAX_DIFF_BYTES / 4) index += `- ${part.file}: line ${line}\n`;
      else if (!index.endsWith('…\n')) index += '…\n';
    }
    line += part.text.split('\n').length - 1;
  }
  const most = parts
    .filter((p) => shown.has(p))
    .map((p) => p.text)
    .join('');
  const name = `.emberline/review-${randomUUID()}.diff`;
  const file = path.join(workspacePath, name);
  const written = await writeBeside(file, parts.map((p) => p.text).join(''));
  try {
    return await use(
      `${most}${begun}… (diff truncated)\n\n` +
        (written
          ? `Not all of it fits here. The whole diff is in ${name}: read these files' changes there too, before you judge:\n${index}`
          : `Not all of it fits here. Read these files in the repository too, before you judge:\n${index.replaceAll(/: line \d+$/gm, '')}`),
      { files, ...(written ? { extra: name } : {}) },
    );
  } finally {
    if (written) await rm(file, { force: true }).catch(() => undefined);
  }
}

/** Writes a new file into the worktree's `.emberline`, unless an agent put a link in that place. */
async function writeBeside(file: string, text: string): Promise<boolean> {
  const dir = path.dirname(file);
  try {
    await mkdir(dir, { recursive: true });
    if (!(await lstat(dir)).isDirectory()) return false;
    await writeFile(file, text, { flag: 'wx' });
    // Agents run as another user than core.
    await chmod(file, 0o644);
    return true;
  } catch {
    return false;
  }
}

export function buildRivalPrompt(params: {
  authorAgent: string;
  ticketTitle?: string | null;
  ticketBody?: string | null;
  diff: string;
  language: Language;
}): string {
  return [
    `You are a strict senior code reviewer. Another AI coding agent (${params.authorAgent}) made the changes below in this repository.`,
    'Review them for correctness bugs, security problems, missing error handling, missing or weak tests, and changes that do not fit the task.',
    'Do NOT modify any files or run commands; you may read files in the repository for context, and its rules in CLAUDE.md or AGENTS.md if it has them.',
    params.language === 'en'
      ? ''
      : `Write the summary, descriptions and recommendations in ${languageName(params.language)}: a person reads them.`,
    'Return PASS only if nothing blocks merging. List every problem as an issue (severity critical|warning|nit, file as path:line when known) with a concrete fix recommendation. Score 0-100 for overall quality.',
    '',
    `Task: ${params.ticketTitle ?? '(no ticket)'}`,
    params.ticketBody ? `Task details:\n${params.ticketBody.slice(0, 4_000)}` : '',
    '',
    'Changes (git diff against the base branch):',
    '```diff',
    params.diff || '(no changes)',
    '```',
  ]
    .filter((line) => line !== '')
    .join('\n');
}

const Usage = z.object({
  input_tokens: z.number(),
  output_tokens: z.number(),
  cache_creation_input_tokens: z.number().default(0),
  cache_read_input_tokens: z.number().default(0),
  /** Antigravity's name for them. */
  cache_read_tokens: z.number().default(0),
});

export function tokensOf(usage: unknown): Tokens | null {
  const { data } = Usage.safeParse(usage);
  return data
    ? {
        input: data.input_tokens,
        output: data.output_tokens,
        cacheRead: data.cache_read_input_tokens + data.cache_read_tokens,
        cacheCreation: data.cache_creation_input_tokens,
      }
    : null;
}

/** What the CLI says it used, if it does; counted for the usage page when its agent keeps no log of it. */
export function countTokens(agent: AgentId, usage: unknown): number | null {
  const { data } = Usage.safeParse(usage);
  if (!data) return null;
  if (agent === 'claude')
    noteAnswerTokens(agent, {
      input: data.input_tokens,
      output: data.output_tokens,
      cacheRead: data.cache_read_input_tokens,
      cacheCreation: data.cache_creation_input_tokens,
    });
  return (
    data.input_tokens +
    data.output_tokens +
    data.cache_creation_input_tokens +
    data.cache_read_input_tokens +
    data.cache_read_tokens
  );
}

export type RivalReviewOutcome = { ok: true; review: RivalReview } | { ok: false; reason: string };

/** Whether a CLI that ended well printed no structured answer, and no error either. */
function answeredNothing(stdout: string): boolean {
  try {
    const envelope = JSON.parse(stdout) as { structured_output?: unknown; is_error?: boolean } | null;
    return !envelope?.is_error && envelope?.structured_output == null;
  } catch {
    return true;
  }
}

/** What Antigravity ended at without an answer, as it names it. */
const Denied = z.object({ denied_actions: z.array(z.object({ display_name: z.string() })).min(1) });

type StructuredAnswer =
  | { ok: true; output: unknown; tokens: number | null }
  | { ok: false; reason: string; tokens?: number | null };

/**
 * Runs a structured command once in the runner (via ptyd exec) and returns the envelope's
 * `structured_output`, unchecked, or why there is none. `tokens`: what the CLI says it used, if it does.
 */
export async function runStructuredCommand(
  agent: AgentId,
  command: ReviewerCommand,
  cwd: string,
  timeoutMs: number,
  env: Record<string, string> = {},
  how: HowToRun = {},
): Promise<StructuredAnswer> {
  const chosen =
    agent === 'antigravity' && env.GEMINI_API_KEY
      ? { ...command, args: command.args.map(withGeminiKey) }
      : command;
  if (!chosen.copies) return runIn(agent, chosen, cwd, timeoutMs, env, how);
  return inOwnFolder(cwd, chosen.copies, (folder) => runIn(agent, chosen, folder, timeoutMs, env, how)).catch(
    (error: Error) => ({ ok: false, reason: error.message }),
  );
}

async function runIn(
  agent: AgentId,
  command: ReviewerCommand,
  cwd: string,
  timeoutMs: number,
  env: Record<string, string>,
  how: HowToRun,
): Promise<StructuredAnswer> {
  const run = ({ file, args, input, inputFile }: ReviewerCommand) =>
    execCommand({
      target: 'runner',
      ...(inputFile !== undefined
        ? withInputFile({ file, args, env }, inputFile)
        : input === undefined
          ? { file, args, env }
          : withInput({ file, args, env }, input)),
      cwd,
      timeoutMs,
      signIn: signInFor(agent),
      ...how,
    });
  let result;
  try {
    result = await run(command);
    if (command.ifEmpty && !result.timedOut && result.exitCode === 0 && answeredNothing(result.stdout))
      result = await run({ file: command.file, args: [...command.ifEmpty, ...command.args] });
  } catch (error) {
    return { ok: false, reason: (error as Error).message };
  }
  if (result.timedOut) return { ok: false, reason: `${agent} timed out` };
  let envelope: {
    structured_output?: unknown;
    is_error?: boolean;
    status?: string;
    result?: unknown;
    usage?: unknown;
    total_cost_usd?: unknown;
  };
  try {
    const lines = result.stdout.trim();
    // As a stream it prints a line for each step, and the envelope last.
    envelope = JSON.parse(
      command.inputFile === undefined ? lines : lines.slice(lines.lastIndexOf('\n') + 1),
    ) as typeof envelope;
  } catch {
    const detail = lastWords(result);
    return { ok: false, reason: `${agent} exited ${result.exitCode}${detail ? `: ${detail}` : ''}` };
  }
  const tokens = countTokens(agent, envelope.usage);
  const usd = typeof envelope.total_cost_usd === 'number' ? envelope.total_cost_usd : null;
  // An error before the question was asked used nothing.
  if (!envelope.is_error || tokens || usd)
    noteAnswerCost(agent, env, { tokens: tokensOf(envelope.usage), model: command.model, usd });
  if (envelope.is_error) {
    const said = typeof envelope.result === 'string' ? envelope.result.trim().slice(0, 300) : '';
    return {
      ok: false,
      reason: `${agent} reported an error${said ? `: ${said}` : ''}`,
      tokens,
    };
  }
  const denied = envelope.structured_output == null ? Denied.safeParse(envelope).data : undefined;
  if (denied)
    return {
      ok: false,
      reason: `${agent} wanted to use a tool that is refused here (${denied.denied_actions[0]!.display_name.slice(0, 60)}) and gave no answer`,
      tokens,
    };
  return { ok: true, output: envelope.structured_output, tokens };
}

export type LocalReviewer = (
  workspacePath: string,
  prompt: string,
) => Promise<RivalReviewOutcome & { model?: string }>;

/** Who reviews the runs of a project that uses only local models: such a model. Null for other projects. */
export function localReviewer(
  db: Db,
  run: { projectId: string; model: string | null },
): LocalReviewer | null {
  return projectIsLocalOnly(db, run.projectId)
    ? (workspacePath, prompt) => runLocalReview(db, { workspacePath, prompt, preferred: run.model })
    : null;
}

async function runLocalReview(
  db: Db,
  params: { workspacePath: string; prompt: string; preferred: string | null },
): Promise<RivalReviewOutcome & { model?: string }> {
  const answer = await askLocalModel(db, {
    prompt: params.prompt,
    schema: RIVAL_REVIEW_JSON_SCHEMA,
    cwd: params.workspacePath,
    timeoutMs: LOCAL_REVIEW_TIMEOUT_MS,
    preferred: params.preferred,
  });
  if (!answer.ok) return answer;
  const parsed = RivalReview.safeParse(answer.output);
  if (!parsed.success) return { ok: false, reason: `${answer.model} returned no valid structured review` };
  return {
    ok: true,
    review: { ...parsed.data, score: Math.round(parsed.data.score) },
    model: answer.model,
  };
}

/** Runs the reviewer CLI once in the runner and validates its structured answer. */
export async function runRivalReview(params: {
  reviewer: AgentId;
  model: AgentModelId;
  workspacePath: string;
  prompt: string;
  /** What a reviewer that does not work in the worktree gets of it. */
  copies?: Copies;
}): Promise<RivalReviewOutcome> {
  const command = structuredCommand(params.reviewer, params.prompt, params.model, RIVAL_REVIEW_JSON_SCHEMA);
  if (!command) return { ok: false, reason: `${params.reviewer} has no non-interactive review mode` };
  if (command.copies && params.copies) command.copies = params.copies;
  const run = await runStructuredCommand(params.reviewer, command, params.workspacePath, REVIEW_TIMEOUT_MS);
  if (!run.ok) return run;
  const parsed = RivalReview.safeParse(run.output);
  if (!parsed.success) return { ok: false, reason: `${params.reviewer} returned no valid structured review` };
  return { ok: true, review: { ...parsed.data, score: Math.round(parsed.data.score) } };
}
