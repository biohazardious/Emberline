// @vitest-environment happy-dom
import type { Run, Ticket, TicketStatus, TicketUsage } from '@emberline/protocol';
import { createElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { api } from './api';
import type * as ApiModule from './api';
import {
  apiRoutes,
  choose,
  cleanup,
  click,
  getButton,
  pickFiles,
  queryButton,
  renderDom,
  typeInto,
  waitFor,
} from './domRender';
import { isKept } from './keptDrafts';
import { TicketDrawer } from './components/board/TicketDrawer';
import { MODES } from './components/PermissionModePicker';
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
    onStep: () => undefined,
    place: { first: true, last: true },
    onDiscard: () => Promise.resolve(),
  });

let runs: Run[];
let started: unknown[];
let saved: unknown[];
let usage: TicketUsage | undefined;
beforeEach(() => {
  usage = undefined;
  runs = [];
  started = [];
  saved = [];
  vi.mocked(api).mockImplementation(
    apiRoutes({
      'GET /api/runs': () => runs,
      'GET /api/tickets/t1/usage': () => usage,
      'GET /api/factory/settings': () => ({ enabledProviders: ['claude', 'codex'] }),
      'GET /api/tickets/t1/two-agents': () => ({
        results: runs
          .filter((r) => r.contender)
          .map((run) => ({
            run,
            changes: { files: 2, additions: 5, deletions: 1 },
            summary: null,
            blockers: [],
          })),
      }),
      'POST /api/tickets/t1/two-agents': (body) => {
        started.push(body);
        return { ticket: ticket('in_progress'), runs: [testRun('r8'), testRun('r9')] };
      },
      'POST /api/tickets/t1/two-agents/keep': (body) => {
        started.push(body);
        return ticket('review');
      },
      'PATCH /api/tickets/t1': (body) => {
        saved.push(body);
        return ticket('ready');
      },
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

  it('starts by itself at a time, which can be changed and taken back', async () => {
    const view = await renderDom(drawer('ready'));
    await click(getButton('Start at a time…'));
    await typeInto(document.querySelector<HTMLInputElement>('#drawer-start-at')!, '2099-01-01T10:00');
    await click(getButton('Start at this time'));
    const startAt = new Date('2099-01-01T10:00').toISOString();
    await waitFor(() => expect(saved).toEqual([{ startAt, permissionMode: 'auto' }]));
    await view.unmount();
    await renderDom(drawer('ready', undefined, { startAt }));
    await click(getButton('Do not start it by itself'));
    await waitFor(() => expect(saved[1]).toEqual({ startAt: null }));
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

  it('saves labels at once: typed, pasted with commas, offered and removed', async () => {
    const sent: string[][] = [];
    const answer = vi.mocked(api).getMockImplementation()!;
    vi.mocked(api).mockImplementation(async (url, method, body) => {
      if (method !== 'PATCH') return answer(url, method, body);
      sent.push((body as { labels: string[] }).labels);
      return ticket('ready');
    });
    const tree = createElement(TicketDrawer, {
      ...drawer('ready', undefined, { labels: ['ui'] }).props,
      allTickets: [{ ...ticket('ready'), labels: ['ui', 'Bug'] }],
    });
    await renderDom(tree);
    const field = document.querySelector<HTMLInputElement>('#drawer-labels')!;
    await typeInto(field, 'bug, UI, new  one');
    await waitFor(() => expect(sent).toEqual([['ui', 'Bug', 'new one']]));
    await waitFor(() => expect(document.querySelectorAll('.label-chip')).toHaveLength(1));
    await click(getButton('Bug'));
    await waitFor(() => expect(sent[1]).toEqual(['ui', 'Bug']));
    await waitFor(() => expect(document.querySelectorAll('.label-chip')).toHaveLength(1));
    await click(document.querySelector<HTMLButtonElement>('.label-remove')!);
    await waitFor(() => expect(sent[2]).toEqual([]));
  });

  it('names the persona, and the agent once it has one', async () => {
    const facts = () =>
      [...document.querySelectorAll('.drawer-facts :is(dt, dd)')].map((el) => el.textContent);
    await renderDom(drawer('ready', undefined, { persona: 'architect' }));
    expect(facts()).toEqual(['Persona', expect.stringMatching(/^Architect.*repo structure$/)]);
    await cleanup();
    await renderDom(drawer('in_progress', testRun('r1', { persona: 'qa', agent: 'claude', model: 'opus' })));
    expect(facts()).toEqual(['Persona', expect.stringMatching(/^QA/), 'Agent', 'Claude, opus']);
  });

  it('offers no start while the agent works', async () => {
    await renderDom(drawer('in_progress', testRun('r1')));
    expect(document.querySelector('#drawer-start')).toBeNull();
  });

  describe('two agents', () => {
    const contender = (id: string, side: 'a' | 'b', agent: string) =>
      testRun(id, {
        ticketId: 't1',
        contender: side,
        agent,
        state: 'done',
        status: { kind: 'ready', reason: 'compare' },
      });

    it('starts two only from its own section, which names the price', async () => {
      await renderDom(drawer('ready'));
      expect(document.body.textContent).not.toContain('twice the tokens');
      await click(getButton('Let two agents try it'));
      expect(document.body.textContent).toContain('This uses about twice the tokens.');
      await waitFor(() => expect(getButton('Start both agents').disabled).toBe(false));
      await click(getButton('Start both agents'));
      await waitFor(() => expect(location.pathname).toBe('/runs/r8'));
      expect(started).toEqual([
        {
          agents: [
            { agent: 'claude', model: 'auto' },
            { agent: 'codex', model: 'auto' },
          ],
          permissionMode: 'auto',
          persona: 'coder',
        },
      ]);
    });

    it('does not offer it for a plan', async () => {
      await renderDom(drawer('ready', undefined, { persona: 'product_owner' }));
      expect(queryButton('Let two agents try it')).toBeNull();
    });

    it('compares both, and keeps one only after a question that names what goes', async () => {
      runs = [contender('r2', 'b', 'codex'), contender('r1', 'a', 'claude')];
      const ask = vi.spyOn(window, 'confirm').mockReturnValueOnce(false).mockReturnValue(true);
      await renderDom(drawer('review', runs[0]));
      await waitFor(() => expect(document.querySelectorAll('.two-results li')).toHaveLength(2));
      expect(document.querySelector('#drawer-start')).toBeNull();
      const keep = () => document.querySelector<HTMLButtonElement>('.two-results li .btn-primary')!;
      await click(keep());
      expect(started).toEqual([]);
      expect(ask.mock.calls[0]![0]).toContain('is removed for good, with its branch.');
      await click(keep());
      // The first agent is listed first, whichever run is newer.
      await waitFor(() => expect(started).toEqual([{ runId: 'r1' }]));
      ask.mockRestore();
    });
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
      tokenLimit: null,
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

    it('says when the task pauses, and whose runs the limit does not stop', async () => {
      const lines = await shown({ tokenLimit: 5_000_000, uncounted: [{ agent: 'copilot', runs: 1 }] });
      expect(lines[1]).toBe('Pauses and asks you after 5.00M tokens.');
      expect(lines.at(-1)).toContain('The token limit does not stop them.');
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

describe('what was typed in a task', () => {
  const title = () => document.querySelector<HTMLInputElement>('#drawer-title')!;

  it('is there again after the panel was closed, until it is discarded', async () => {
    await renderDom(drawer('backlog'));
    expect(queryButton('Discard changes')).toBeNull();
    await typeInto(title(), 'A long new title');
    await cleanup();
    await renderDom(drawer('backlog'));
    expect(title().value).toBe('A long new title');
    await click(getButton('Discard changes'));
    expect(title().value).toBe('Checkout');
    await cleanup();
    await renderDom(drawer('backlog'));
    expect(title().value).toBe('Checkout');
  });

  it('is no draft any more once it is saved', async () => {
    const other = vi.mocked(api).getMockImplementation()!;
    vi.mocked(api).mockImplementation((async (path: string, method?: 'PATCH', sent?: object) =>
      method === 'PATCH' ? { ...ticket('backlog'), ...sent } : other(path, method, sent)) as typeof api);
    await renderDom(drawer('backlog'));
    await typeInto(title(), 'Saved title');
    await click(getButton('Save'));
    await waitFor(() => expect(isKept('task/t1')).toBe(false));
  });

  it('gives a saved task an agent and files, and keeps the agent out of its text', async () => {
    const other = vi.mocked(api).getMockImplementation()!;
    const sent: Record<string, unknown>[] = [];
    vi.mocked(api).mockImplementation((async (path: string, method?: 'PATCH', body?: object) => {
      if (method !== 'PATCH') return other(path, method, body);
      sent.push(body as Record<string, unknown>);
      return { ...ticket('backlog'), ...body };
    }) as typeof api);
    const tagged = { body: 'Do it\n\n[Preferred Agent: codex · Model: auto]' };
    await renderDom(drawer('backlog', undefined, tagged));
    const text = document.querySelector<HTMLTextAreaElement>('.drawer textarea')!;
    expect(text.value).toBe('Do it');
    expect(getButton('Save').disabled).toBe(true);

    await click(getButton(/^Options/));
    const agent = [...document.querySelectorAll('.drawer label')].find((l) =>
      l.textContent?.startsWith('Agent'),
    )!;
    await choose(agent.querySelector<HTMLButtonElement>('.ui-select')!, 'claude');
    await pickFiles(document.querySelector<HTMLInputElement>('.drawer input[type="file"]')!, [
      new File(['a'], 'a.txt', { type: 'text/plain' }),
    ]);
    await click(getButton('Save'));
    await waitFor(() => expect(sent).toHaveLength(1));
    expect(sent[0]!.body).toMatch(/^Do it\n+\[Preferred Agent: claude/);
    expect(sent[0]!.attachments).toEqual([expect.objectContaining({ name: 'a.txt' })]);
  });

  it('saves what is typed and attached before a move to Done or one that starts an agent', async () => {
    onMove.mockClear();
    await renderDom(drawer('review', finished));
    const column = [...document.querySelectorAll('.drawer label')].find((l) =>
      l.textContent?.startsWith('Column'),
    )!;
    const move = (to: string) => choose(column.querySelector<HTMLButtonElement>('.ui-select')!, to);
    await pickFiles(document.querySelector<HTMLInputElement>('.drawer input[type="file"]')!, [
      new File(['a'], 'a.txt', { type: 'text/plain' }),
    ]);
    expect(document.querySelector('#drawer-status-note')!.textContent).toMatch(/In progress starts an agent/);
    await move('ready');
    expect(saved).toEqual([]);
    await move('done');
    await waitFor(() =>
      expect(onMove.mock.calls).toEqual([
        ['ready', 'auto'],
        ['done', 'auto'],
      ]),
    );
    expect(saved).toEqual([expect.objectContaining({ attachments: [expect.anything()] })]);
    await typeInto(document.querySelector<HTMLTextAreaElement>('.drawer textarea')!, 'Do it well');
    await move('in_progress');
    await waitFor(() => expect(onMove).toHaveBeenCalledTimes(3));
    expect(saved[1]).toMatchObject({ body: 'Do it well' });
  });

  it('hands over the permission chosen for a move that starts an agent', async () => {
    onMove.mockClear();
    await renderDom(drawer('ready'));
    await click(getButton('Options'));
    const ask = MODES.find((m) => m.value === 'default')!.label;
    await click(
      [...document.querySelectorAll<HTMLButtonElement>('[role="radio"]')].find((b) => b.textContent === ask)!,
    );
    const column = [...document.querySelectorAll('.drawer label')].find((l) =>
      l.textContent?.startsWith('Column'),
    )!;
    await choose(column.querySelector<HTMLButtonElement>('.ui-select')!, 'in_progress');
    await waitFor(() => expect(onMove.mock.calls).toEqual([['in_progress', 'default']]));
  });

  it('saves the permission as soon as it is chosen, for a start from the board', async () => {
    await renderDom(drawer('ready'));
    await click(getButton('Options'));
    const ask = MODES.find((m) => m.value === 'default')!.label;
    await click(
      [...document.querySelectorAll<HTMLButtonElement>('[role="radio"]')].find((b) => b.textContent === ask)!,
    );
    await waitFor(() => expect(saved).toEqual([{ permissionMode: 'default' }]));
    expect(getButton('Save').disabled).toBe(true);
  });

  it('asks before a link loses attached files', async () => {
    const asked = vi.spyOn(window, 'confirm').mockReturnValue(false);
    await renderDom(drawer('review', finished));
    const before = window.location.pathname;
    await pickFiles(document.querySelector<HTMLInputElement>('.drawer input[type="file"]')!, [
      new File(['a'], 'a.txt', { type: 'text/plain' }),
    ]);
    await click(document.querySelector('#drawer-run')!);
    expect(asked).toHaveBeenCalledTimes(1);
    expect(window.location.pathname).toBe(before);
    asked.mockReturnValue(true);
    await click(document.querySelector('#drawer-run')!);
    expect(window.location.pathname).not.toBe(before);
    window.history.replaceState(null, '', before);
    asked.mockRestore();
  });

  it('takes no files while the agent works', async () => {
    await renderDom(drawer('in_progress', testRun('r1', { ticketId: 't1' })));
    expect(document.querySelector('.drawer input[type="file"]')).toBeNull();
  });
});
