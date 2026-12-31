// @vitest-environment happy-dom
import type { Run, ServerEvent } from '@emberline/protocol';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type * as Api from './api';

let live: { onEvent: (event: ServerEvent) => void; onOpen: () => void };
vi.mock('./hooks/eventHub', () => ({
  subscribeEvents: (listener: typeof live) => {
    live = listener;
    return () => undefined;
  },
}));
/** The answers to `/api/runs` that are still on their way, oldest first. */
const reads: ((runs: Run[]) => void)[] = [];
const askedOnly: string[] = [];
vi.mock('./api', async (original) => ({
  ...(await original<typeof Api>()),
  api: (url: string) =>
    url === '/api/runs'
      ? new Promise<Run[]>((resolve) => reads.push(resolve))
      : url.startsWith('/api/runs?ids=')
        ? (askedOnly.push(url), Promise.resolve([{ id: 'r1', state: 'held' } as unknown as Run]))
        : new Promise<never>(() => undefined),
}));

const { LiveEvents, useRuns } = await import('./hooks/liveData');

const run = (state: string) => ({ id: 'r1', state }) as Run;
const States = () => createElement('p', null, (useRuns().runs ?? []).map((r) => r.state).join());

let root: Root;
const shown = () => document.body.textContent;
const settle = (step: () => void) =>
  act(async () => {
    step();
    await new Promise((resolve) => setTimeout(resolve, 5));
  });

beforeEach(async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  reads.length = 0;
  askedOnly.length = 0;
  root = createRoot(document.body.appendChild(document.createElement('div')));
  const client = new QueryClient();
  await settle(() =>
    root.render(
      createElement(QueryClientProvider, { client }, createElement(LiveEvents), createElement(States)),
    ),
  );
});
afterEach(async () => {
  await settle(() => root.unmount());
  document.body.replaceChildren();
  vi.unstubAllGlobals();
});

it('reads again when the first read was on its way as the live connection opened', async () => {
  await settle(() => live.onOpen());
  expect(reads).toHaveLength(1);
  await settle(() => reads[0]!([run('working')]));
  expect(reads).toHaveLength(2);
  await settle(() => reads[1]!([run('waiting_input')]));
  expect(shown()).toBe('waiting_input');
  expect(reads).toHaveLength(2);
});

it('loses no change that arrives while the list is read, the first time or again', async () => {
  await settle(() => live.onEvent({ type: 'run', run: run('waiting_input') }));
  await settle(() => reads[0]!([run('working')]));
  await settle(() => reads[1]!([run('waiting_input')]));
  expect(shown()).toBe('waiting_input');

  await settle(() => live.onOpen());
  await settle(() => live.onEvent({ type: 'run', run: run('done') }));
  await settle(() => live.onEvent({ type: 'run', run: run('done') }));
  await settle(() => reads[2]!([run('waiting_input')]));
  await settle(() => reads[3]!([run('done')]));
  expect(shown()).toBe('done');
  expect(reads).toHaveLength(4);
});

it('does not wait for a read that hangs since the connection was lost', async () => {
  await settle(() => reads[0]!([run('working')]));
  await settle(() => live.onOpen());
  await settle(() => live.onOpen());
  expect(reads).toHaveLength(3);
  await settle(() => reads[2]!([run('done')]));
  expect(shown()).toBe('done');
});

it('takes a change as it comes while nothing is read', async () => {
  await settle(() => reads[0]!([run('working')]));
  await settle(() => live.onEvent({ type: 'run', run: run('done') }));
  expect(shown()).toBe('done');
  expect(reads).toHaveLength(1);
});

it('reads only the runs of a task that moved, not the whole list', async () => {
  const other = { id: 'r2', state: 'done', ticketId: 't2' } as Run;
  await settle(() => reads[0]!([{ ...run('done'), ticketId: 't1' }, other]));
  const ticket = { id: 't1', projectId: 'p1', status: 'review' };
  await settle(() => live.onEvent({ type: 'ticket', ticket } as ServerEvent));
  expect(askedOnly).toEqual(['/api/runs?ids=r1']);
  expect(reads).toHaveLength(1);
  expect(shown()).toBe('held,done');
});
