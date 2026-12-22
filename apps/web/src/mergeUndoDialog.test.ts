// @vitest-environment happy-dom
import type { RunMergeUndo } from '@emberline/protocol';
import { createElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { api, ApiRequestError } from './api';
import type * as ApiModule from './api';
import { MergeUndoDialog } from './components/git/MergeUndoDialog';
import { apiRoutes, cleanup, click, getButton, renderDom, waitFor } from './domRender';
import { installDialog } from './testRun';

vi.mock('./api', async (importOriginal) => ({
  ...(await importOriginal<typeof ApiModule>()),
  api: vi.fn(),
}));

const HEAD = 'b'.repeat(40);
const URL = '/api/runs/r1/merge-undo';
let preview: RunMergeUndo;
let sent: { url: string; body: unknown }[];
let refuse: Error | undefined;
let onClose: () => void;

beforeEach(() => {
  installDialog();
  onClose = vi.fn();
  sent = [];
  refuse = undefined;
  preview = {
    action: 'undo',
    branch: 'main',
    head: HEAD,
    commits: [{ shortSha: 'aaaaaaa', subject: 'Merge A-1 (emberline/a-1)' }],
    later: 3,
    files: ['a.ts', 'b.ts'],
    fileCount: 5,
    conflicts: [],
    dirty: false,
    ticket: { key: 'A-1', to: 'backlog' },
    conflictTicketId: null,
  };
  vi.mocked(api).mockImplementation(
    apiRoutes({
      [`GET ${URL}`]: () => preview,
      [`POST ${URL}`]: (body) => {
        sent.push({ url: URL, body });
        if (refuse) throw refuse;
        return { action: preview.action, branch: 'main', sha: 'c'.repeat(40) };
      },
      [`POST ${URL}/ticket`]: (body) => {
        sent.push({ url: `${URL}/ticket`, body });
        return { ticketId: 't9' };
      },
    }),
  );
});
afterEach(async () => {
  await cleanup();
  vi.mocked(api).mockReset();
});

const open = () => renderDom(createElement(MergeUndoDialog, { runId: 'r1', projectId: 'p1', onClose }));

describe('the undo merge dialog', () => {
  it('says what changes, what stays and where the task goes, then sends what the person saw', async () => {
    const { container } = await open();
    await waitFor(() => expect(container.textContent).toContain('out of main. 5 files change:'));
    expect(container.textContent).toContain('Merge A-1 (emberline/a-1)');
    expect(container.textContent).toContain('and 3 more');
    expect(container.textContent).toContain('The 3 commits made after it stay.');
    expect(container.textContent).toContain('Task A-1 goes back to Backlog.');
    expect(sent).toEqual([]);
    await click(getButton('Undo merge'));
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(sent).toEqual([{ url: URL, body: { action: 'undo', head: HEAD } }]);
  });

  it('brings an undone merge back', async () => {
    preview = { ...preview, action: 'restore', later: 0, ticket: { key: 'A-1', to: 'done' } };
    const { container } = await open();
    await waitFor(() => expect(container.textContent).toContain('back into main'));
    expect(container.textContent).toContain('Task A-1 goes back to Done.');
    expect(container.textContent).not.toContain('made after it');
    await click(getButton('Bring merge back'));
    await waitFor(() => expect(sent[0]?.body).toEqual({ action: 'restore', head: HEAD }));
  });

  it('offers a task instead when later work is in the way', async () => {
    preview = { ...preview, conflicts: ['a.ts'], files: [], fileCount: 0 };
    const { container } = await open();
    await waitFor(() => expect(container.textContent).toContain('Later work changed the same places'));
    expect(container.textContent).toContain('a.ts');
    await click(getButton('Create a task for it'));
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(sent).toEqual([{ url: `${URL}/ticket`, body: {} }]);
    expect(window.location.pathname + window.location.search).toContain('t9');
  });

  it('is blocked by uncommitted changes, and stays open with the reason when core refuses', async () => {
    preview = { ...preview, dirty: true };
    const first = await open();
    await waitFor(() => expect(first.container.textContent).toContain('uncommitted changes'));
    expect(getButton('Undo merge').disabled).toBe(true);
    await cleanup();

    preview = { ...preview, dirty: false };
    refuse = new ApiRequestError(409, 'moved', 'main has new commits.');
    const { container } = await open();
    await waitFor(() => expect(container.textContent).toContain('out of main'));
    await click(getButton('Undo merge'));
    await waitFor(() => expect(container.textContent).toContain('main has new commits.'));
    expect(onClose).not.toHaveBeenCalled();
  });
});
