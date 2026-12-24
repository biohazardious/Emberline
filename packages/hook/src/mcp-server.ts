/**
 * The `emberline` MCP server. `ticket_complete`: an agent tells Emberline its ticket is finished (or
 * blocked). `preview`: it starts its run's own preview and gets the URL to open in the browser.
 * `check_result`: it says how its check of the app in the browser ended. `test_account`: it gets the
 * login its task may use in the app. All of them post to core with the same per-run token the hooks use, for the run in the env (never one given in
 * the arguments). Failures come back as tool errors; nothing here may crash the CLI that launched it.
 */
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import type { ToolReporter } from './report.js';
import type { RunEnv } from './run-env.js';

const TIMEOUT_MS = 15_000;
/** Core waits up to 5 min for a container preview (AGENT_PREVIEW_WAIT_MS), then answers `starting`. */
const PREVIEW_TIMEOUT_MS = 6 * 60_000;
/** While the preview call waits: progress keeps a client that resets its timeout on progress waiting. */
const PROGRESS_EVERY_MS = 10_000;
/** Claude Code's name for the `preview` tool, by which core knows it. */
const PREVIEW_TOOL = 'mcp__emberline__preview';
/** Claude Code's name for the `test_account` tool. */
const TEST_ACCOUNT_TOOL = 'mcp__emberline__test_account';
/** The startup check-in must never hold anything up. */
const CHECK_IN_TIMEOUT_MS = 5_000;
const LIMITS = { summary: 4000, handoff: 8000, blockers: 10, blocker: 500 } as const;
const CHECK_LIMITS = { summary: 2000, findings: 20, finding: 500 } as const;

/** Inputs are cut to core's limits here so a long note is trimmed rather than refused. */
const inputShape = {
  summary: z.string().describe('What was done, in a few sentences.'),
  handoff: z
    .string()
    .optional()
    .describe('What whoever builds on this next needs to know: APIs added, files, follow-ups.'),
  blockers: z
    .array(z.string())
    .optional()
    .describe('Why the ticket cannot be finished. Non-empty means "not done, a person must look".'),
};

/** Core's answer (`AgentPreviewResponse` in @emberline/protocol, kept local so the server needs no build of it). */
const PreviewAnswer = z.object({
  status: z.enum(['stopped', 'starting', 'running', 'exited', 'failed', 'unavailable']),
  url: z.string().nullable(),
  kind: z.enum(['compose', 'command', 'static']),
  error: z.string().optional(),
  logs: z.string().optional(),
  note: z.string().optional(),
});
type PreviewAnswer = z.infer<typeof PreviewAnswer>;

const PREVIEW_HTTP_MESSAGES: Record<number, string> = {
  400: 'Emberline rejected the request (invalid fields).',
  401: 'Emberline rejected the token for this run.',
  404: 'Emberline does not know this run.',
  409: 'This run has already ended; no preview was started.',
};

const TEST_ACCOUNT_HTTP_MESSAGES: Record<number, string> = {
  401: 'Emberline rejected the token for this run.',
  404: 'Emberline does not know this run, or has no test accounts yet.',
  409: 'This run has already ended.',
};

/** What the agent reads: the next step in a sentence or two, then the whole answer as JSON. */
export function describePreview(answer: PreviewAnswer): string {
  const fallback = answer.url
    ? ` Open ${answer.url} instead (${answer.kind === 'static' ? "this run's static build" : `the ${answer.kind} preview`}).`
    : ' Build the project and open $EMBERLINE_DEMO_URL instead.';
  let lead: string;
  if (answer.status === 'running' && answer.url && answer.kind !== 'static') {
    lead = `The preview is running (${answer.kind}). Open ${answer.url} in the browser; it serves this run's own work.${
      answer.kind === 'command'
        ? ' The dev server may take a few seconds to listen: retry the navigation if the connection is refused.'
        : ''
    }`;
  } else if (answer.status === 'starting') {
    lead = `The preview is still starting (a container build can take minutes); call \`preview\` again in a minute.${
      answer.url ? ` Meanwhile ${answer.url} serves this run's static build.` : ''
    }`;
  } else if (answer.status === 'unavailable') {
    lead = `No preview can run: ${answer.error ?? 'unknown reason'}.${fallback}`;
  } else {
    lead = `The preview ${answer.status === 'failed' ? 'failed' : `is ${answer.status}`}: ${answer.error ?? 'no reason given'}.${fallback}${
      answer.status === 'failed' ? ' Call `preview` again once it is fixed.' : ''
    }`;
  }
  const notes = answer.note ? `\nNote: ${answer.note}` : '';
  const logs = answer.logs ? `\nLogs (end):\n${answer.logs}` : '';
  return `${lead}${notes}${logs}\n\n${JSON.stringify(answer)}`;
}

/** Core's answer (`AgentTestAccounts` in @emberline/protocol, kept local like the preview's). */
const TestAccountAnswer = z.object({
  accounts: z.array(
    z.object({ name: z.string(), username: z.string(), password: z.string(), note: z.string() }),
  ),
  reason: z.enum(['none_saved', 'not_for_this_task']).nullable(),
});
type TestAccountAnswer = z.infer<typeof TestAccountAnswer>;

/** What the agent reads: how to use the accounts, then each as JSON. */
export function describeTestAccounts({ accounts, reason }: TestAccountAnswer): string {
  if (accounts.length === 0)
    return `${
      reason === 'not_for_this_task'
        ? 'This task is to work without a test account.'
        : 'No test account is saved for this project.'
    } Do not guess a login, and do not look for one in the code. Check what works without signing in; if the app cannot be checked without it, report \`not_tested\` with \`signInNeeded\`.`;
  const lead =
    accounts.length === 1
      ? 'Sign in to the app with this test account.'
      : 'Sign in to the app with each of these test accounts in turn, signing out in between, and compare what each of them can see and do.';
  return `${lead} Use it only in the app's own sign-in form: never write a password into a file, a finding or your answer. If it does not work, report that with \`signInNeeded\` instead of trying others.\n\n${JSON.stringify(accounts, null, 2)}`;
}

const toolError = (text: string) => ({ isError: true as const, content: [{ type: 'text' as const, text }] });
const toolText = (text: string) => ({ content: [{ type: 'text' as const, text }] });

const HTTP_MESSAGES: Record<number, string> = {
  400: 'Emberline rejected the signal (invalid fields).',
  401: 'Emberline rejected the token for this run.',
  404: 'Emberline does not know this run.',
  409: 'This run has already ended; the signal was not recorded.',
};

/**
 * Tells core on startup that this run's agent has the `ticket_complete` tool, so the completion gate
 * may wait for it (a run whose server never checked in advances the old way). Best effort: a failure
 * only goes to `log` (stderr), never throws. Resolves whether core recorded it.
 */
export async function announceCompletionTool(
  env: Record<string, string | undefined> = process.env,
  log: (message: string) => void = (m) => process.stderr.write(m),
): Promise<boolean> {
  const runId = env.EMBERLINE_RUN_ID;
  const token = env.EMBERLINE_HOOK_TOKEN;
  if (!runId || !token) return false;
  const base = env.EMBERLINE_CORE_URL || 'http://127.0.0.1:7420';
  try {
    const res = await fetch(
      new URL(`/api/internal/runs/${encodeURIComponent(runId)}/completion-tool`, base),
      {
        method: 'POST',
        headers: { authorization: `Bearer ${token}` },
        signal: AbortSignal.timeout(CHECK_IN_TIMEOUT_MS),
      },
    );
    if (res.ok) return true;
    log(`emberline-mcp: check-in failed: HTTP ${res.status}\n`);
  } catch (err) {
    log(`emberline-mcp: check-in failed: ${err instanceof Error ? err.message : String(err)}\n`);
  }
  return false;
}

const clipList = (items: readonly string[] | undefined, count: number, length: number): string[] =>
  (items ?? [])
    .map((item) => item.trim().slice(0, length))
    .filter((item) => item.length > 0)
    .slice(0, count);

/** Posts one signal to core for the run in `env`; the text of what went wrong, or null. */
async function postSignal(env: RunEnv, route: string, body: object): Promise<string | null> {
  const runId = env.EMBERLINE_RUN_ID;
  const token = env.EMBERLINE_HOOK_TOKEN;
  if (!runId || !token) return 'not running under Emberline';
  const base = env.EMBERLINE_CORE_URL || 'http://127.0.0.1:7420';
  try {
    const res = await fetch(new URL(`/api/internal/runs/${encodeURIComponent(runId)}/${route}`, base), {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    return res.ok ? null : (HTTP_MESSAGES[res.status] ?? `Emberline answered HTTP ${res.status}.`);
  } catch (err) {
    return `Could not reach Emberline: ${err instanceof Error ? err.message : String(err)}`;
  }
}

/** `cli`: the server of a CLI that ends with its turn and has no hooks of its own (see mcp.ts). */
export function createEmberlineMcpServer(
  env: RunEnv = process.env,
  cli?: { report: ToolReporter },
): McpServer {
  const server = new McpServer({ name: 'emberline', version: '1.0.0' });

  if (!cli)
    server.registerTool(
      'ticket_complete',
      {
        title: 'Signal ticket completion',
        description:
          'Tell Emberline this ticket is finished and its work is saved in the worktree. Give a short summary and a handoff note for whoever builds on it. If the ticket cannot be finished, pass blockers instead. Do not call it while waiting for an answer from a person.',
        inputSchema: inputShape,
      },
      async (args) => {
        const blockers = clipList(args.blockers, LIMITS.blockers, LIMITS.blocker);
        const problem = await postSignal(env, 'complete', {
          summary: args.summary.trim().slice(0, LIMITS.summary),
          handoff: (args.handoff ?? '').slice(0, LIMITS.handoff),
          blockers,
        });
        if (problem) return toolError(problem);
        return toolText(
          blockers.length > 0
            ? 'Recorded the blockers; a person will look at this ticket. Stop now.'
            : 'Recorded. Stop now; Emberline runs the checks and merges.',
        );
      },
    );

  server.registerTool(
    'check_result',
    {
      title: 'Report the result of a browser check',
      description:
        'Tell Emberline how a check of the app in the browser ended. Use it once, at the end, and only when the task asks you to check the app. `passed`: you used the app and it works. `problems`: list each one in findings. `not_tested`: you could not use the app in a browser; say why in the summary.',
      inputSchema: {
        outcome: z.enum(['passed', 'problems', 'not_tested']),
        summary: z.string().describe('What you tried and what happened, in a few sentences.'),
        findings: z
          .array(z.string())
          .optional()
          .describe(
            'Only the problems, one each: what you did, what happened, what should have happened. What works belongs in the summary.',
          ),
        signInNeeded: z
          .boolean()
          .optional()
          .describe('True when you could not get past a sign-in: no test account, or it did not work.'),
      },
    },
    async (args) => {
      const problem = await postSignal(env, 'check-result', {
        outcome: args.outcome,
        summary: args.summary.trim().slice(0, CHECK_LIMITS.summary),
        findings: clipList(args.findings, CHECK_LIMITS.findings, CHECK_LIMITS.finding),
        ...(args.signInNeeded ? { signInNeeded: true } : {}),
      });
      return problem ? toolError(problem) : toolText('Recorded. The check is finished; stop now.');
    },
  );

  server.registerTool(
    'test_account',
    {
      title: 'Get the test account for the app',
      description:
        "Get the login a person saved for signing in to this project's app. Call it only when the app you are checking in the browser asks you to sign in, and use it only there.",
      inputSchema: {},
    },
    async () => {
      const runId = env.EMBERLINE_RUN_ID;
      const token = env.EMBERLINE_HOOK_TOKEN;
      if (!runId || !token) return toolError('not running under Emberline');
      const base = env.EMBERLINE_CORE_URL || 'http://127.0.0.1:7420';
      cli?.report('PreToolUse', { tool_name: TEST_ACCOUNT_TOOL });
      try {
        const res = await fetch(
          new URL(`/api/internal/runs/${encodeURIComponent(runId)}/test-account`, base),
          {
            method: 'POST',
            headers: { authorization: `Bearer ${token}` },
            signal: AbortSignal.timeout(TIMEOUT_MS),
          },
        );
        if (!res.ok)
          return toolError(
            TEST_ACCOUNT_HTTP_MESSAGES[res.status] ?? `Emberline answered HTTP ${res.status}.`,
          );
        const parsed = TestAccountAnswer.safeParse(await res.json().catch(() => null));
        if (!parsed.success) return toolError('Emberline answered with an unexpected response.');
        return toolText(describeTestAccounts(parsed.data));
      } catch (err) {
        return toolError(`Could not reach Emberline: ${err instanceof Error ? err.message : String(err)}`);
      } finally {
        cli?.report('PostToolUse', { tool_name: TEST_ACCOUNT_TOOL });
      }
    },
  );

  server.registerTool(
    'preview',
    {
      title: "Start this run's preview",
      description:
        "Start this run's own preview (its worktree, never main) if it is not running, wait until it is up, and get the URL to open with the browser tools. Use it before checking a web app in the browser. If no preview can run, it says so and names the static build to open instead.",
      inputSchema: {
        restart: z
          .boolean()
          .optional()
          .describe(
            'Start it again even when it runs, e.g. after changing the code a container preview was built from. Ignored while a start is still going; at most one start every 30 s.',
          ),
      },
    },
    async (args, extra) => {
      const runId = env.EMBERLINE_RUN_ID;
      const token = env.EMBERLINE_HOOK_TOKEN;
      if (!runId || !token) return toolError('not running under Emberline');
      const base = env.EMBERLINE_CORE_URL || 'http://127.0.0.1:7420';
      const progressToken = extra._meta?.progressToken;
      let ticks = 0;
      const progress =
        progressToken === undefined
          ? undefined
          : setInterval(() => {
              if (extra.signal.aborted) return;
              ticks += 1;
              void extra
                .sendNotification({
                  method: 'notifications/progress',
                  params: { progressToken, progress: ticks, message: 'waiting for the preview to come up' },
                })
                .catch(() => undefined);
            }, PROGRESS_EVERY_MS);
      cli?.report('PreToolUse', { tool_name: PREVIEW_TOOL });
      let res: Response;
      try {
        res = await fetch(new URL(`/api/internal/runs/${encodeURIComponent(runId)}/preview`, base), {
          method: 'POST',
          headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
          body: JSON.stringify(args.restart ? { restart: true } : {}),
          // A cancelled tool call stops waiting (and its progress stops with it).
          signal: AbortSignal.any([extra.signal, AbortSignal.timeout(PREVIEW_TIMEOUT_MS)]),
        });
      } catch (err) {
        return toolError(`Could not reach Emberline: ${err instanceof Error ? err.message : String(err)}`);
      } finally {
        clearInterval(progress);
        cli?.report('PostToolUse', { tool_name: PREVIEW_TOOL });
      }
      if (!res.ok)
        return toolError(PREVIEW_HTTP_MESSAGES[res.status] ?? `Emberline answered HTTP ${res.status}.`);
      const parsed = PreviewAnswer.safeParse(await res.json().catch(() => null));
      if (!parsed.success) return toolError('Emberline answered with an unexpected preview response.');
      return toolText(describePreview(parsed.data));
    },
  );

  return server;
}
