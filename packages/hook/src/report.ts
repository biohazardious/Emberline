/** Reports an MCP tool call to core as the hooks Claude Code would send for it. */
import type { RunEnv } from './run-env.js';

const TIMEOUT_MS = 2_000;

export type ToolReporter = (
  event: 'PreToolUse' | 'PostToolUse',
  payload: { tool_name: string; tool_input?: Record<string, unknown> },
) => void;

/** Reports go out one after the other, so a step never ends before it began. Failures change nothing. */
export function toolReporter(env: RunEnv): ToolReporter & { done: () => Promise<void> } {
  let last: Promise<unknown> = Promise.resolve();
  const report: ToolReporter = (event, payload) => {
    const runId = env.EMBERLINE_RUN_ID;
    if (!runId || !env.EMBERLINE_HOOK_TOKEN) return;
    const body = JSON.stringify({ runId, event, receivedAt: new Date().toISOString(), payload });
    last = last
      .then(() =>
        fetch(new URL('/api/internal/hooks', env.EMBERLINE_CORE_URL || 'http://127.0.0.1:7420'), {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            authorization: `Bearer ${env.EMBERLINE_HOOK_TOKEN}`,
          },
          body,
          signal: AbortSignal.timeout(TIMEOUT_MS),
        }),
      )
      .catch(() => undefined);
  };
  return Object.assign(report, { done: () => last.then(() => undefined) });
}
