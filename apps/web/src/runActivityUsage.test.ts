// @vitest-environment happy-dom
import type { RunTimeline } from '@emberline/protocol';
import type { UseQueryResult } from '@tanstack/react-query';
import { createElement } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { api } from './api';
import type * as ApiModule from './api';
import { RunActivity } from './components/run/RunActivity';
import { apiRoutes, cleanup, click, getButton, renderDom, waitFor } from './domRender';
import { testRun } from './testRun';

vi.mock('./api', async (importOriginal) => ({
  ...(await importOriginal<typeof ApiModule>()),
  api: vi.fn(),
}));

const telemetry = {
  runId: 'r1',
  inputTokens: 12_345,
  outputTokens: 100,
  cachedTokens: 0,
  totalTokens: 12_445,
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
  await waitFor(() => expect(container.textContent).toContain('12.3K tokens read · 100 written'));
  // The exact numbers are a pointer or a tap away.
  const usage = getButton('12.3K tokens read · 100 written');
  expect(usage.title).toBe('12,345 tokens read · 100 written');
  await click(usage);
  expect(container.textContent).toContain('12,345 tokens read · 100 written');
});

it('lists only the steps that failed, and all of them again', async () => {
  const step = (id: string, state: string, text: string, output: string | null) => ({
    id,
    kind: 'command',
    state,
    text,
    output,
  });
  const turn = (id: string, prompt: string, steps: unknown[]) => ({
    id,
    prompt,
    steps,
    stepsOmitted: 0,
    counts: {},
    answer: `Answer ${id}`,
    error: null,
    files: [],
    contextTokens: null,
    point: null,
    startedAt: null,
    endedAt: null,
  });
  const timeline = {
    data: {
      turns: [
        turn('1', 'Fix the prices', [
          step('a', 'ok', 'ls', null),
          step('b', 'failed', 'npm test', 'expected 2 to be 3'),
        ]),
        turn('2', 'Now the colours', [step('c', 'ok', 'cat a.css', null)]),
      ],
      turnsOmitted: 0,
    },
    isPending: false,
    error: null,
  } as unknown as UseQueryResult<RunTimeline>;
  const { container } = await renderDom(createElement(RunActivity, { run, timeline }));
  await click(getButton('Show the failed step', container));
  expect(container.querySelectorAll('.turn-failed-steps')).toHaveLength(1);
  expect(container.textContent).toContain('Fix the prices');
  expect(container.textContent).toContain('expected 2 to be 3');
  expect(container.textContent).not.toContain('Now the colours');
  await click(getButton('Show everything', container));
  expect(container.textContent).toContain('Now the colours');
});
