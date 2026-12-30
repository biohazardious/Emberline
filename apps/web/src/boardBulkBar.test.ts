// @vitest-environment happy-dom
import type { BulkTicketBody, BulkTicketResult, Ticket } from '@emberline/protocol';
import { act, createElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { api } from './api';
import type * as ApiModule from './api';
import { BOARD_COLUMNS } from './boardColumns';
import { BoardBulkBar } from './components/BoardBulkBar';
import { apiRoutes, choose, cleanup, click, getButton, renderDom, typeInto, waitFor } from './domRender';

vi.mock('./api', async (importOriginal) => ({
  ...(await importOriginal<typeof ApiModule>()),
  api: vi.fn(),
}));

const URL = 'POST /api/projects/p1/tickets/bulk';
const sent: BulkTicketBody[] = [];

const empty = (action: BulkTicketResult['action']): BulkTicketResult => ({
  action,
  updated: [],
  removed: [],
  unchanged: [],
  failed: [],
});

function answer(result: (body: BulkTicketBody) => BulkTicketResult): void {
  vi.mocked(api).mockImplementation(
    apiRoutes({
      [URL]: (body) => {
        const parsed = body as BulkTicketBody;
        sent.push(parsed);
        return result(parsed);
      },
    }),
  );
}

async function pick(label: string, value: string): Promise<void> {
  const field = [...document.querySelectorAll('label')].find((l) => l.textContent?.startsWith(label));
  const select = field?.querySelector<HTMLButtonElement>('.ui-select');
  if (!select) throw new Error(`no ${label} select`);
  await choose(select, value);
}

const board = [
  { id: 't1', labels: ['ui'], external: null },
  { id: 't2', labels: ['ui', 'later'], external: null },
] as unknown as Ticket[];

async function mount(selection: string[], onApplied = vi.fn(), onExit = vi.fn()) {
  await renderDom(
    createElement(BoardBulkBar, {
      projectId: 'p1',
      columns: BOARD_COLUMNS,
      selection,
      tickets: board,
      onApplied,
      onExit,
    }),
  );
  return { onApplied, onExit };
}

beforeEach(() => {
  sent.length = 0;
});

afterEach(async () => {
  await cleanup();
  vi.clearAllMocks();
});

describe('BoardBulkBar', () => {
  it('moves, reprioritises and reassigns the picked tickets in one request each', async () => {
    answer((body) => empty(body.action));
    const { onApplied } = await mount(['a', 'b']);
    expect(document.body.textContent).toContain('2 selected');
    await pick('Move to', 'review');
    await pick('Priority', 'Urgent');
    await pick('Persona', 'qa');
    await waitFor(() => expect(onApplied).toHaveBeenCalledTimes(3));
    expect(sent).toEqual([
      { action: 'move', ids: ['a', 'b'], status: 'review' },
      { action: 'priority', ids: ['a', 'b'], priority: 3 },
      { action: 'persona', ids: ['a', 'b'], persona: 'qa' },
    ]);
  });

  it('gives and takes a label, also one that is new', async () => {
    answer((body) => empty(body.action));
    const { onApplied } = await mount(['t1', 't2']);
    // Both have it already, so it can only be taken away.
    await pick('Label', 'remove_label:ui');
    await waitFor(() => expect(onApplied).toHaveBeenCalledTimes(1));
    await pick('Label', 'new');
    await typeInto(document.querySelector<HTMLInputElement>('.bulk-bar input')!, 'v1, now');
    await click(getButton('Add'));
    await waitFor(() => expect(onApplied).toHaveBeenCalledTimes(2));
    expect(sent).toEqual([
      { action: 'remove_label', ids: ['t1', 't2'], label: 'ui' },
      { action: 'add_label', ids: ['t1', 't2'], label: 'v1 now' },
    ]);
  });

  it('asks before deleting and lists the tickets the server left alone', async () => {
    answer(() => ({
      ...empty('delete'),
      removed: ['a'],
      failed: [{ id: 'b', key: 'EL-2', code: 'run_active', message: 'an agent is still working on EL-2' }],
    }));
    const { onApplied } = await mount(['a', 'b']);
    await click(getButton('Delete'));
    expect(sent).toEqual([]);
    expect(document.body.textContent).toContain('Delete 2 tickets?');
    await click(getButton('Delete'));
    await waitFor(() => expect(onApplied).toHaveBeenCalledOnce());
    expect(sent).toEqual([{ action: 'delete', ids: ['a', 'b'] }]);
    const alert = document.querySelector('.bulk-bar-skipped');
    expect(alert?.textContent).toContain('EL-2 an agent is still working on EL-2');
  });

  it('shows a failed request without calling back', async () => {
    vi.mocked(api).mockImplementation(apiRoutes({}));
    const { onApplied } = await mount(['a']);
    await pick('Move to', 'done');
    await waitFor(() => expect(document.querySelector('.bulk-bar-error')).not.toBeNull());
    expect(document.querySelector('.bulk-bar-error')?.textContent).toMatch(/^Nothing changed:/);
    expect(onApplied).not.toHaveBeenCalled();
  });

  it('disables the actions with nothing picked, and Escape leaves selection mode', async () => {
    const { onExit } = await mount([]);
    expect(getButton('Delete').disabled).toBe(true);
    expect([...document.querySelectorAll<HTMLButtonElement>('.ui-select')].every((s) => s.disabled)).toBe(
      true,
    );
    await act(async () => {
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    });
    expect(onExit).toHaveBeenCalledOnce();
  });
});
