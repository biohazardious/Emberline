// @vitest-environment happy-dom
import type { Run, Ticket, TicketStatus, TicketUsage } from '@emberline/protocol';
import { createElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { api } from './api';
import type * as ApiModule from './api';
import { apiRoutes, cleanup, click, getButton, queryButton, renderDom, waitFor } from './domRender';
import { TicketDrawer } from './components/board/TicketDrawer';
import { testRun } from './testRun';

// Nothing the drawer reads on its own matters here; every read fails as a 404.
vi.mock('./api', async (importOriginal) => ({
  ...(await importOriginal<typeof ApiModule>()),
  api: vi.fn(),
}));
// Monaco needs a browser build; the drawer's details tab never opens an editor.
vi.mock('./components/MonacoEditor', () => ({ MonacoEditor: () => null }));
vi.mock('./monaco', () => ({ monacoTheme: () => 'vs' }));

const ticket = (status: TicketStatus): Ticket => ({
  id: 't1',
  projectId: 'p1',
  key: 'EL-1',
  title: 'Checkout',
  body: '',
  persona: 'coder',
  status,
  priority: 1,
  permissionMode: null,
  position: 1024,
  depth: 0,
  dependsOn: [],
  blockedBy: [],
  completion: null,
  external: null,
  waitingOn: null,
  createdAt: '2026-10-23T10:00:00.000Z',
  updatedAt: '2026-10-23T10:00:00.000Z',
});

const finished = testRun('r1', {
  ticketId: 't1',
  endedAt: '2026-12-01T10:00:00.000Z',
  status: { kind: 'ready', reason: 'finished' },
});
const onMove = vi.fn();
const drawer = (status: TicketStatus, run?: Run, patch: Partial<Ticket> = {}) =>
  createElement(TicketDrawer, {
    ticket: { ...ticket(status), ...patch },
    allTickets: [ticket(status)],
    run,
    onClose: () => undefined,
    onChanged: () => undefined,
    armStart: 0,
    onMove,
    onDiscard: () => Promise.resolve(),
  });

let runs: Run[];
let started: unknown[];
let usage: TicketUsage | undefined;
beforeEach(() => {
  usage = undefined;
  runs = [];
  started = [];
  vi.mocked(api).mockImplementation(
    apiRoutes({
      'GET /api/runs': () => runs,
      'GET /api/tickets/t1/usage': () => usage,
      'POST /api/tickets/t1/start': (body) => {
        started.push(body);
        return { ticket: ticket('in_progress'), run: testRun('r9') };
      },
    }),
  );
});
afterEach(cleanup);

describe('TicketDrawer', () => {
  it('starts a new task and opens its run', async () => {
    await renderDom(drawer('ready'));
    await click(getButton('Start'));
    await waitFor(() => expect(location.pathname).toBe('/runs/r9'));
    expect(started).toEqual([{ permissionMode: 'auto', persona: 'coder' }]);
  });

  it('says what a task waits for, and starts it anyway only on a second click', async () => {
    const blockedBy = [{ id: 't0', key: 'EL-0', title: 'First', status: 'in_progress' as const }];
    await renderDom(drawer('ready', undefined, { blockedBy }));
    await click(getButton('Start'));
    expect(started).toEqual([]);
    expect(document.querySelector('[role="alert"]')?.textContent).toBe('Still waiting for EL-0.');
    await click(getButton('Start anyway'));
    await waitFor(() => expect(started).toHaveLength(1));
  });

  it('leads to the run of a task that has one, and lists the earlier ones', async () => {
    runs = [finished, testRun('r0', { ticketId: 't1', createdAt: '2026-11-01T09:00:00.000Z' })];
    await renderDom(drawer('review', finished));
    expect(document.querySelector('#drawer-run')?.getAttribute('href')).toBe('/runs/r1');
    await waitFor(() => expect(queryButton('Earlier runs (1)')).not.toBeNull());
    await click(getButton('Earlier runs (1)'));
    expect(document.querySelector('.drawer-runs a')?.getAttribute('href')).toBe('/runs/r0');
    expect(queryButton('Start a new run')).not.toBeNull();
  });

  it('offers no start while the agent works', async () => {
    await renderDom(drawer('in_progress', testRun('r1')));
    expect(document.querySelector('#drawer-start')).toBeNull();
  });

  describe('usage', () => {
    const used = (patch: Partial<TicketUsage>): TicketUsage => ({
      runs: 2,
      totalTokens: 1_250_000,
      cacheReadTokens: 1_000_000,
      outputTokens: 9_000,
      uncounted: [],
      billing: ['sign_in'],
      costUsd: null,
      unpriced: false,
      ...patch,
    });
    const shown = async (patch: Partial<TicketUsage>) => {
      usage = used(patch);
      await renderDom(drawer('review', finished));
      await waitFor(() => expect(document.querySelector('.drawer-usage')).not.toBeNull());
      return [...document.querySelectorAll('.drawer-usage p')].map((p) => p.textContent);
    };

    it('shows no price for runs on a sign-in, and names what was not counted', async () => {
      expect(await shown({ uncounted: [{ agent: 'copilot', runs: 2 }] })).toEqual([
        '1.25M tokens in 2 runs, 1.00M of them read from the cache.',
        "No cost of its own: it is part of the agent's plan.",
        'Not counted: GitHub Copilot (2). Their logs are gone or have no token counts.',
      ]);
    });

    it('says that a cost is an estimate, and what it leaves out', async () => {
      const [, cost] = await shown({ billing: ['api_key', 'sign_in'], costUsd: 0.421, unpriced: true });
      expect(cost).toBe(
        'Estimated cost of the runs on an API key: $0.42, from list prices. Other runs were paid per use too, at a cost that is not known.',
      );
    });

    it('never shows an unknown cost as nothing', async () => {
      expect((await shown({ billing: ['api_key'], unpriced: true }))[1]).toBe(
        'Paid per use, but the cost is not known.',
      );
    });

    it('never shows a tiny cost as nothing', async () => {
      expect((await shown({ billing: ['api_key'], costUsd: 0.0004 }))[1]).toBe(
        'Estimated cost: less than $0.01, from list prices.',
      );
    });
  });
});
