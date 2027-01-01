// @vitest-environment happy-dom
import { createElement } from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import { api } from './api';
import type * as ApiModule from './api';
import { QaCheckNote } from './components/liveBrowser/QaCheckNote';
import { apiRoutes, cleanup, renderDom, waitFor } from './domRender';
import { testRun } from './testRun';

vi.mock('./api', async (importOriginal) => ({
  ...(await importOriginal<typeof ApiModule>()),
  api: vi.fn(),
}));
afterEach(async () => {
  await cleanup();
  vi.mocked(api).mockReset();
});

it('takes the run from the list, and asks for it only once it has left the list', async () => {
  const run = testRun('r1');
  let listed = [run];
  vi.mocked(api).mockImplementation(
    apiRoutes({
      'GET /api/runs': () => listed,
      'GET /api/runs/r1': () => run,
      'GET /api/runs/r1/browser': () => ({
        mode: 'waiting',
        shown: true,
        steps: 0,
        recent: [],
        result: null,
      }),
    }),
  );
  const asked = () => vi.mocked(api).mock.calls.filter(([url]) => url === '/api/runs/r1').length;
  const note = createElement(QaCheckNote, { runId: 'r1', onHide: () => undefined });
  await renderDom(note);
  await waitFor(() => expect(document.body.textContent).toContain('QA check'));
  expect(asked()).toBe(0);
  await cleanup();
  listed = [];
  await renderDom(note);
  await waitFor(() => expect(document.body.textContent).toContain('QA check'));
  expect(asked()).toBe(1);
});
