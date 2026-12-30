// @vitest-environment happy-dom
import type { TerminalInfo, WorkspaceDemoTarget } from '@emberline/protocol';
import { createElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { api, ApiRequestError } from './api';
import type * as ApiModule from './api';
import { apiRoutes, cleanup, click, getButton, renderDom, waitFor } from './domRender';
import { CodePage } from './pages/CodePage';
import { testProject } from './testRun';

vi.mock('./api', async (importOriginal) => ({
  ...(await importOriginal<typeof ApiModule>()),
  api: vi.fn(),
}));
vi.mock('./pages/CodeExplorerPage', () => ({
  CodeExplorerPage: () => createElement('p', null, 'the files'),
}));

const target = (patch: Partial<WorkspaceDemoTarget>): WorkspaceDemoTarget =>
  ({
    id: 'main',
    kind: 'main',
    label: 'Main workspace',
    workspacePath: '/workspaces/alpha',
    exists: true,
    branch: 'main',
    ticketKey: null,
    persona: null,
    fileCount: 3,
    topFiles: [],
    demoUrl: null,
    demoEntryRelPath: null,
    hasBuildScript: false,
    ...patch,
  }) as WorkspaceDemoTarget;
const worktree = target({ id: 'r1', kind: 'worktree', label: 'Dark theme', branch: 'emberline/r1' });

let syncs: unknown[];
let blocked: boolean;
let closed: string[];
beforeEach(() => {
  syncs = [];
  closed = [];
  blocked = true;
  vi.mocked(api).mockImplementation(
    apiRoutes({
      'GET /api/projects': () => [testProject('p1', 'Alpha')],
      'GET /api/projects/p1/status': () => ({ projectId: 'p1', targets: [target({}), worktree] }),
      'POST /api/projects/p1/sync-worktree': (body) => {
        syncs.push(body);
        if (blocked) throw new ApiRequestError(409, 'review_blocked', 'blocked', { blocking: 2 });
        return { ok: true, runId: 'r1', filesSynced: 3, conflicts: [], autoResolved: [], summary: 'Merged.' };
      },
      'GET /api/terminals': () =>
        [
          { id: 's1', kind: 'shell', title: 'Shell', projectId: 'p1' },
          { id: 's2', kind: 'shell', title: 'Elsewhere', projectId: 'p2' },
          { id: 'a1', kind: 'agent', title: 'An agent', projectId: 'p1' },
        ].map((x) => ({ ...x, status: 'running', createdAt: '2026-12-01T10:00:00.000Z' }) as TerminalInfo),
      'GET /api/terminals/s1/activity': () => ({ busy: false }),
      'DELETE /api/terminals/s1': () => {
        closed.push('s1');
        return { ok: true };
      },
    }),
  );
});
afterEach(async () => {
  await cleanup();
  vi.mocked(api).mockReset();
});

const open = (view?: string) =>
  renderDom(createElement(CodePage, { projectId: 'p1' }), {
    path: `/projects/p1/code${view ? `?view=${view}` : ''}`,
  });

describe('Code', () => {
  it('names the project, has one heading, and opens on the files', async () => {
    const { container } = await open();
    await waitFor(() => expect(container.textContent).toContain('the files'));
    expect(container.querySelectorAll('h1')).toHaveLength(1);
    expect(container.textContent).toContain('Alpha');
    const views = [...container.querySelectorAll('nav a')].map((a) => a.textContent?.trim());
    expect(views).toEqual(['Files', 'Preview', 'Builds', 'Browser', 'Worktrees', 'Shells']);
    expect(container.querySelector('nav [aria-current="page"]')?.textContent).toBe('Files');
  });

  it('merges a worktree, and asks before it merges past open comments', async () => {
    const { container } = await open('worktrees');
    await waitFor(() => expect(container.textContent).toContain('Dark theme'));
    await click(getButton('Sync to main'));
    await waitFor(() => expect(container.textContent).toContain('Nothing was merged.'));
    blocked = false;
    await click(getButton('Merge anyway'));
    await waitFor(() => expect(syncs).toEqual([{ runId: 'r1' }, { runId: 'r1', force: true }]));
  });

  it('lists the shells of this project, not agents or other projects, and closes one', async () => {
    const { container } = await open('shells');
    await waitFor(() => expect(container.querySelector('a[href="/terminals/s1"]')).not.toBeNull());
    expect(container.querySelectorAll('.list .row')).toHaveLength(1);
    await click(container.querySelector<HTMLButtonElement>('button[aria-label="Close Shell"]')!);
    await waitFor(() => expect(closed).toEqual(['s1']));
  });
});
