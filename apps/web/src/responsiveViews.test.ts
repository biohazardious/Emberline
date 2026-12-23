// @vitest-environment happy-dom
import type { Project, Ticket } from '@emberline/protocol';
import { act, createElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { api } from './api';
import type * as ApiModule from './api';
import { apiRoutes, cleanup, click, deferred, getButton, renderDom, typeInto, waitFor } from './domRender';
import { BoardPage } from './pages/BoardPage';
import { BrowserView } from './components/code/BrowserView';

vi.mock('./api', async (importOriginal) => ({
  ...(await importOriginal<typeof ApiModule>()),
  api: vi.fn(),
}));
vi.mock('./components/MonacoEditor', () => ({ MonacoEditor: () => null }));
vi.mock('./monaco', () => ({ monacoTheme: () => 'vs' }));

const project: Project = {
  id: 'p1',
  name: 'Emberline',
  slug: 'emberline',
  path: '/workspaces/emberline',
  repoUrl: null,
  defaultBranch: 'main',
  appType: 'fullstack',
  description: 'Multi-agent coding factory',
  techStack: null,
  createdAt: '2026-11-12T00:00:00.000Z',
};

function makeTicket(overrides: Partial<Ticket>): Ticket {
  return {
    id: 't1',
    projectId: 'p1',
    key: 'EMB-1',
    title: 'Ticket',
    body: '',
    persona: 'coder',
    status: 'ready',
    priority: 1,
    permissionMode: null,
    testAccount: null,
    position: 1024,
    depth: 0,
    dependsOn: [],
    blockedBy: [],
    completion: null,
    external: null,
    waitingOn: null,
    createdAt: '2026-11-12T00:00:00.000Z',
    updatedAt: '2026-11-12T00:00:00.000Z',
    ...overrides,
  };
}

beforeEach(() => {
  localStorage.clear();
});

afterEach(async () => {
  await cleanup();
  vi.mocked(api).mockReset();
});

describe('BoardPage filtering, loading, and error recovery', () => {
  it('shows loading state, recovers from a failed ticket read via Retry without offering starter tasks on error, and filters cards', async () => {
    const ticketsGate = deferred<Ticket[]>();
    let shouldFailTickets = true;
    const tickets = [
      makeTicket({
        id: 't1',
        key: 'EMB-19',
        title: 'Responsive Kanban Filter',
        persona: 'ui_ux',
        priority: 3,
      }),
      makeTicket({ id: 't2', key: 'EMB-20', title: 'SQLite WAL Checkpoint', persona: 'dba', priority: 1 }),
    ];

    vi.mocked(api).mockImplementation(
      apiRoutes({
        'GET /api/projects': () => [project],
        'GET /api/runs': () => [],
        'GET /api/factory/claude-usage': () => ({ authenticated: false }),
        'GET /api/factory/settings': () => ({ enabledProviders: ['claude'] }),
        'GET /api/projects/p1/worktree-config': () => ({ configured: false, entries: [] }),
        'GET /api/projects/p1/tickets': () => {
          if (shouldFailTickets) return ticketsGate.promise;
          return tickets;
        },
      }),
    );

    await renderDom(createElement(BoardPage, { projectId: 'p1' }), { path: '/projects/p1/board' });
    expect(document.body.textContent).toContain('Loading tasks…');

    ticketsGate.reject(new Error('Database connection busy'));
    await waitFor(() =>
      expect(document.querySelector('[role="alert"]')?.textContent).toContain(
        'Could not load the tasks: Database connection busy',
      ),
    );
    expect(document.body.textContent).not.toContain('Add starter tasks');

    shouldFailTickets = false;
    await click(getButton(/Retry/));
    await waitFor(() => expect(document.body.textContent).toContain('Responsive Kanban Filter'));
    expect(document.body.textContent).toContain('SQLite WAL Checkpoint');

    const search = document.querySelector<HTMLInputElement>('#board-search');
    expect(search).not.toBeNull();
    await typeInto(search!, 'sqlite');
    await waitFor(() => expect(document.body.textContent).not.toContain('Responsive Kanban Filter'));
    expect(document.body.textContent).toContain('SQLite WAL Checkpoint');
    expect(document.body.textContent).toContain('1 of 2');

    await click(document.querySelector('button[aria-label="Clear task search"]')!);
    await waitFor(() => expect(document.body.textContent).toContain('Responsive Kanban Filter'));

    const persona = document.querySelector<HTMLSelectElement>('select[aria-label="Filter by persona"]')!;
    await act(async () => {
      persona.value = 'dba';
      persona.dispatchEvent(new Event('change', { bubbles: true }));
    });
    expect(document.body.textContent).not.toContain('Responsive Kanban Filter');
    expect(JSON.parse(localStorage.getItem('emberline.board.filter.p1')!)).toMatchObject({ persona: 'dba' });
    await click(getButton('Clear filter'));
    expect(document.body.textContent).toContain('Responsive Kanban Filter');
    expect(localStorage.getItem('emberline.board.filter.p1')).toBeNull();
  });

  it('is one list on a phone: what is going on first, and only columns that hold something', async () => {
    vi.spyOn(window, 'matchMedia').mockImplementation(
      () => ({ matches: true, addEventListener: () => {}, removeEventListener: () => {} }) as never,
    );
    vi.mocked(api).mockImplementation(
      apiRoutes({
        'GET /api/projects': () => [project],
        'GET /api/runs': () => [],
        'GET /api/factory/claude-usage': () => ({ authenticated: false }),
        'GET /api/projects/p1/worktree-config': () => ({ configured: false, entries: [] }),
        'GET /api/projects/p1/tickets': () => [
          makeTicket({ id: 't1', key: 'EMB-1', status: 'backlog' }),
          makeTicket({ id: 't2', key: 'EMB-2', status: 'in_progress' }),
          makeTicket({ id: 't3', key: 'EMB-3', status: 'review' }),
        ],
      }),
    );
    await renderDom(createElement(BoardPage, { projectId: 'p1' }));
    await waitFor(() => expect(document.querySelector('#ticket-EMB-1')).not.toBeNull());
    expect([...document.querySelectorAll('.board-col h2')].map((h) => h.textContent)).toEqual([
      'In progress',
      'Review',
      'Backlog',
    ]);
    vi.restoreAllMocks();
  });
});

describe('BrowserView missing-project and error states', () => {
  it('renders an actionable empty state instead of hanging when the project is missing', async () => {
    vi.mocked(api).mockImplementation(
      apiRoutes({
        'GET /api/projects': () => [],
        'GET /api/projects/missing/status': () => ({ projectId: 'missing', targets: [] }),
      }),
    );

    await renderDom(createElement(BrowserView, { projectId: 'missing' }), {
      path: '/projects/missing/browser',
    });

    await waitFor(() => expect(document.body.textContent).toContain('Project not found.'));
  });
});
