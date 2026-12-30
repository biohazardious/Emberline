// @vitest-environment happy-dom
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Project, Run, Ticket } from '@emberline/protocol';
import { FactorySettings } from '@emberline/protocol';
import { createElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { api } from './api';
import type * as ApiModule from './api';
import { TicketDrawer } from './components/board/TicketDrawer';
import { IssueImportDialog } from './components/IssueImportDialog';
import { apiRoutes, cleanup, click, getButton, renderDom, typeInto, waitFor } from './domRender';
import { BoardPage } from './pages/BoardPage';
import { visibleWordCount } from './uxDensity';
import { testStatus } from './testStatus';

vi.mock('./api', async (importOriginal) => ({
  ...(await importOriginal<typeof ApiModule>()),
  api: vi.fn(),
}));
vi.mock('./components/MonacoEditor', () => ({ MonacoEditor: () => null }));
vi.mock('./monaco', () => ({ monacoTheme: () => 'vs' }));

const HERE = dirname(fileURLToPath(import.meta.url));

/**
 * 0.9.3 default-view word counts measured with `visibleWordCount` before the M6 redesign (AC-6.5: <= 75% budget).
 */
export const BOARD_HEADER_093_BASELINE_WORDS = 26;
export const BOARD_HEADER_WORD_BUDGET = Math.floor(BOARD_HEADER_093_BASELINE_WORDS * 0.75);

export const TICKET_DRAWER_REVIEW_093_BASELINE_WORDS = 116;
export const TICKET_DRAWER_REVIEW_WORD_BUDGET = Math.floor(TICKET_DRAWER_REVIEW_093_BASELINE_WORDS * 0.75);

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

const tReview: Ticket = {
  id: 't1',
  projectId: 'p1',
  key: 'EMB-36',
  title: 'Conflict self-heal UX',
  body: '## Target Files\n- Makefile\n- ci.yml',
  persona: 'ui_ux',
  status: 'review',
  priority: 2,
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
  createdAt: '2026-11-12T00:00:00.000Z',
  updatedAt: '2026-11-12T00:00:00.000Z',
};

const tReady: Ticket = {
  ...tReview,
  id: 't2',
  key: 'EMB-37',
  title: 'SQLite WAL Checkpoint',
  body: '',
  persona: 'dba',
  status: 'ready',
  priority: 1,
};

const runReview: Run = {
  id: 'r1',
  projectId: 'p1',
  ticketId: 't1',
  title: 'EMB-36 Conflict self-heal UX',
  agent: 'claude',
  persona: 'ui_ux',
  state: 'done',
  prompt: 'Implement conflict UX',
  permissionMode: 'default',
  branch: 'emberline/emb-36',
  worktreePath: '/workspaces/emberline/.worktrees/r1',
  terminalId: 'term-1',
  agentSessionId: 'sess-1',
  lastEvent: 'ticket_complete',
  stateChangedAt: '2026-11-12T00:05:00.000Z',
  createdAt: '2026-11-12T00:01:00.000Z',
  endedAt: '2026-11-12T00:05:00.000Z',
  resumable: true,
  cancelled: false,
  model: 'opus',
  credential: 'login',
  routes: [{ agent: 'claude', model: 'opus', credential: 'login' }],
  routeIndex: 0,
  predecessorRunId: null,
  handedOffTo: null,
  contender: null,
  attention: null,
  status: testStatus(),
  reviewReady: true,
};

function makeSettings(): FactorySettings {
  const defaultChain = [{ agent: 'claude' as const, model: 'opus' as const, credential: 'login' as const }];
  return FactorySettings.parse({
    personaRoutes: {
      product_owner: defaultChain,
      architect: defaultChain,
      ui_ux: defaultChain,
      coder: defaultChain,
      dba: defaultChain,
      qa: defaultChain,
      security: defaultChain,
    },
  });
}

beforeEach(() => {
  localStorage.clear();
});

afterEach(async () => {
  await cleanup();
  vi.mocked(api).mockReset();
  vi.restoreAllMocks();
});

describe('AC-6.5 word density budgets for BoardHeaderSection and TicketDrawer', () => {
  it('keeps the board header (a project with tickets) at or under 75% of its 0.9.3 word count', async () => {
    const switched: unknown[] = [];
    vi.mocked(api).mockImplementation(
      apiRoutes({
        'GET /api/projects': () => [project],
        'GET /api/runs': () => [runReview],
        'GET /api/factory/claude-usage': () => ({ authenticated: false }),
        'GET /api/factory/settings': () => makeSettings(),
        'GET /api/projects/p1/worktree-config': () => ({ configured: false, entries: [] }),
        'GET /api/projects/p1/tickets': () => [tReview, tReady],
        'GET /api/projects/p1/auto-start': () => ({ enabled: false, available: true }),
        'PUT /api/projects/p1/auto-start': (body) => {
          switched.push(body);
          return { enabled: true, available: true };
        },
      }),
    );

    const { container } = await renderDom(createElement(BoardPage, { projectId: 'p1' }), {
      path: '/projects/p1/board',
    });
    await waitFor(() => expect(container.querySelector('#ticket-EMB-36')).not.toBeNull());

    await waitFor(() => expect(container.querySelector('#board-auto-start')).not.toBeNull());
    const header = container.querySelector('header.ui-page-header')!;
    expect(header).not.toBeNull();
    const headerWords = visibleWordCount(header);
    expect(headerWords).toBeGreaterThan(0);
    expect(headerWords).toBeLessThanOrEqual(BOARD_HEADER_WORD_BUDGET);

    const h1s = container.querySelectorAll('h1');
    expect(h1s).toHaveLength(1);
    expect(h1s[0]?.textContent).toBe('Board');
    expect(header.textContent).toContain('2 tasks');
    // One field filters; no chips beside it.
    expect(header.querySelectorAll('input[type="search"]')).toHaveLength(1);
    expect(header.querySelectorAll('[aria-pressed]')).toHaveLength(0);

    const primaries = container.querySelectorAll('.btn-primary');
    expect(primaries).toHaveLength(1);
    expect(primaries[0]?.textContent).toBe('New task');
    // The sidebar has it on a wide screen.
    expect(primaries[0]?.classList.contains('phone-only')).toBe(true);

    const autoStart = header.querySelector<HTMLButtonElement>('#board-auto-start')!;
    expect(autoStart.getAttribute('role')).toBe('switch');
    expect(autoStart.getAttribute('aria-checked')).toBe('false');
    expect(header.textContent).toContain('Start ready tasks automatically');
    await click(autoStart);
    await waitFor(() => expect(autoStart.getAttribute('aria-checked')).toBe('true'));
    expect(switched).toEqual([{ enabled: true }]);
  });

  it('moves the switch at once, and says why it went off or why nothing starts', async () => {
    let state: object = { enabled: false, available: true, notice: null };
    let answer: (value: object) => void = () => undefined;
    vi.mocked(api).mockImplementation(
      apiRoutes({
        'GET /api/projects': () => [project],
        'GET /api/runs': () => [],
        'GET /api/factory/claude-usage': () => ({ authenticated: false }),
        'GET /api/factory/settings': () => makeSettings(),
        'GET /api/projects/p1/worktree-config': () => ({ configured: false, entries: [] }),
        'GET /api/projects/p1/tickets': () => [{ ...tReady, status: 'backlog' }],
        'GET /api/projects/p1/auto-start': () => state,
        'PUT /api/projects/p1/auto-start': () => new Promise<object>((resolve) => (answer = resolve)),
      }),
    );
    const { container } = await renderDom(createElement(BoardPage, { projectId: 'p1' }), {
      path: '/projects/p1/board',
    });
    await waitFor(() => expect(container.querySelector('#board-auto-start')).not.toBeNull());
    const button = () => container.querySelector<HTMLButtonElement>('#board-auto-start')!;
    const header = container.querySelector('header.ui-page-header')!;
    const press = async (next: object) => {
      await click(button());
      await waitFor(() => expect(button().getAttribute('aria-busy')).toBe('true'));
      expect(button().getAttribute('aria-checked')).toBe('true');
      state = next;
      answer(next);
      await waitFor(() => expect(button().getAttribute('aria-busy')).toBeNull());
    };

    await press({
      enabled: false,
      available: true,
      notice: { kind: 'failed', runId: 'r9', key: 'EMB-9', message: 'No sign-in', signIn: true },
    });
    expect(button().getAttribute('aria-checked')).toBe('false');
    expect(header.textContent).toContain(
      'Automatic starts stopped because EMB-9 failed. Its agent is not signed in.',
    );
    expect(header.querySelector('a[href^="/settings?tab=providers"]')).not.toBeNull();

    await press({ enabled: true, available: true, notice: null });
    expect(button().getAttribute('aria-checked')).toBe('true');
    expect(header.textContent).toContain('No task is in Ready.');
  });

  it('keeps an opened drawer for a ticket in review at or under 75% of its 0.9.3 word count', async () => {
    vi.mocked(api).mockImplementation(
      apiRoutes({
        'GET /api/runs': () => [runReview],
        'GET /api/factory/settings': () => makeSettings(),
        'GET /api/runs/r1/build-outputs': () => ({ worktreePath: runReview.worktreePath, outputs: [] }),
        'GET /api/factory/templates': () => [],
      }),
    );

    const { container } = await renderDom(
      createElement(TicketDrawer, {
        ticket: tReview,
        allTickets: [tReview, tReady],
        run: runReview,
        onClose: () => undefined,
        onChanged: () => undefined,
        armStart: 0,
        onMove: () => undefined,
        onStep: () => undefined,
        place: { first: true, last: true },
        onDiscard: () => Promise.resolve(),
      }),
      { path: '/projects/p1/board?ticket=t1' },
    );

    const drawerWords = visibleWordCount(container);
    expect(drawerWords).toBeGreaterThan(0);
    expect(drawerWords).toBeLessThanOrEqual(TICKET_DRAWER_REVIEW_WORD_BUDGET);

    expect(container.querySelector('[aria-label="Details"]')).not.toBeNull();

    // Exactly one primary button: what the agent did is on the run's page.
    const primaries = container.querySelectorAll('.btn-primary');
    expect(primaries).toHaveLength(1);
    expect(primaries[0]?.id).toBe('drawer-run');
  });
});

describe('Board header MoreMenu, export dialog, and drawer disclosures', () => {
  it('shows the ten finished tasks at the top of Done, and the rest when asked', async () => {
    // A finished task is put on top of the column: the newest has the lowest position.
    const finished = Array.from({ length: 12 }, (_, i) => ({
      ...tReady,
      id: `d${i + 1}`,
      key: `EMB-${100 + i + 1}`,
      title: `Finished ${i + 1}`,
      status: 'done' as const,
      position: -1024 * i,
    }));
    vi.mocked(api).mockImplementation(
      apiRoutes({
        'GET /api/projects': () => [project],
        'GET /api/runs': () => [],
        'GET /api/factory/claude-usage': () => ({ authenticated: false }),
        'GET /api/factory/settings': () => makeSettings(),
        'GET /api/projects/p1/worktree-config': () => ({ configured: false, entries: [] }),
        'GET /api/projects/p1/tickets': () => finished,
      }),
    );
    const { container } = await renderDom(createElement(BoardPage, { projectId: 'p1' }), {
      path: '/projects/p1/tasks',
    });
    const keys = () =>
      [...container.querySelectorAll('#col-done .card-key')].map((el) => el.textContent?.trim());
    await waitFor(() => expect(keys()).toHaveLength(10));
    expect(keys()[0]).toBe('EMB-112');
    expect(container.querySelector('#col-done .board-count')?.textContent).toBe('12');
    await click([...container.querySelectorAll('button')].find((b) => b.textContent === 'Show all 12')!);
    expect(keys()).toHaveLength(12);
    expect(keys().at(-1)).toBe('EMB-101');
  });

  it('keeps importing, exporting and starter tasks behind More', async () => {
    let seeded = 0;
    vi.mocked(api).mockImplementation(
      apiRoutes({
        'GET /api/projects': () => [project],
        'GET /api/runs': () => [],
        'GET /api/factory/claude-usage': () => ({ authenticated: false }),
        'GET /api/factory/settings': () => makeSettings(),
        'GET /api/projects/p1/worktree-config': () => ({ configured: false, entries: [] }),
        'GET /api/projects/p1/tickets': () => [],
        'POST /api/projects/p1/seed-tickets': () => {
          seeded += 1;
          return { created: [tReady] };
        },
      }),
    );

    const { container } = await renderDom(createElement(BoardPage, { projectId: 'p1' }), {
      path: '/projects/p1/board',
    });
    await waitFor(() => {
      expect(container.querySelector('h1')?.textContent).toBe('Board');
      expect(container.querySelector('button[aria-label="Board actions"]')).not.toBeNull();
      expect(container.textContent).toContain('Work that is not ready yet');
    });

    const moreTrigger = container.querySelector<HTMLButtonElement>('button[aria-label="Board actions"]')!;
    await click(moreTrigger);

    const menuItems = [...container.querySelectorAll<HTMLElement>('[role="menuitem"]')].map(
      (el) => el.textContent ?? '',
    );
    expect(menuItems.some((t) => t.includes('Import issues'))).toBe(true);
    expect(menuItems.some((t) => t.includes('Export CSV'))).toBe(true);
    expect(menuItems.some((t) => t.includes('Export JSON'))).toBe(true);
    expect(menuItems.some((t) => t.includes('Add starter tasks'))).toBe(true);

    // Click Export JSON to open the export dialog pre-set to JSON
    const exportJsonBtn = [...container.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((el) =>
      el.textContent?.includes('Export JSON'),
    )!;
    await click(exportJsonBtn);

    const exportDialog = container.querySelector('[role="dialog"][aria-label="Export tickets"]');
    expect(exportDialog).not.toBeNull();
    const jsonRadio = exportDialog?.querySelector<HTMLInputElement>('input[type="radio"][value="json"]');
    expect(jsonRadio?.checked).toBe(true);

    await click(exportDialog!.querySelector<HTMLButtonElement>('button[aria-label="Close export"]')!);
    expect(container.querySelector('[role="dialog"][aria-label="Export tickets"]')).toBeNull();

    // Add starter tasks
    await click(moreTrigger);
    const seedBtn = [...container.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((el) =>
      el.textContent?.includes('Add starter tasks'),
    )!;
    await click(seedBtn);
    await waitFor(() => expect(seeded).toBe(1));
  });

  it('leads from a working task to its run, and keeps its actions behind More', async () => {
    let discarded = 0;
    const liveRun: Run = { ...runReview, state: 'working', endedAt: null };

    vi.mocked(api).mockImplementation(
      apiRoutes({
        'GET /api/runs': () => [liveRun],
        'GET /api/runs/r1': () => ({
          ...liveRun,
          events: [
            {
              id: 1,
              runId: 'r1',
              ts: '2026-11-12T00:02:00.000Z',
              source: 'hook',
              type: 'tool_use',
              state: 'working',
              payload: { message: 'Running tests' },
            },
          ],
          finalMessage: null,
          lastScreen: null,
        }),
        'GET /api/factory/settings': () => makeSettings(),
        'GET /api/runs/r1/build-outputs': () => ({ worktreePath: liveRun.worktreePath, outputs: [] }),
        'GET /api/factory/templates': () => [],
      }),
    );

    const view = await renderDom(
      createElement(TicketDrawer, {
        ticket: { ...tReview, status: 'in_progress' },
        allTickets: [tReview, tReady],
        run: liveRun,
        onClose: () => undefined,
        onChanged: () => undefined,
        armStart: 0,
        onMove: () => undefined,
        onStep: () => undefined,
        place: { first: true, last: true },
        onDiscard: async () => {
          discarded += 1;
        },
      }),
    );

    const primaries = view.container.querySelectorAll('.btn-primary');
    expect(primaries).toHaveLength(1);
    expect(primaries[0]?.textContent?.trim()).toBe('Open run');
    // It runs already: nothing to start.
    expect(view.container.querySelector('#drawer-start')).toBeNull();

    // Open Ticket actions MoreMenu: Delete is disabled while run is live; Move to Done without merging works
    await click(view.container.querySelector<HTMLButtonElement>('button[aria-label="Task actions"]')!);
    const deleteItem = [...view.container.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')].find(
      (el) => el.textContent?.includes('Delete'),
    )!;
    expect(deleteItem.disabled).toBe(true);

    const discardItem = [...view.container.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')].find(
      (el) => el.textContent?.includes('Move to Done without merging'),
    )!;
    await click(discardItem);
    await waitFor(() => expect(discarded).toBe(1));
  });

  it('renders IssueImportDialog tabs and imports selected issues', async () => {
    const imported: Ticket[] = [];
    vi.mocked(api).mockImplementation(
      apiRoutes({
        'GET /api/projects/p1/issues?state=open&page=1': () => ({
          items: [
            {
              externalId: 'gh-10',
              number: 10,
              title: 'Declutter board header',
              labels: ['ux'],
              url: 'https://github.com/acme/repo/issues/10',
              author: 'alice',
              updatedAt: '2026-11-12T00:00:00.000Z',
              state: 'open',
              linkedTicketKey: null,
            },
          ],
          nextPage: null,
        }),
        'POST /api/projects/p1/issues/import': () => ({
          created: [tReady],
          existing: [],
          skipped: [],
        }),
        'GET /api/projects/p1/issue-sync': () => ({
          enabled: false,
          label: 'emberline',
          status: 'backlog',
          trustedAuthors: ['alice'],
          closeOnDone: true,
          commentOnProgress: false,
          syncStatus: { lastSyncAt: null, lastError: null, pausedUntil: null },
        }),
      }),
    );

    const { container } = await renderDom(
      createElement(IssueImportDialog, {
        projectId: 'p1',
        projectName: 'Emberline',
        onClose: () => undefined,
        onImported: (created) => imported.push(...created),
      }),
    );
    await waitFor(() => expect(container.textContent).toContain('Declutter board header'));

    const issueCheckbox = container.querySelector<HTMLInputElement>(
      'input[aria-label="Select #10 Declutter board header"]',
    )!;
    await click(issueCheckbox);
    await click(getButton('Import 1', container));
    await waitFor(() => expect(imported).toHaveLength(1));

    // Switch to Sync tab
    await click(getButton('Sync', container));
    await waitFor(() => expect(container.textContent).toContain('Syncs labelled issues every 10 minutes.'));
    const labelInput = container.querySelector<HTMLInputElement>('input[maxlength="100"]')!;
    await typeInto(labelInput, 'ready-for-agent');
    expect(labelInput.value).toBe('ready-for-agent');
  });

  it('enforces token-only colours, >= 0.8rem font sizes, < 450 lines, and zero inline styles in target files', () => {
    for (const rel of ['components/board/board.css', 'components/board/board-ux.css', 'board-bulk.css']) {
      const css = readFileSync(resolve(HERE, rel), 'utf8');
      expect(css, `${rel} must not contain hardcoded hex`).not.toMatch(/#[0-9a-fA-F]{3,8}\b/);
      expect(css, `${rel} must not contain px font-size`).not.toMatch(/font-size:\s*[0-9.]+px/);
      const fontSizes = [...css.matchAll(/font-size:\s*([0-9.]+)rem/g)].map((m) => Number(m[1]));
      for (const rem of fontSizes) {
        expect(rem).toBeGreaterThanOrEqual(0.8);
      }
    }

    const targetFiles = [
      'pages/BoardPage.tsx',
      'components/board/BoardHeaderSection.tsx',
      'components/board/BoardColumnsSection.tsx',
      'components/board/TicketDrawer.tsx',
      'components/board/DrawerDetailsSection.tsx',
      'components/board/DrawerStartSection.tsx',
      'components/board/boardMeta.tsx',
      'components/BoardCard.tsx',
      'components/ui/SearchInput.tsx',
      'components/BoardBulkBar.tsx',
      'components/BoardExportMenu.tsx',
      'components/IssueImportDialog.tsx',
      'components/issueImport/IssueImportTab.tsx',
      'components/issueImport/IssueSyncTab.tsx',
    ];
    for (const rel of targetFiles) {
      const src = readFileSync(resolve(HERE, rel), 'utf8');
      expect(src, `${rel} must not contain inline styles`).not.toContain('style={{');
      expect(src.split('\n').length, `${rel} must stay under 450 lines`).toBeLessThan(450);
    }
  });
});
