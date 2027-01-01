// @vitest-environment happy-dom
import type { Ticket } from '@emberline/protocol';
import { act, createElement } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { api } from './api';
import type * as ApiModule from './api';
import { apiRoutes, choose, cleanup, click, deferred, getButton, renderDom, waitFor } from './domRender';
import { BoardPage } from './pages/BoardPage';
import { testProject, testRun } from './testRun';

vi.mock('./api', async (importOriginal) => ({
  ...(await importOriginal<typeof ApiModule>()),
  api: vi.fn(),
}));
vi.mock('./components/MonacoEditor', () => ({ MonacoEditor: () => null }));
vi.mock('./monaco', () => ({ monacoTheme: () => 'vs' }));

const task = {
  id: 't1',
  projectId: 'p1',
  key: 'AP-1',
  title: 'A plan',
  body: '',
  persona: 'coder',
  status: 'ready',
  priority: 1,
  permissionMode: 'plan',
  testAccount: null,
  startAt: null,
  labels: [],
  position: 1024,
  depth: 0,
  dependsOn: [],
  blockedBy: [],
  completion: null,
  external: null,
  waitingOn: null,
  createdAt: '2026-12-28T00:00:00.000Z',
  updatedAt: '2026-12-28T00:00:00.000Z',
} satisfies Ticket;

let sent: { to: string; body: unknown }[];
let start: () => unknown;

beforeEach(() => {
  sent = [];
  start = () => ({ ticket: { ...task, status: 'in_progress' }, run: {} });
  const record = (to: string, answer: () => unknown) => (body: unknown) => {
    sent.push({ to, body });
    return answer();
  };
  vi.mocked(api).mockImplementation(
    apiRoutes({
      'GET /api/projects': () => [testProject('p1', 'Alpha')],
      'GET /api/runs': () => [],
      'GET /api/factory/claude-usage': () => ({ authenticated: false }),
      'GET /api/factory/settings': () => ({}),
      'GET /api/projects/p1/worktree-config': () => ({ configured: false, entries: [] }),
      'GET /api/projects/p1/tickets': () => [task],
      'POST /api/tickets/t1/start': record('start', () => start()),
      'PATCH /api/tickets/t1': record('change', () => ({ ...task, status: 'backlog' })),
    }),
  );
});
afterEach(async () => {
  await cleanup();
  vi.mocked(api).mockReset();
});

const fire = (at: Element, type: string) =>
  act(async () => {
    const event = new Event(type, { bubbles: true, cancelable: true });
    Object.assign(event, { dataTransfer: { setData: () => undefined }, clientY: 0 });
    at.dispatchEvent(event);
  });

/** Lets the task go over `onto`, and gives the page. */
async function drag(onto: string): Promise<HTMLElement> {
  const { container } = await renderDom(createElement(BoardPage, { projectId: 'p1' }), {
    path: '/projects/p1/tasks',
  });
  await waitFor(() => expect(container.querySelector('#col-ready .card-key')).not.toBeNull());
  await fire(container.querySelector('#col-ready .card-key')!, 'dragstart');
  await fire(container.querySelector(onto)!, 'dragover');
  // The hint makes room for the mark of where the task lands.
  await fire(container.querySelector('.drop-target')!, 'drop');
  return container;
}

it('takes a task on the hint of an empty column and on its title', async () => {
  await drag('#col-backlog .board-empty');
  await cleanup();
  await drag('#col-backlog h2');
  expect(sent).toMatchObject([
    { to: 'change', body: { status: 'backlog' } },
    { to: 'change', body: { status: 'backlog' } },
  ]);
});

it('starts a task in the mode it was saved with, in one request', async () => {
  const container = await drag('#col-in_progress .board-empty');
  await waitFor(() => expect(container.querySelector('#col-in_progress .card-key')).not.toBeNull());
  expect(sent).toEqual([{ to: 'start', body: { position: expect.any(Number) } }]);
});

it('starts a task moved in its details with the permission chosen there', async () => {
  const { container } = await renderDom(createElement(BoardPage, { projectId: 'p1' }), {
    path: '/projects/p1/tasks',
  });
  await waitFor(() => expect(container.querySelector('#ticket-AP-1 button.card-title')).not.toBeNull());
  await click(container.querySelector('#ticket-AP-1 button.card-title')!);
  const column = [...document.querySelectorAll('.drawer label')].find((l) =>
    l.textContent?.startsWith('Column'),
  )!;
  await choose(column.querySelector<HTMLButtonElement>('.ui-select')!, 'in_progress');
  // The task was saved with "plan".
  await waitFor(() =>
    expect(sent).toEqual([{ to: 'start', body: { position: expect.any(Number), permissionMode: 'plan' } }]),
  );
});

it('leaves a task where it was when no agent could start', async () => {
  start = () => {
    throw new Error('no space left');
  };
  const container = await drag('#col-in_progress .board-empty');
  await waitFor(() => expect(container.textContent).toContain('no space left'));
  expect(container.querySelector('#col-ready .card-key')).not.toBeNull();
  expect(container.querySelector('#col-in_progress .card-key')).toBeNull();
});

it('says that a merge is under way, and moves nothing else until it is done', async () => {
  const merging = deferred<unknown>();
  const other = { ...task, id: 't2', key: 'AP-2', position: 2048 };
  const run = testRun('r1', { ticketId: 't1', branch: 'emberline/r1', endedAt: '2026-12-28T01:00:00.000Z' });
  const routes = apiRoutes({
    'GET /api/projects': () => [testProject('p1', 'Alpha')],
    'GET /api/runs': () => [run],
    'GET /api/factory/claude-usage': () => ({ authenticated: false }),
    'GET /api/factory/settings': () => ({}),
    'GET /api/projects/p1/worktree-config': () => ({ configured: false, entries: [] }),
    'GET /api/projects/p1/tickets': () => [task, other],
    'PATCH /api/tickets/t1': (body) => ({ ...task, ...(body as object) }),
  });
  const patched: string[] = [];
  vi.mocked(api).mockImplementation((path, method, body) => {
    if (method === 'PATCH') patched.push(path);
    return path === '/api/projects/p1/sync-worktree' ? merging.promise : routes(path, method, body);
  });
  const container = await drag('#col-done .board-empty');
  await waitFor(() => expect(container.textContent).toContain('Merging AP-1…'));
  await fire(container.querySelector('#ticket-AP-2')!, 'dragstart');
  await fire(container.querySelector('#col-review .board-empty')!, 'dragover');
  await fire(container.querySelector('#col-review')!, 'drop');
  expect(patched).toEqual([]);
  await act(async () => merging.resolve({ success: true, status: 'merged', conflicts: [], summary: '' }));
  await waitFor(() => expect(container.textContent).not.toContain('Merging AP-1…'));
});

it('moves a task one place with its menu', async () => {
  const [a, b, c] = [1, 2, 3].map((n) => ({ ...task, id: `t${n}`, key: `AP-${n}`, position: n * 1024 }));
  const sentTo: unknown[] = [];
  const routes = apiRoutes({
    'GET /api/projects': () => [testProject('p1', 'Alpha')],
    'GET /api/runs': () => [],
    'GET /api/factory/claude-usage': () => ({ authenticated: false }),
    'GET /api/factory/settings': () => ({}),
    'GET /api/projects/p1/worktree-config': () => ({ configured: false, entries: [] }),
    'GET /api/projects/p1/tickets': () => [a, b, c],
    'PATCH /api/tickets/t2': (body) => {
      sentTo.push(body);
      return { ...b, ...(body as object) };
    },
  });
  vi.mocked(api).mockImplementation(routes);
  const { container } = await renderDom(createElement(BoardPage, { projectId: 'p1' }), {
    path: '/projects/p1/tasks',
  });
  await waitFor(() => expect(container.querySelector('#ticket-AP-2 button.card-title')).not.toBeNull());
  await click(container.querySelector('#ticket-AP-2 button.card-title')!);
  for (const name of ['Move down', 'Move up']) {
    await click(container.querySelector('[aria-label="Task actions"]')!);
    await click(getButton(name));
    await waitFor(() => expect(sentTo).toHaveLength(name === 'Move down' ? 1 : 2));
  }
  expect(sentTo).toEqual([
    { status: 'ready', position: 4096 },
    { status: 'ready', position: 2048 },
  ]);
});

it('tells a screen reader what a card shows', async () => {
  vi.mocked(api).mockImplementation(
    apiRoutes({
      'GET /api/projects': () => [testProject('p1', 'Alpha')],
      'GET /api/runs': () => [testRun('r1', { ticketId: 't1', status: { kind: 'needs_you' } })],
      'GET /api/factory/claude-usage': () => ({ authenticated: false }),
      'GET /api/factory/settings': () => ({}),
      'GET /api/projects/p1/worktree-config': () => ({ configured: false, entries: [] }),
      'GET /api/projects/p1/tickets': () => [{ ...task, priority: 3 }],
    }),
  );
  const { container } = await renderDom(createElement(BoardPage, { projectId: 'p1' }), {
    path: '/projects/p1/tasks',
  });
  const name = () => container.querySelector('#ticket-AP-1 button.card-title')?.getAttribute('aria-label');
  await waitFor(() => expect(name()).toMatch(/^AP-1 A plan, Priority: Urgent, ./));
});
