/** Cross-provider review: a different AI CLI reviews a run's diff, read-only, in the runner. */
import path from 'node:path';
import { type AgentId, type AgentModelId, CrossCriticIssue, type Language } from '@emberline/protocol';
import { resolveClaudeCliModelFlag } from '@emberline/adapter-claude';
import { z } from 'zod';
import {
  execCommand,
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
import { branchBase } from './slop-guard.js';

/** Total diff text handed to the reviewer; it can read more files itself (read-only tools). */
const MAX_DIFF_CHARS = 60_000;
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
}

/** Antigravity cannot be started without its tools, so each use of one is refused. */
const AGY_NO_TOOLS = JSON.stringify({
  permissions: {
    deny: [
      'read_file(*)',
      'write_file(*)',
      'command(*)',
      'unsandboxed(*)',
      'mcp(*)',
      'read_url(*)',
      'execute_url(*)',
    ],
  },
});

/**
 * The non-interactive command of a CLI that answers with structured output under `schema`, read-only
 * (plan mode: it may read files but never edit or run commands). Both CLIs print a JSON envelope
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
        '--permission-mode',
        // In plan mode Claude Code answers with Sonnet when it is asked for Haiku.
        noTools ? 'dontAsk' : 'plan',
        '--no-session-persistence',
        ...(flag ? ['--model', flag] : []),
      ],
      input: prompt,
    };
  }
  if (agent === 'antigravity') {
    return {
      // The raw binary: the runner's `agy` wrapper rewrites -p for interactive runs.
      file:
        process.env.EMBERLINE_AGY_COMMAND?.trim() ||
        path.join(process.env.EMBERLINE_TOOLS_DIR ?? '/opt/ai-tools', 'bin', 'agy'),
      args: [
        // Without -p it reads the prompt on its standard input.
        ...(noTools ? ['--settings', AGY_NO_TOOLS] : []),
        '--mode',
        'plan',
        '--output-format',
        'json',
        '--json-schema',
        schema,
        ...(cliModel ? ['--model', cliModel] : ['--effort', 'high']),
        '--print-timeout',
        `${Math.floor(REVIEW_TIMEOUT_MS / 1000) - 20}s`,
      ],
      input: prompt,
      ...(noTools ? {} : { ifEmpty: ['-p', prompt] }),
    };
  }
  return null;
}

export function supportsRivalReview(agent: AgentId): boolean {
  return agent === 'claude' || agent === 'antigravity';
}

/** The run's changes against the branch it started from, plus untracked files, capped in size. */
export async function collectReviewDiff(
  workspacePath: string,
): Promise<{ diff: string; truncated: boolean }> {
  const git = (args: string[]) =>
    execGitFile(['-C', workspacePath, ...args], { timeout: 30_000 }).then((r) => r.stdout);
  const base = (await branchBase(workspacePath)) ?? 'HEAD';
  let diff = await git(['diff', '--no-color', base]).catch(() => '');
  const untracked = (await git(['ls-files', '--others', '--exclude-standard']).catch(() => ''))
    .split('\n')
    .filter(Boolean);
  for (const file of untracked) {
    if (diff.length > MAX_DIFF_CHARS) break;
    // Read beside the agents, as they see the file (a link of theirs resolves in the runner, never in ops).
    const text = await execCommand(
      runnerSystemCommand({
        file: RUNNER_BIN.head,
        args: ['-n', String(MAX_UNTRACKED_FILE_LINES), '--', file],
        cwd: workspacePath,
      }),
    )
      .then((r) => (r.exitCode === 0 ? r.stdout : ''))
      .catch(() => '');
    diff += `\n--- /dev/null\n+++ b/${file} (new, untracked)\n${text}`;
  }
  const truncated = diff.length > MAX_DIFF_CHARS;
  return { diff: truncated ? `${diff.slice(0, MAX_DIFF_CHARS)}\n… (diff truncated)` : diff, truncated };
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
    'Do NOT modify any files or run commands; you may read files in the repository for context.',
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

function usedTokens(usage: unknown): number | null {
  const { data } = Usage.safeParse(usage);
  if (!data) return null;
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
): Promise<
  { ok: true; output: unknown; tokens: number | null } | { ok: false; reason: string; tokens?: number | null }
> {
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
  if (envelope.is_error) {
    const said = typeof envelope.result === 'string' ? envelope.result.trim().slice(0, 300) : '';
    return {
      ok: false,
      reason: `${agent} reported an error${said ? `: ${said}` : ''}`,
      tokens: usedTokens(envelope.usage),
    };
  }
  return { ok: true, output: envelope.structured_output, tokens: usedTokens(envelope.usage) };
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
}): Promise<RivalReviewOutcome> {
  const command = structuredCommand(params.reviewer, params.prompt, params.model, RIVAL_REVIEW_JSON_SCHEMA);
  if (!command) return { ok: false, reason: `${params.reviewer} has no non-interactive review mode` };
  const run = await runStructuredCommand(params.reviewer, command, params.workspacePath, REVIEW_TIMEOUT_MS);
  if (!run.ok) return run;
  const parsed = RivalReview.safeParse(run.output);
  if (!parsed.success) return { ok: false, reason: `${params.reviewer} returned no valid structured review` };
  return { ok: true, review: { ...parsed.data, score: Math.round(parsed.data.score) } };
}
