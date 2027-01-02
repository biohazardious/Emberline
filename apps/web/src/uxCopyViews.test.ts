// @vitest-environment happy-dom
import {
  FactorySettings,
  type ActiveProjectPreference,
  type ContainerPreviewOptionsResponse,
  type GitBranch,
  type GitCommitsPage,
  type GitPageStatus,
  type Project,
  type ProjectSettingsResponse,
  type SystemStatus,
} from '@emberline/protocol';
import { createElement, type FunctionComponent } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { api } from './api';
import type * as ApiModule from './api';
import { EMPTY_SELECTION } from './boardSelection';
import { BoardHeaderSection } from './components/board/BoardHeaderSection';
import type { BoardCtx } from './components/board/boardMeta';
import { PlanPage } from './pages/PlanPage';
import { apiRoutes, cleanup, renderDom, settle, waitFor } from './domRender';
import { BuildsView } from './components/code/BuildsView';
import { CodeExplorerPage } from './pages/CodeExplorerPage';
import { HomePage } from './pages/HomePage';
import { ProjectsPage } from './pages/ProjectsPage';
import { PROJECT_PAGES } from './projectPaths';
import { GitPage } from './pages/GitPage';
import { BrowserView } from './components/code/BrowserView';
import { ProjectSettingsPage } from './pages/ProjectSettingsPage';
import { SettingsPage } from './pages/SettingsPage';
import { NO_FILTER } from './taskFilter';

vi.mock('./api', async (importOriginal) => ({
  ...(await importOriginal<typeof ApiModule>()),
  api: vi.fn(),
}));
vi.mock('./components/MonacoEditor', () => ({ MonacoEditor: () => null }));
vi.mock('./monaco', () => ({ monacoTheme: () => 'vs' }));

afterEach(cleanup);

const BANNED_WORDS = ['Studio', 'Hub', 'Matrix', 'Multiplexer', 'Control Center'] as const;
const ACRONYMS = new Set(['MCP', 'SSH', 'CLI', 'SDK', 'SDKs', 'UI', 'PR', 'API', 'URL', 'AI']);

function assertLabelRules(label: string, context: string, { allowProperNoun = false } = {}) {
  const trimmed = label.trim();
  expect(trimmed.length, `${context}: label must not be empty`).toBeGreaterThan(0);
  const words = trimmed.split(/\s+/);
  expect(words.length, `${context}: "${trimmed}" exceeds 3 words`).toBeLessThanOrEqual(3);
  expect(trimmed, `${context}: "${trimmed}" must not contain &`).not.toContain('&');
  expect(trimmed, `${context}: "${trimmed}" must not contain +`).not.toContain('+');

  for (const banned of BANNED_WORDS) {
    const re = new RegExp(`\\b${banned.replace(/\s+/g, '\\s+')}\\b`, 'i');
    expect(re.test(trimmed), `${context}: "${trimmed}" contains banned word "${banned}"`).toBe(false);
  }

  if (!allowProperNoun) {
    const first = words[0] ?? '';
    expect(/^[A-Z]/.test(first), `${context}: "${trimmed}" must start with an uppercase letter`).toBe(true);
    for (const word of words.slice(1)) {
      if (ACRONYMS.has(word)) continue;
      expect(
        /^[a-z0-9]/.test(word),
        `${context}: "${trimmed}" must be sentence case (unexpected uppercase in "${word}")`,
      ).toBe(true);
    }
  }
}

function assertPageChrome(container: HTMLElement, pageName: string, { allowProperNounH1 = false } = {}) {
  const h1s = Array.from(container.querySelectorAll('h1'));
  expect(h1s.length, `${pageName} must render exactly one <h1>`).toBe(1);
  const h1Text = h1s[0]?.textContent?.trim() ?? '';
  assertLabelRules(h1Text, `${pageName} h1`, { allowProperNoun: allowProperNounH1 });

  const primaryButtons = Array.from(container.querySelectorAll('button.btn-primary, a.btn-primary')).filter(
    (el) => !el.hasAttribute('hidden') && el.closest('[hidden]') === null,
  );
  expect(primaryButtons.length, `${pageName} must have at most one .btn-primary`).toBeLessThanOrEqual(1);

  for (const actions of Array.from(container.querySelectorAll('.ui-page-actions'))) {
    const directCount = Array.from(actions.children).filter(
      (el) => !el.hasAttribute('hidden') && el.getAttribute('aria-hidden') !== 'true',
    ).length;
    expect(directCount, `${pageName} toolbar must have at most 5 direct actions`).toBeLessThanOrEqual(5);
  }
}

const project: Project = {
  id: 'p1',
  name: 'Alpha',
  slug: 'alpha',
  path: '/workspaces/alpha',
  repoUrl: 'https://github.com/org/alpha.git',
  defaultBranch: 'main',
  appType: 'fullstack',
  description: 'Alpha project',
  techStack: null,
  createdAt: '2026-11-16T00:00:00.000Z',
};

const system: SystemStatus = {
  version: '0.9.3',
  apiVersion: 2,
  ptyd: 'connected',
  runnerOutdated: false,
  runnerUpdateAvailable: false,
  runnerNotSecured: false,
  runnerCannotConfine: false,
  runnerUnseparated: false,
  runnerProblem: null,
  opsMissing: false,
  disk: null,
  sshKeyMissing: [],
  docker: { enabled: true, checked: true, available: true, version: '27.0' },
};

const activePref: ActiveProjectPreference = { activeProjectId: 'p1' };

const gitStatus: GitPageStatus = {
  isGitRepo: true,
  defaultBranch: 'main',
  workingBranch: 'develop',
  checkedOut: 'develop',
  workingMismatch: false,
  mainBehindWorking: 0,
  latestTag: null,
  hasOrigin: true,
  originUrl: 'https://github.com/org/alpha.git',
  working: 'up_to_date',
  main: 'up_to_date',
  workingCounts: null,
  mainCounts: null,
  checkedAt: null,
  autoPull: true,
  sync: { state: 'idle', at: null, branch: null, files: [], message: null },
  forgeRelease: false,
  release: { ok: true, reason: null },
  releaseJob: null,
  releaseDraft: null,
  releaseSummary: { head: null, commits: 0, tickets: 0, checks: [], hasChangelog: false },
  backups: [],
  tagsDifferFromOrigin: [],
  tagsNamedLikeBranches: [],
  originRefsUnread: false,
  notOnOrigin: { working: null, main: null },
};

const gitCommits: GitCommitsPage = {
  ref: 'develop',
  commits: [],
  nextCursor: null,
};

const gitBranches: GitBranch[] = [
  {
    name: 'main',
    kind: 'main',
    tip: '0000000',
    subject: 'init',
    vsMain: null,
    vsOrigin: null,
    mergedIntoMain: true,
    mergedIntoWorking: true,
    liveRuns: [],
  },
];

const dockerStatus = {
  enabled: true,
  available: true,
  checked: true,
  version: '27.0',
  containers: [],
  images: [],
  composeStacks: [],
};

const gateValues: ProjectSettingsResponse['global'] = {
  selfHealingBuildGate: true,
  holdUncheckedWork: true,
  antiSlopGate: true,
  secretGuardGate: true,
  crossProviderCritic: false,
  mergeWhenChecksPass: true,
  requireCompletionSignal: true,
};

const projectSettings: ProjectSettingsResponse = {
  localOnly: false,
  docker: false,
  dockerEngine: false,
  notificationsMuted: false,
  gates: {},
  effective: gateValues,
  global: gateValues,
};

const pathStatus = {
  exists: true,
  isGitRepo: true,
  currentBranch: 'develop',
  dirty: false,
};

const previewInfo: ContainerPreviewOptionsResponse = {
  available: false,
  reason: 'No compose file',
  file: null,
  services: [],
  commandPreview: false,
};

const nothing = () => Promise.resolve();

describe('AC-6.6 rendered UX copy & chrome guards', () => {
  it('checks the navigation labels: sentence case, at most 3 words, no &/+ and no banned words', () => {
    for (const { label } of PROJECT_PAGES) assertLabelRules(label, 'project page');
  });

  it.each([
    [
      'HomePage',
      HomePage,
      {
        runsLoading: false,
        runsError: null,
        onRetryRuns: nothing,
        onOpenRun: nothing,
        onNewTask: nothing,
        onSearch: nothing,
      },
    ],
    ['ProjectsPage', ProjectsPage, { error: null, onRetry: nothing }],
  ])('checks %s chrome', async (name, Page, props) => {
    const view = await renderDom(
      createElement(
        Page as FunctionComponent,
        { projects: [project], runs: [], onNewProject: nothing, ...props } as object,
      ),
    );
    assertPageChrome(view.container, name);
  });

  it('checks SettingsPage sections, h1 and actions', async () => {
    vi.mocked(api).mockImplementation(
      apiRoutes({
        'GET /api/factory/settings': () => FactorySettings.parse({}),
        'GET /api/setup/providers': () => ({ providers: [] }),
        'GET /api/usage': () => ({ lanes: [], summary: {} }),
        'GET /api/mcp/servers': () => ({ servers: [] }),
        'GET /api/skills': () => ({ skills: [] }),
        'GET /api/projects': () => [project],
        'GET /api/system/status': () => system,
      }),
    );

    const view = await renderDom(
      createElement(SettingsPage, { theme: 'dark', onChangeTheme: () => undefined }),
      {
        path: '/settings?tab=providers',
      },
    );

    await waitFor(() => expect(view.container.querySelector('h1')).not.toBeNull());
    // The section under the header is checked too, so it has to have its settings.
    await waitFor(() => expect(view.container.textContent).toContain('Agent for new tasks'));
    assertPageChrome(view.container, 'SettingsPage');

    const tabs = Array.from(view.container.querySelectorAll('.settings-nav-list a:not([href^="/help"])'));
    expect(tabs.length).toBe(17);
    for (const tab of tabs) {
      assertLabelRules(
        tab.querySelector('.settings-nav-label')?.firstChild?.textContent ?? '',
        'SettingsPage section',
      );
    }
  });

  it('checks BoardHeaderSection chrome', async () => {
    const boardCtx: BoardCtx = {
      projectId: 'p1',
      project,
      tickets: [],
      allColumns: new Map(),
      visibleColumns: new Map(),
      latestRun: new Map(),
      canSeed: false,
      bulkSelection: {
        active: false,
        selection: EMPTY_SELECTION,
        isSelected: () => false,
        toggle: () => undefined,
        toggleColumn: () => undefined,
        columnSelected: () => false,
        replace: () => undefined,
        setActive: () => undefined,
      },
      onBulkApplied: () => undefined,
      filter: NO_FILTER,
      filterActive: false,
      filteredCount: 0,
      updateFilter: () => undefined,
      openImport: () => undefined,
      patchTicket: () => undefined,
      error: undefined,
      setError: () => undefined,
      blockedDrop: undefined,
      missingDrop: undefined,
      resolvingNotice: undefined,
      conflictDrop: undefined,
      clearConflictDrop: () => undefined,
      leftFilesDrop: undefined,
      clearLeftFilesDrop: () => undefined,
      clearBlockedDrop: () => undefined,
      clearMissingDrop: () => undefined,
      clearResolvingNotice: () => undefined,
      moveTicket: () => Promise.resolve(),
      openTicket: () => undefined,
    };

    const view = await renderDom(
      createElement(BoardHeaderSection, {
        ctx: boardCtx,
      }),
    );
    assertPageChrome(view.container, 'BoardHeaderSection', { allowProperNounH1: true });
  });

  it('checks PlanPage chrome', async () => {
    vi.mocked(api).mockImplementation(
      apiRoutes({
        'GET /api/runs': () => [],
        'GET /api/projects/p1/roadmap': () => ({
          projectId: 'p1',
          visionSummary: '',
          totalItems: 0,
          completedItems: 0,
          completionPercent: 0,
          milestones: [],
          suggestions: [],
          updatedAt: '2026-11-16T00:00:00.000Z',
        }),
      }),
    );
    const view = await renderDom(createElement(PlanPage, { projectId: 'p1' }));
    await waitFor(() => expect(view.container.querySelector('h1')).not.toBeNull());
    assertPageChrome(view.container, 'PlanPage');
  });

  function mockDefaultApi() {
    vi.mocked(api).mockImplementation(
      apiRoutes({
        'GET /api/projects': () => [project],
        'GET /api/preferences/active-project': () => activePref,
        'GET /api/projects/p1': () => project,
        'GET /api/projects/p1/git': () => gitStatus,
        'GET /api/projects/p1/git/commits': () => gitCommits,
        'GET /api/projects/p1/git/branches': () => gitBranches,
        'GET /api/docker': () => dockerStatus,
        'GET /api/projects/p1/build-outputs': () => ({
          outputs: [],
          usedBytes: 0,
          quotaBytes: 1024,
          archiveDir: '/workspaces/alpha/.emberline/outputs',
          hostArchiveDir: '/srv/alpha/outputs',
          collecting: false,
          lastCollect: null,
        }),
        'GET /api/projects/p1/settings': () => projectSettings,
        'GET /api/projects/p1/path-status': () => pathStatus,
        'GET /api/projects/p1/container-preview': () => previewInfo,
        'GET /api/projects/p1/status': () => ({
          project,
          counts: {},
          totalTickets: 0,
          activeRuns: 0,
          git: null,
        }),
        'GET /api/system': () => ({ apiVersion: '1', ptyd: 'connected', docker: { available: true } }),
        'GET /api/projects/p1/browser-viewport?targetId=main': () => ({
          targetId: 'main',
          active: false,
          url: null,
          title: null,
          width: 1280,
          height: 800,
          screenshotBase64: null,
          updatedAt: null,
          targets: [],
        }),
        'GET /api/projects/p1/files?targetId=main': () => ({
          targetId: 'main',
          workspacePath: '/workspaces/alpha',
          entries: [],
        }),
        'GET /api/scheduler': () => ({
          maxConcurrentRuns: 2,
          busy: 0,
          queued: 0,
          rateLimited: 0,
          window: null,
          windows: [],
        }),
        'GET /api/factory/claude-usage': () => ({ available: false, authenticated: false }),
        'GET /api/factory/settings': () => ({ enabledProviders: ['claude'], personaRoutes: {} }),
        'GET /api/runs': () => [],
        'GET /api/projects/p1/notices': () => [],
      }),
    );
  }

  it('checks GitPage chrome', async () => {
    mockDefaultApi();
    const view = await renderDom(createElement(GitPage, { projectId: 'p1' }), { path: '/projects/p1/git' });
    await waitFor(() => expect(view.container.querySelector('h1')).not.toBeNull());
    assertPageChrome(view.container, 'GitPage');
  });

  it('checks BuildsView chrome', async () => {
    mockDefaultApi();
    const view = await renderDom(createElement(BuildsView, { projectId: 'p1' }), {
      path: '/projects/p1/outputs',
    });
    await waitFor(() => expect(view.container.querySelector('h1')).not.toBeNull());
    assertPageChrome(view.container, 'BuildsView');
  });

  it('checks CodeExplorerPage chrome', async () => {
    mockDefaultApi();
    const view = await renderDom(createElement(CodeExplorerPage, { projectId: 'p1' }), {
      path: '/projects/p1/code',
    });
    await waitFor(() => expect(view.container.querySelector('h1')).not.toBeNull());
    assertPageChrome(view.container, 'CodeExplorerPage');
  });

  it('checks BrowserView chrome', async () => {
    mockDefaultApi();
    const view = await renderDom(createElement(BrowserView, { projectId: 'p1' }), {
      path: '/projects/p1/browser',
    });
    await waitFor(() => expect(view.container.querySelector('h1')).not.toBeNull());
    assertPageChrome(view.container, 'BrowserView');
  });

  it('checks ProjectSettingsPage chrome', async () => {
    mockDefaultApi();
    const view = await renderDom(createElement(ProjectSettingsPage, { projectId: 'p1' }), {
      path: '/projects/p1/settings?tab=checks',
    });
    // The title is there while the sections still load; they are checked too.
    await waitFor(() => expect(view.container.textContent).toContain('Build and test before a merge'));
    await settle();
    assertPageChrome(view.container, 'ProjectSettingsPage');
  });
});
