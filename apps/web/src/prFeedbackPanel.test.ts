// @vitest-environment happy-dom
import type { PrFeedback, Run } from '@emberline/protocol';
import { createElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { api } from './api';
import type * as ApiModule from './api';
import { PrFeedbackPanel } from './components/review/PrFeedbackPanel';
import { apiRoutes, cleanup, click, getButton, queryButton, renderDom, waitFor } from './domRender';
import { testRun } from './testRun';

vi.mock('./api', async (importOriginal) => ({
  ...(await importOriginal<typeof ApiModule>()),
  api: vi.fn(),
}));

const none: PrFeedback = {
  provider: 'github',
  number: 7,
  url: 'https://github.com/acme/shop/pull/7',
  open: true,
  items: [],
  leftOut: 0,
  checksLeftOut: 0,
  checksPending: false,
  checksUnread: false,
  unpushed: false,
  automatic: false,
  stopped: null,
};
const item = {
  key: 'comment:c1:x',
  kind: 'comment' as const,
  title: null,
  author: 'dev',
  path: 'src/a.ts',
  line: 3,
  text: '<img src=x onerror=alert(1)> use a constant',
  url: null,
};

let feedback: PrFeedback;
let posted: unknown[];
beforeEach(() => {
  posted = [];
  vi.mocked(api).mockImplementation(
    apiRoutes({
      'GET /api/runs/r1/pr-feedback': () => ({ feedback }),
      'POST /api/runs/r1/pr-feedback': (body) => {
        posted.push(body);
        feedback = { ...feedback, items: [] };
        return { feedback };
      },
    }),
  );
});
afterEach(cleanup);

const show = async (patch: Partial<PrFeedback>, run: Partial<Run> = {}) => {
  const status = { kind: 'ready', reason: 'finished' } as Run['status'];
  feedback = { ...none, ...patch };
  await renderDom(
    createElement(PrFeedbackPanel, { run: testRun('r1', { status, ...run }), say: () => undefined }),
  );
};

describe('PrFeedbackPanel', () => {
  it('sends exactly the items it shows, and shows their text as text', async () => {
    await show({ items: [item] });
    await waitFor(() => expect(document.body.textContent).toContain('Comment by dev on src/a.ts:3'));
    await click(getButton('Comment by dev on src/a.ts:3'));
    expect(document.querySelector('.pr-feedback pre')!.textContent).toBe(item.text);
    expect(document.querySelector('.pr-feedback img')).toBeNull();
    await click(getButton('Send to Claude'));
    await waitFor(() => expect(posted).toEqual([{ keys: [item.key] }]));
    await waitFor(() => expect(document.querySelector('.pr-feedback')).toBeNull());
  });

  it('offers the push once there is a fix, and never while the agent works', async () => {
    await show({ unpushed: true });
    await waitFor(() => expect(getButton('Push the changes to the pull request')).toBeTruthy());
    await cleanup();
    await show(
      { unpushed: true, items: [item] },
      {
        status: { kind: 'working', reason: 'running' } as Run['status'],
      },
    );
    await waitFor(() => expect(getButton('Send to Claude').disabled).toBe(true));
    expect(queryButton('Push the changes to the pull request')).toBeNull();
  });

  it('says what it leaves out and why it stopped', async () => {
    await show({ leftOut: 2, checksLeftOut: 1, stopped: { reason: 'rounds', message: null } });
    await waitFor(() => expect(document.body.textContent).toContain('2 comments are left out'));
    expect(document.body.textContent).toContain('1 failed check is left out');
    expect(document.body.textContent).toContain('stopped sending feedback by itself after 3 rounds');
  });
});
