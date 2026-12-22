// @vitest-environment happy-dom
import type { RunTimeline } from '@emberline/protocol';
import type { UseQueryResult } from '@tanstack/react-query';
import { createElement } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { api } from './api';
import type * as ApiModule from './api';
import { RunActivity } from './components/run/RunActivity';
import { apiRoutes, cleanup, renderDom, waitFor } from './domRender';
import { testRun } from './testRun';

vi.mock('./api', async (importOriginal) => ({
  ...(await importOriginal<typeof ApiModule>()),
  api: vi.fn(),
}));

const telemetry = {
  runId: 'r1',
  inputTokens: 800,
  outputTokens: 100,
  cachedTokens: 0,
  totalTokens: 900,
  toolCalls: 1,
  durationSec: 3,
  isEstimated: false,
  tokensPerSecond: null,
};
const run = testRun('r1', { agent: 'opencode', model: 'local/desk/qwen3-coder:30b' });

beforeEach(() => {
  vi.mocked(api).mockImplementation(
    apiRoutes({
      'GET /api/runs/r1': () => ({ ...run, telemetry, events: [], finalMessage: null, lastScreen: null }),
      'GET /api/runs/r1/events': () => [],
      'GET /api/runs': () => [run],
    }),
  );
});
afterEach(cleanup);

it('says what a local run used, also when a live update brought the run without its token counts', async () => {
  const timeline = {
    data: { turns: [], turnsOmitted: 0 },
    isPending: false,
    error: null,
  } as unknown as UseQueryResult<RunTimeline>;
  const { container } = await renderDom(createElement(RunActivity, { run, timeline }));
  await waitFor(() => expect(container.textContent).toContain('Read 800 tokens and wrote 100.'));
});
