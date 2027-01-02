// @vitest-environment happy-dom
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { ActiveProjectPreference, Run, SystemStatus } from '@emberline/protocol';
import { act, createElement, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { api } from './api';
import type * as ApiModule from './api';
import { App } from './App';
import { AppSidebar } from './components/AppSidebar';
import { CommandPalette } from './components/CommandPalette';
import { Toasts } from './toast';
import { PhoneProjectNav, PhoneTabBar } from './components/PhoneNav';
import { apiRoutes, cleanup, click, deferred, renderDom, typeInto, waitFor } from './domRender';
import type * as LiveData from './hooks/liveData';
import { installDialog, testProject, testRun } from './testRun';

vi.mock('./api', async (importOriginal) => ({
  ...(await importOriginal<typeof ApiModule>()),
  api: vi.fn(),
}));
vi.mock('./auth', () => ({
  AuthGate: ({ children }: { children: ReactNode }) => children,
  useAuth: () => ({ logout: () => Promise.resolve() }),
}));
vi.mock('./hooks/liveData', async (importOriginal) => ({
  ...(await importOriginal<typeof LiveData>()),
  LiveEvents: () => null,
}));
vi.mock('./components/MonacoEditor', () => ({ MonacoEditor: () => null }));
vi.mock('./monaco', () => ({ monacoTheme: () => 'vs' }));
// The project's pages as markers: this file is about how one gets to them.
const marker = (name: string) => () => createElement('div', { className: 'test-page' }, name);
vi.mock('./pages/TasksPage', () => ({ TasksPage: marker('tasks') }));
vi.mock('./pages/CodePage', () => ({ CodePage: marker('code') }));
vi.mock('./pages/ProjectSettingsPage', () => ({ ProjectSettingsPage: marker('project settings') }));
vi.mock('./pages/SettingsPage', () => ({ SettingsPage: marker('settings') }));

const HERE = dirname(fileURLToPath(import.meta.url));
const alpha = testProject('p1', 'Alpha');
const beta = testProject('p2', 'Beta');
const asks = testRun('r1', {
  title: 'Needs an answer',
  status: { kind: 'needs_you', reason: 'question' },
});
const system = {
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
  sshKeyMissing: [],
  docker: { enabled: false, checked: true, available: false },
} as unknown as SystemStatus;

let serverChoice: Promise<ActiveProjectPreference>;
beforeEach(() => {
  installDialog();
  localStorage.clear();
  serverChoice = Promise.resolve({ activeProjectId: 'p1' });
  vi.mocked(api).mockImplementation(
    apiRoutes({
      'GET /api/projects': () => [alpha, beta],
      'GET /api/projects/active': () => serverChoice,
      'PUT /api/projects/active': (b) => b,
      'GET /api/runs': () => [asks],
      'GET /api/runs/r1': () => ({ ...asks, events: [], finalMessage: null, lastScreen: '' }),
      'GET /api/terminals': () => [
        { id: 't1', projectId: 'p2' },
        { id: 't2', projectId: null },
      ],
      'GET /api/system': () => system,
      'GET /api/notices': () => [],
      'GET /api/updates': () => ({ status: { available: 0 } }),
    }),
  );
});
afterEach(async () => {
  await cleanup();
  vi.mocked(api).mockReset();
});

const noop = () => undefined;
const labels = (root: ParentNode, sel: string) =>
  [...root.querySelectorAll(sel)].map((el) => el.textContent?.trim());

describe('the sidebar', () => {
  const sidebar = (path: string, runs: Run[] = [asks]) =>
    renderDom(
      createElement(AppSidebar, {
        collapsed: false,
        onToggleCollapse: noop,
        location: path,
        system,
        updatesAvailable: 0,
        projects: [alpha, beta],
        runs,
        activeProject: alpha,
        needsYou: runs.length,
        running: 3,
        onNewTask: noop,
        onOpenCommandPalette: noop,
      }),
      { path },
    );

  it('has four destinations, Help about the open page, and the pages of the open project only', async () => {
    const { container } = await sidebar('/projects/p1/git');
    const links = [...container.querySelectorAll<HTMLAnchorElement>('nav a')].map((a) =>
      a.getAttribute('href'),
    );
    expect(links).toEqual([
      '/',
      '/running',
      '/projects',
      '/projects/p1/tasks',
      '/projects/p1/tasks',
      '/projects/p1/code',
      '/projects/p1/analysis',
      '/projects/p1/git',
      '/projects/p1/settings',
      '/projects/p2/git',
      '/help?topic=git',
      '/settings',
    ]);
    expect(labels(container, '.nav-sub .nav-label')).toEqual([
      'Tasks',
      'Code',
      'Analysis',
      'Git',
      'Project settings',
    ]);
    expect(labels(container, '[aria-current="page"] .nav-label')).toEqual(['Git']);
  });

  it('counts what needs you in one place, beside Home', async () => {
    const { container } = await sidebar('/');
    const counts = [...container.querySelectorAll('.nav-count')];
    expect(counts.map((c) => c.textContent)).toEqual(['1 needs you', '3']);
    expect(counts[0]!.closest('a')!.getAttribute('href')).toBe('/');
  });

  it('shows no count when nothing needs you', async () => {
    const { container } = await sidebar('/', []);
    expect(labels(container, '.nav-count')).toEqual(['3']);
  });
});

describe('the phone bars', () => {
  it('hold the same four destinations and the same project pages', async () => {
    const { container } = await renderDom(
      createElement(
        'div',
        null,
        createElement(PhoneTabBar, { location: '/projects/p1/code', needsYou: 2, running: 1 }),
        createElement(PhoneProjectNav, { location: '/projects/p1/code', projects: [alpha] }),
      ),
    );
    expect(labels(container, '.phone-tabs a')).toEqual([
      'Home 2 need you',
      'Running 1',
      'Projects',
      'Settings',
    ]);
    expect(labels(container, '.phone-project a')).toEqual(['Tasks', 'Code', 'Analysis', 'Git', 'Project']);
    expect(labels(container, '[aria-current="page"]')).toEqual(['Projects', 'Code']);
  });

  it('says which install this is, only when it has a name', async () => {
    const bar = (instanceName?: string) =>
      createElement(PhoneTabBar, { location: '/', needsYou: 0, running: 0, instanceName });
    const { container, rerender } = await renderDom(bar('Test'));
    expect(labels(container, '.instance-badge')).toEqual(['Test']);
    await rerender(bar());
    expect(labels(container, '.instance-badge')).toEqual([]);
  });

  const projectNav = (location: string) =>
    renderDom(createElement(PhoneProjectNav, { location, projects: [alpha, beta] }), { path: location });

  it('show the project of a run, also of one that is not in the list yet', async () => {
    const { container } = await projectNav('/runs/r1');
    await waitFor(() => expect(container.querySelector('nav')?.getAttribute('aria-label')).toBe(alpha.name));
    expect([...container.querySelectorAll('a')].map((a) => a.getAttribute('href'))).toEqual([
      '/projects/p1/tasks',
      '/projects/p1/code',
      '/projects/p1/analysis',
      '/projects/p1/git',
      '/projects/p1/settings',
    ]);
    // The run is not the Tasks page itself, so its tab still leads there.
    expect(container.querySelector('[aria-current="page"]')).toBeNull();
    expect(labels(container, '[aria-current="true"]')).toEqual(['Tasks']);
  });

  it('show the project of a terminal, and nothing for one without a project', async () => {
    const { container } = await projectNav('/terminals/t1');
    await waitFor(() => expect(container.querySelector('nav')?.getAttribute('aria-label')).toBe(beta.name));
    await cleanup();
    const other = await projectNav('/terminals/t2');
    await waitFor(() => expect(vi.mocked(api)).toHaveBeenCalledWith('/api/terminals'));
    expect(other.container.querySelector('nav')).toBeNull();
  });
});

describe('search', () => {
  const palette = (runs: Run[] = []) =>
    renderDom(
      createElement(CommandPalette, {
        open: true,
        onClose: noop,
        projects: [alpha],
        runs,
        scheduler: undefined,
        onNewTask: noop,
        onNewProject: noop,
        onOpenRun: noop,
        onLogout: noop,
      }),
    );

  it('starts with the runs that need you', async () => {
    const { container } = await palette([testRun('r2'), asks]);
    const first = container.querySelector('.cmd-item')!;
    expect(first.querySelector('.cmd-label')?.textContent).toBe('Needs an answer');
    expect(first.querySelector('.cmd-group')?.textContent).toBe('Needs you');
  });

  it.each([
    ['kanban', ['Tasks']],
    ['fleet', ['Running']],
    ['inbox', ['Home']],
    ['roadmap', ['Plan']],
    ['compose', ['Docker']],
  ])('finds the page by its earlier name "%s"', async (word, expected) => {
    const { container } = await palette();
    await typeInto(container.querySelector<HTMLInputElement>('#cmd-input')!, word);
    expect(labels(container, '.cmd-label')).toEqual(expected);
  });

  it('confirms a command that changes something', async () => {
    const { container } = await palette();
    vi.mocked(api).mockImplementation(apiRoutes({ 'PATCH /api/scheduler': () => ({}) }));
    const messages = await renderDom(createElement(Toasts));
    await typeInto(container.querySelector<HTMLInputElement>('#cmd-input')!, 'Run 3 agents');
    await click(container.querySelector('.cmd-item')!);
    await waitFor(() => expect(messages.container.textContent).toContain('3 agents run at once now.'));
  });

  it('finds what Help explains', async () => {
    const { container } = await palette();
    await typeInto(container.querySelector<HTMLInputElement>('#cmd-input')!, 'glossary');
    expect(labels(container, '.cmd-label')).toEqual(['What is what']);
  });
});

describe('search over tasks, runs and answers', () => {
  const at = () => `${window.location.pathname}${window.location.search}`;
  const box = () => document.querySelector<HTMLInputElement>('#cmd-input')!;
  const press = (key: string) =>
    act(async () => void box().dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true })));
  const rows = () =>
    [...document.querySelectorAll('.cmd-item')].map((li) => ({
      group: li.querySelector('.cmd-group')!.textContent,
      label: li.querySelector('.cmd-label')!.firstChild!.textContent,
      active: li.getAttribute('aria-selected') === 'true',
    }));
  const answer = {
    hits: [
      { kind: 'task', id: 't1', projectId: 'p1', title: 'ALPHA-1 Cache the tax lookup', excerpt: null },
      {
        kind: 'answer',
        id: 'r9',
        projectId: 'p1',
        title: 'Slow checkout',
        excerpt: 'The tax lookup runs twice.',
      },
    ],
  };
  const open = async (reply: () => unknown = () => answer, runs: Run[] = []) => {
    vi.mocked(api).mockImplementation(apiRoutes({ 'GET /api/search?q=tax': reply }));
    return renderDom(
      createElement(CommandPalette, {
        open: true,
        onClose: noop,
        projects: [alpha],
        runs,
        scheduler: undefined,
        onNewTask: noop,
        onNewProject: noop,
        onOpenRun: noop,
        onLogout: noop,
      }),
    );
  };

  it('finds a task and what was said in a run, and opens it with the keyboard', async () => {
    await open();
    await typeInto(box(), 'tax');
    await waitFor(() => expect(rows()).toHaveLength(2));
    expect(rows()).toEqual([
      { group: 'Tasks', label: 'ALPHA-1 Cache the tax lookup', active: true },
      { group: 'Said in runs', label: 'Slow checkout', active: false },
    ]);
    expect(document.querySelector('.cmd-excerpt')!.textContent).toBe('The tax lookup runs twice.');
    await press('ArrowDown');
    expect(box().getAttribute('aria-activedescendant')).toBe('cmd-answer-r9');
    await press('Enter');
    expect(at()).toBe('/runs/r9');
  });

  it('lists a task once: its run while that goes on, and the task itself after that', async () => {
    const of = (kind: 'needs_you' | 'done') => [
      testRun('r1', { ticketId: 't1', title: 'ALPHA-1 Cache the tax lookup', status: { kind } }),
      testRun('r0', { ticketId: 't1', title: 'ALPHA-1 Cache the tax lookup', status: { kind: 'done' } }),
    ];
    const taskRows = () => rows().filter((row) => row.label === 'ALPHA-1 Cache the tax lookup');
    await open(undefined, of('needs_you'));
    await typeInto(box(), 'tax');
    await waitFor(() => expect(rows()).toHaveLength(2));
    expect(taskRows().map((row) => row.group)).toEqual(['Needs you']);
    await cleanup();

    await open(undefined, of('done'));
    await typeInto(box(), 'tax');
    await waitFor(() => expect(taskRows().map((row) => row.group)).toEqual(['Tasks']));
  });

  it('says so when the search itself failed, instead of "Nothing matches"', async () => {
    await open(() => Promise.reject(new Error('core restarting')));
    await typeInto(box(), 'tax');
    await waitFor(() => expect(document.body.textContent).toContain('could not be searched'));
    expect(document.body.textContent).not.toContain('Nothing matches');
  });

  it('never opens a result of the words before', async () => {
    await open();
    await typeInto(box(), 'tax');
    await waitFor(() => expect(rows()).toHaveLength(2));
    await typeInto(box(), 'known hosts');
    expect(rows().map((r) => r.label)).toEqual(['Trusted host keys']);
    await press('Enter');
    expect(at()).toBe('/settings?tab=git&setting=Trusted%20host%20keys');
  });

  it('leads to one setting', async () => {
    await open();
    await typeInto(box(), 'known hosts');
    expect(rows().map((r) => [r.group, r.label])).toEqual([['Settings', 'Trusted host keys']]);
    await press('Enter');
    expect(at()).toBe('/settings?tab=git&setting=Trusted%20host%20keys');
  });
});

describe('the app', () => {
  const at = () => `${window.location.pathname}${window.location.search}`;

  it.each([
    ['/inbox', '/'],
    ['/fleet', '/running'],
    ['/docker', '/settings?tab=docker'],
    ['/projects/p2', '/projects/p2/tasks'],
    ['/projects/p2/board?ticket=t1', '/projects/p2/tasks?ticket=t1'],
    ['/projects/p2/roadmap', '/projects/p2/tasks?view=plan'],
    ['/projects/p2/outputs?run=r1', '/projects/p2/code?run=r1&view=builds'],
    ['/projects/p2/browser', '/projects/p2/code?view=browser'],
  ])('takes the old address %s to %s', async (old, now) => {
    await renderDom(createElement(App), { path: old });
    await waitFor(() => expect(at()).toBe(now));
  });

  it('waits for the open project before it moves a section of the old Overview', async () => {
    const choice = deferred<ActiveProjectPreference>();
    serverChoice = choice.promise;
    await renderDom(createElement(App), { path: '/?section=roadmap' });
    expect(at()).toBe('/?section=roadmap');
    choice.resolve({ activeProjectId: 'p2' });
    await waitFor(() => expect(at()).toBe('/projects/p2/tasks?view=plan'));
  });

  it('opens search with Ctrl+K and the run that waits longest with Alt+N', async () => {
    const { container } = await renderDom(createElement(App));
    await waitFor(() => expect(container.textContent).toContain('Needs an answer'));
    const key = (init: KeyboardEventInit) =>
      act(async () => void window.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, ...init })));
    const search = container.querySelector<HTMLDialogElement>('#command-palette')!;
    await key({ key: 'k', ctrlKey: true });
    expect(search.hasAttribute('open')).toBe(true);
    await key({ key: 'k', ctrlKey: true });
    expect(search.hasAttribute('open')).toBe(false);
    await key({ key: 'n', code: 'KeyN', altKey: true });
    await waitFor(() => expect(at()).toBe('/runs/r1'));
    await waitFor(() => expect(container.querySelector('h1')?.textContent).toBe('Needs an answer'));
  });

  it('opens the New task box with N, but not while typing', async () => {
    const { container } = await renderDom(createElement(App));
    await waitFor(() => expect(container.textContent).toContain('Needs an answer'));
    const press = (target: EventTarget) =>
      act(async () => void target.dispatchEvent(new KeyboardEvent('keydown', { key: 'n', bubbles: true })));
    const field = document.createElement('input');
    container.append(field);
    await press(field);
    expect(container.querySelector('#new-task-box')).toBeNull();
    await press(document.body);
    expect(container.querySelector('#new-task-box')).not.toBeNull();
  });

  it.each([
    { name: 'opens New task', projects: [alpha, beta], opens: '#new-task-box' },
    { name: 'opens the project wizard when there is none', projects: [], opens: '#wizard-title' },
  ])('N pressed before the projects are known waits for them, then $name', async ({ projects, opens }) => {
    const loading = deferred<typeof projects>();
    const routes = vi.mocked(api).getMockImplementation()!;
    vi.mocked(api).mockImplementation((path, ...rest) =>
      path === '/api/projects' ? loading.promise : routes(path, ...rest),
    );
    const { container } = await renderDom(createElement(App));
    const dialogs = () => container.querySelector('#new-task-box, #wizard-title');
    await act(
      async () => void document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'n', bubbles: true })),
    );
    expect(dialogs()).toBeNull();
    await act(async () => loading.resolve(projects));
    await waitFor(() => expect(dialogs()?.matches(opens)).toBe(true));
  });

  it('collapses the sidebar and brings it back', async () => {
    const { container } = await renderDom(createElement(App));
    await click(container.querySelector<HTMLButtonElement>('button[aria-label="Collapse sidebar"]')!);
    expect(container.querySelector('.workbench.sidebar-collapsed')).not.toBeNull();
    await click(container.querySelector<HTMLButtonElement>('button[aria-label="Expand sidebar"]')!);
    expect(container.querySelector('.workbench.sidebar-collapsed')).toBeNull();
  });
});

describe('the files of the shell and Home', () => {
  it('keeps the hidden labels of a long project list inside the sidebar', () => {
    // They are placed absolutely: without this, the ones out of view make the whole page scroll.
    const css = readFileSync(resolve(HERE, 'components/sidebar/sidebar.css'), 'utf8');
    expect(/^\.sidebar \{([^}]*)\}/m.exec(css)?.[1]).toMatch(/position: relative/);
  });

  it('keeps the hidden labels of a long chat inside its list, so its header stays in view', () => {
    const css = readFileSync(resolve(HERE, 'components/assistant/assistant.css'), 'utf8');
    expect(/^\.assistant-log \{([^}]*)\}/m.exec(css)?.[1]).toMatch(/position: relative/);
  });

  it.each([
    'components/sidebar/sidebar.css',
    'components/composer/composer.css',
    'components/command-palette.css',
    'components/home/home.css',
    'components/run/ask.css',
    'components/run/run-page.css',
    'components/run/run-browser.css',
    'components/run/run-parts.css',
    'components/markdown.css',
    'components/ui/modal.css',
    'components/ui/page-frame.css',
  ])('%s uses the colour tokens and no text under 0.8rem', (rel) => {
    const css = readFileSync(resolve(HERE, rel), 'utf8');
    expect(css).not.toMatch(/#[0-9a-fA-F]{3,8}\b/);
    expect(css).not.toMatch(/font-size:\s*[0-9.]+px/);
    for (const [, rem] of css.matchAll(/font-size:\s*([0-9.]+)rem/g))
      expect(Number(rem)).toBeGreaterThanOrEqual(0.8);
  });

  it.each([
    'App.tsx',
    'components/AppSidebar.tsx',
    'components/PhoneNav.tsx',
    'components/CommandPalette.tsx',
    'components/composer/NewTask.tsx',
    'components/composer/StartNotice.tsx',
    'components/composer/TaskOptions.tsx',
    'components/SystemLine.tsx',
    'components/home/HomeRow.tsx',
    'components/home/WatchPane.tsx',
    'components/run/AnswerBox.tsx',
    'components/run/AskPanel.tsx',
    'components/run/MessageBox.tsx',
    'components/run/RunActivity.tsx',
    'components/run/RunDock.tsx',
    'components/run/RunBrowserPanel.tsx',
    'components/run/RunEventTimeline.tsx',
    'components/run/RunFailureBanner.tsx',
    'components/run/TurnCard.tsx',
    'components/run/useRunMerge.tsx',
    'components/HoldRecovery.tsx',
    'components/RunOutcome.tsx',
    'components/TerminalView.tsx',
    'pages/HomePage.tsx',
    'pages/RunPage.tsx',
    'pages/TerminalPage.tsx',
    'pages/ProjectsPage.tsx',
    'pages/CodePage.tsx',
    'pages/TasksPage.tsx',
  ])('%s has no inline style and stays under 450 lines', (rel) => {
    const src = readFileSync(resolve(HERE, rel), 'utf8');
    expect(src).not.toContain('style={{');
    expect(src.split('\n').length).toBeLessThanOrEqual(450);
  });
});
