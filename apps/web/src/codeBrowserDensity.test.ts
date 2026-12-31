// @vitest-environment happy-dom
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import type {
  BrowserActionBody,
  BrowserViewportSnapshot,
  Project,
  ProjectStatusSummary,
  WorkspaceDemoTarget,
  WorkspaceFileContentResponse,
  WorkspaceFileListResponse,
} from '@emberline/protocol';
import { act, createElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { api } from './api';
import type * as ApiModule from './api';
import { apiRoutes, cleanup, click, getButton, queryButton, renderDom, typeInto, waitFor } from './domRender';
import { NewTaskContext, type TaskPreset } from './newTask';
import { testRun } from './testRun';
import { CodeExplorerPage } from './pages/CodeExplorerPage';
import { BrowserView } from './components/code/BrowserView';
import { visibleWordCount } from './uxDensity';

vi.mock('./api', async (importOriginal) => ({
  ...(await importOriginal<typeof ApiModule>()),
  api: vi.fn(),
}));
vi.mock('./components/MonacoEditor', () => ({
  MonacoEditor: ({
    value,
    readOnly,
    onChange,
  }: {
    value: string;
    readOnly?: boolean;
    onChange: (next: string) => void;
  }) =>
    createElement('textarea', {
      'aria-label': 'Code editor',
      readOnly,
      value,
      onChange: (e: Event) => onChange((e.target as HTMLTextAreaElement).value),
    }),
}));
vi.mock('./monaco', () => ({ monacoTheme: () => 'vs' }));

const HERE = dirname(fileURLToPath(import.meta.url));

/** 0.9.3 default-view word counts measured before the M6 redesign (AC-6.5: <= 75% budget). */
export const LIVE_BROWSER_093_BASELINE_WORDS = 136;
export const LIVE_BROWSER_WORD_BUDGET = Math.floor(LIVE_BROWSER_093_BASELINE_WORDS * 0.75);

export const CODE_EXPLORER_093_BASELINE_WORDS = 53;
export const CODE_EXPLORER_WORD_BUDGET = Math.floor(CODE_EXPLORER_093_BASELINE_WORDS * 0.75);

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

const idleSnapshot: BrowserViewportSnapshot = {
  available: true,
  source: 'cdp_live',
  targetUrl: 'http://localhost:5173',
  pageTitle: 'Emberline',
  activeTabId: 'tab-1',
  tabs: [{ id: 'tab-1', title: 'Emberline', url: 'http://localhost:5173', active: true }],
  consoleLogs: [],
  agentActions: [],
  agentActive: false,
  playtestActive: false,
  imageDataUrl: null,
  capturedAt: '2026-11-12T00:00:00.000Z',
  message: null,
};

function makeDemoTarget(overrides: Partial<WorkspaceDemoTarget>): WorkspaceDemoTarget {
  return {
    id: 'main',
    kind: 'main',
    label: 'Main Workspace (main)',
    ticketKey: null,
    ticketTitle: null,
    persona: null,
    runStatus: null,
    branch: 'main',
    workspacePath: '/workspaces/emberline',
    exists: true,
    fileCount: 10,
    topFiles: ['PROJECT.md'],
    hasPackageJson: true,
    hasBuildScript: true,
    demoEntryRelPath: null,
    demoUrl: null,
    updatedAt: '2026-11-12T00:00:00.000Z',
    demoBuild: null,
    demoStale: false,
    rebuilding: false,
    ...overrides,
  };
}

const statusSummary: ProjectStatusSummary = {
  projectId: 'p1',
  workspaceRoot: '/workspaces/emberline',
  hostBindHint: './workspaces/emberline',
  ticketCounts: { total: 0, backlog: 0, ready: 0, in_progress: 0, review: 0, done: 0 },
  completionPercent: 0,
  activeRunCount: 0,
  autoChainActive: false,
  targets: [
    makeDemoTarget({ id: 'main', kind: 'main', label: 'Main Workspace (main)' }),
    makeDemoTarget({ id: 'r1', kind: 'worktree', label: 'Worktree · EMB-49' }),
  ],
};

const emptyFileList: WorkspaceFileListResponse = {
  targetId: 'main',
  workspacePath: '/workspaces/emberline',
  entries: [],
};

beforeEach(() => {
  localStorage.clear();
});

afterEach(async () => {
  await cleanup();
  vi.mocked(api).mockReset();
});

describe('AC-6.5 word density budgets for Live browser and Code explorer', () => {
  it('keeps the Live browser idle session at or under 75% of its 0.9.3 word count', async () => {
    vi.mocked(api).mockImplementation(
      apiRoutes({
        'GET /api/projects': () => [project],
        'GET /api/projects/p1/status': () => statusSummary,
        'GET /api/system': () => ({ apiVersion: '1', ptyd: 'connected', docker: { available: true } }),
        'GET /api/projects/p1/browser-viewport?targetId=main': () => idleSnapshot,
      }),
    );

    const { container } = await renderDom(createElement(BrowserView, { projectId: 'p1' }), {
      path: '/projects/p1/browser',
    });
    await waitFor(() => expect(container.textContent).toContain('No browser frame available yet.'));

    const words = visibleWordCount(container);
    expect(words).toBeGreaterThan(0);
    expect(words).toBeLessThanOrEqual(LIVE_BROWSER_WORD_BUDGET);

    const h1s = container.querySelectorAll('h1');
    expect(h1s).toHaveLength(1);
    expect(h1s[0]?.textContent).toBe('Browser');
    expect(container.textContent).toContain('Emberline');
    expect(container.textContent).toContain('A Chromium in the runner that agents and you share');

    const primaries = container.querySelectorAll('.btn-primary');
    expect(primaries).toHaveLength(1);
    expect(primaries[0]?.textContent?.trim()).toBe('Go');

    await click(container.querySelector<HTMLButtonElement>('button[aria-label="About live browser"]')!);
    expect(container.querySelector('[role="dialog"]')?.textContent).toContain('Playwright MCP');
  });

  it('keeps the Code explorer (no file open) at or under 75% of its 0.9.3 word count', async () => {
    vi.mocked(api).mockImplementation(
      apiRoutes({
        'GET /api/projects': () => [project],
        'GET /api/runs': () => [],
        'GET /api/projects/p1/files?targetId=main': () => emptyFileList,
      }),
    );

    const { container } = await renderDom(createElement(CodeExplorerPage, { projectId: 'p1' }), {
      path: '/projects/p1/code',
    });
    await waitFor(() => expect(container.textContent).toContain('No matching files in workspace.'));

    const words = visibleWordCount(container);
    expect(words).toBeGreaterThan(0);
    expect(words).toBeLessThanOrEqual(CODE_EXPLORER_WORD_BUDGET);

    const h1s = container.querySelectorAll('h1');
    expect(h1s).toHaveLength(1);
    expect(h1s[0]?.textContent).toBe('Code');
    expect(container.textContent).toContain('Files (0)');
    expect(container.textContent).toContain('Select a file from the tree to view or edit.');

    await click(container.querySelector<HTMLButtonElement>('button[aria-label="About workspace"]')!);
    expect(container.querySelector('[role="dialog"]')?.textContent).toContain('/workspaces/emberline');
  });
});

describe('LiveBrowserStudio interactions and progressive disclosure', () => {
  it('supports navigation, following the agent, device resize, console error auto-open, and key input', async () => {
    const actions: BrowserActionBody[] = [];
    const dispatched: unknown[] = [];

    const activeSnapshot: BrowserViewportSnapshot = {
      ...idleSnapshot,
      canFollow: true,
      following: false,
      tabs: [
        { id: 'tab-1', title: 'Emberline', url: 'http://localhost:5173', active: true },
        { id: 'tab-2', title: 'Docs', url: 'http://localhost:5173/docs', active: false },
      ],
      consoleLogs: [
        { level: 'error', text: 'Uncaught TypeError: boom', timestamp: '2026-11-12T00:01:00.000Z' },
      ],
    };

    vi.mocked(api).mockImplementation(
      apiRoutes({
        'GET /api/projects': () => [project],
        'GET /api/projects/p1/status': () => statusSummary,
        'GET /api/system': () => ({ apiVersion: '1', ptyd: 'connected', docker: { available: true } }),
        'GET /api/projects/p1/browser-viewport?targetId=main': () => activeSnapshot,
        'POST /api/projects/p1/browser-action': (body) => {
          const act = body as BrowserActionBody;
          actions.push(act);
          return {
            ...activeSnapshot,
            targetUrl: act.url ?? activeSnapshot.targetUrl,
            following: act.action === 'follow_agent' ? true : activeSnapshot.following,
          };
        },
      }),
    );

    const { container } = await renderDom(
      createElement(
        NewTaskContext.Provider,
        { value: (preset) => dispatched.push(preset) },
        createElement(BrowserView, { projectId: 'p1' }),
      ),
      { path: '/projects/p1/browser' },
    );

    // Console error auto-opens the Console panel so errors are never hidden.
    await waitFor(() => expect(container.textContent).toContain('Uncaught TypeError: boom'));
    await click(getButton('Fix error', container));
    expect(dispatched).toMatchObject([
      { projectId: 'p1', text: expect.stringContaining('Uncaught TypeError: boom') },
    ]);

    // FollowingNote is visible and triggers follow_agent.
    await click(getButton('Follow it', container));
    expect(actions.some((a) => a.action === 'follow_agent')).toBe(true);

    // Toolbar navigation buttons.
    await click(container.querySelector<HTMLButtonElement>('button[aria-label="Back"]')!);
    await click(container.querySelector<HTMLButtonElement>('button[aria-label="Forward"]')!);
    await click(container.querySelector<HTMLButtonElement>('button[aria-label="Reload current tab"]')!);
    expect(actions.map((a) => a.action)).toEqual(
      expect.arrayContaining(['follow_agent', 'back', 'forward', 'reload']),
    );

    const addressInput = container.querySelector<HTMLInputElement>(
      'input[aria-label="Address as the runner\'s browser sees it"]',
    )!;
    await typeInto(addressInput, 'http://localhost:5173/settings');
    await click(getButton('Go', container));
    expect(actions).toContainEqual(
      expect.objectContaining({ action: 'navigate', url: 'http://localhost:5173/settings' }),
    );

    // More menu: device resize & screenshot.
    await click(container.querySelector<HTMLButtonElement>('button[aria-label="Browser tools"]')!);
    const phoneItem = [...container.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((el) =>
      el.textContent?.includes('Resize phone'),
    )!;
    await click(phoneItem);
    expect(actions).toContainEqual(expect.objectContaining({ action: 'resize', device: 'mobile' }));

    // Full screen: Escape leaves it.
    await click(container.querySelector<HTMLButtonElement>('button[aria-label="Browser tools"]')!);
    const items = [...container.querySelectorAll<HTMLElement>('[role="menuitem"]')];
    await click(items.find((el) => el.textContent === 'Enter fullscreen')!);
    expect(container.querySelector('[role="dialog"][aria-modal="true"]')).not.toBeNull();
    await act(async () => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', cancelable: true }));
    });
    expect(container.querySelector('[role="dialog"]')).toBeNull();

    // Send keys disclosure.
    await click(getButton('Send keys', container));
    const typeInput = container.querySelector<HTMLInputElement>(
      'input[aria-label="Text to type into browser"]',
    )!;
    await typeInto(typeInput, 'hello');
    await click(getButton('Send text', container));
    expect(actions).toContainEqual(expect.objectContaining({ action: 'type', text: 'hello', submit: false }));

    await click(getButton('Esc', container));
    await click(getButton('Del', container));
    await click(getButton('Ctrl', container));
    expect(getButton('Ctrl', container).getAttribute('aria-pressed')).toBe('true');
    await click(getButton('a', container));
    expect(getButton('Ctrl', container).getAttribute('aria-pressed')).toBe('false');
    await click(getButton('Shift', container));
    await click(getButton('!', container));
    const presses = () => actions.flatMap((a) => (a.action === 'key' ? (a.keys ?? []) : []));
    await waitFor(() =>
      expect(presses()).toEqual([
        { key: 'Escape' },
        { key: 'Delete' },
        { key: 'a', ctrl: true },
        { key: '1', shift: true },
      ]),
    );
  });

  it('takes an address error away once another address is opened', async () => {
    vi.mocked(api).mockImplementation(
      apiRoutes({
        'GET /api/projects': () => [project],
        'GET /api/projects/p1/status': () => statusSummary,
        'GET /api/system': () => ({ apiVersion: '1', ptyd: 'connected', docker: { available: true } }),
        'GET /api/projects/p1/browser-viewport?targetId=main': () => idleSnapshot,
        'POST /api/projects/p1/browser-action': (body) => {
          const { url } = body as BrowserActionBody;
          if (url?.startsWith('file:')) throw new Error('only http(s) addresses');
          return { ...idleSnapshot, targetUrl: url };
        },
      }),
    );
    const { container } = await renderDom(createElement(BrowserView, { projectId: 'p1' }), {
      path: '/projects/p1/browser',
    });
    const address = 'input[aria-label="Address as the runner\'s browser sees it"]';
    await waitFor(() => expect(container.querySelector(address)).toBeTruthy());
    const open = async (url: string) => {
      await typeInto(container.querySelector<HTMLInputElement>(address)!, url);
      await click(getButton('Go', container));
    };
    await open('file:///etc/hosts');
    await waitFor(() => expect(container.textContent).toContain('only http(s) addresses'));
    await open('http://localhost:5173/settings');
    await waitFor(() => expect(container.textContent).not.toContain('only http(s) addresses'));
  });

  it('sends keys tapped while the browser is still busy together, in their order', async () => {
    sessionStorage.clear();
    const sent: BrowserActionBody[] = [];
    let answerFirst = () => {};
    const first = new Promise<void>((resolve) => (answerFirst = resolve));
    vi.mocked(api).mockImplementation(
      apiRoutes({
        'GET /api/projects': () => [project],
        'GET /api/projects/p1/status': () => statusSummary,
        'GET /api/system': () => ({ apiVersion: '1', ptyd: 'connected', docker: { available: true } }),
        'GET /api/projects/p1/browser-viewport?targetId=main': () => idleSnapshot,
        'POST /api/projects/p1/browser-action': async (body) => {
          sent.push(body as BrowserActionBody);
          if (sent.length === 1) await first;
          return idleSnapshot;
        },
      }),
    );
    const { container } = await renderDom(createElement(BrowserView, { projectId: 'p1' }), {
      path: '/projects/p1/browser',
    });
    await waitFor(() => expect(queryButton('Send keys', container)).toBeTruthy());
    await click(getButton('Send keys', container));
    for (const key of ['Del', 'h', 'i', 'Del']) await click(getButton(key, container));
    expect(sent.map((a) => a.keys)).toEqual([[{ key: 'Delete' }]]);
    await act(async () => answerFirst());
    await waitFor(() =>
      expect(sent.map((a) => a.keys)).toEqual([
        [{ key: 'Delete' }],
        [{ key: 'h' }, { key: 'i' }, { key: 'Delete' }],
      ]),
    );
  });
});

describe('LiveBrowserStudio clicks and the QA check', () => {
  it('sends a click in screenshot pixels, stays here when a QA check starts and says what it does', async () => {
    sessionStorage.clear();
    const actions: BrowserActionBody[] = [];
    let preset: TaskPreset | undefined;
    const snapshot: BrowserViewportSnapshot = { ...idleSnapshot, imageDataUrl: 'data:image/png;base64,AA==' };
    vi.mocked(api).mockImplementation(
      apiRoutes({
        'GET /api/projects': () => [project],
        'GET /api/projects/p1/status': () => statusSummary,
        'GET /api/system': () => ({ apiVersion: '1', ptyd: 'connected', docker: { available: true } }),
        'GET /api/projects/p1/preview': () => ({ status: 'running', kind: 'compose', port: 4348 }),
        'GET /api/projects/p1/browser-url?target=main': () => ({
          url: 'http://docker:4348/',
          kind: 'compose',
        }),
        'GET /api/projects/p1/browser-viewport?targetId=main': () => snapshot,
        'GET /api/runs': () => [],
        'GET /api/runs/r7': () => testRun('r7'),
        'GET /api/runs/r7/browser': () => ({
          shown: true,
          mode: 'not_opened',
          steps: 0,
          recent: [],
          result: null,
        }),
        'POST /api/projects/p1/browser-action': (body) => {
          actions.push(body as BrowserActionBody);
          return snapshot;
        },
      }),
    );
    const { container } = await renderDom(
      createElement(
        NewTaskContext.Provider,
        { value: (p) => (preset = p) },
        createElement(BrowserView, { projectId: 'p1' }),
      ),
      { path: '/projects/p1/browser' },
    );
    await waitFor(() => expect(container.querySelector('.live-browser-canvas-img')).not.toBeNull());
    const image = container.querySelector<HTMLImageElement>('.live-browser-canvas-img')!;
    Object.defineProperties(image, { naturalWidth: { value: 1280 }, naturalHeight: { value: 631 } });
    image.getBoundingClientRect = () => ({ left: 0, top: 0, width: 640, height: 315.5 }) as DOMRect;
    await act(async () =>
      image.dispatchEvent(new MouseEvent('click', { bubbles: true, clientX: 100, clientY: 200 })),
    );
    expect(actions).toContainEqual(expect.objectContaining({ action: 'click', x: 200, y: 400 }));

    await click(container.querySelector<HTMLButtonElement>('button[aria-label="Browser tools"]')!);
    const qa = [...container.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((el) =>
      el.textContent?.includes('Run QA check'),
    )!;
    await click(qa);
    expect(actions.at(-1)).toMatchObject({ action: 'navigate' });
    await waitFor(() => expect(preset?.persona).toBe('qa'));
    await act(async () => preset!.onStarted!(testRun('r7')));
    await waitFor(() => expect(container.textContent).toContain('Not in the browser yet'));
    expect(actions.at(-1)).toMatchObject({ action: 'follow_agent' });
    expect(container.querySelector('a[href="/runs/r7"]')).not.toBeNull();
  });
});

describe('CodeExplorerPage editing, saving and unsaved-change handling', () => {
  it('opens preferred file, tracks unsaved changes with Discard and Save, and asks an agent about the file', async () => {
    const savedBodies: unknown[] = [];
    const agentRequests: unknown[] = [];

    const fileList: WorkspaceFileListResponse = {
      targetId: 'main',
      workspacePath: '/workspaces/emberline',
      entries: [
        { name: 'src', path: 'src', kind: 'directory', sizeBytes: 0, mtime: '2026-11-12T00:00:00.000Z' },
        {
          name: 'App.tsx',
          path: 'src/App.tsx',
          kind: 'file',
          sizeBytes: 42,
          mtime: '2026-11-12T00:00:00.000Z',
        },
        {
          name: 'logo.png',
          path: 'src/logo.png',
          kind: 'file',
          sizeBytes: 2048,
          mtime: '2026-11-12T00:00:00.000Z',
        },
      ],
    };

    vi.mocked(api).mockImplementation(
      apiRoutes({
        'GET /api/projects': () => [project],
        'GET /api/runs': () => [],
        'GET /api/projects/p1/files?targetId=main': () => fileList,
        'GET /api/projects/p1/files/content?targetId=main&path=src%2FApp.tsx':
          (): WorkspaceFileContentResponse => ({
            targetId: 'main',
            path: 'src/App.tsx',
            content: 'export const x = 1;\n',
            binary: false,
            sizeBytes: 20,
          }),
        'PUT /api/projects/p1/files/content': (body): WorkspaceFileContentResponse => {
          savedBodies.push(body);
          const payload = body as { path: string; content: string };
          return {
            targetId: 'main',
            path: payload.path,
            content: payload.content,
            binary: false,
            sizeBytes: payload.content.length,
          };
        },
      }),
    );

    const { container } = await renderDom(
      createElement(
        NewTaskContext.Provider,
        { value: (preset) => agentRequests.push(preset) },
        createElement(CodeExplorerPage, { projectId: 'p1' }),
      ),
      { path: '/projects/p1/code' },
    );

    await waitFor(() => expect(container.querySelector('textarea[aria-label="Code editor"]')).not.toBeNull());
    expect(container.textContent).toContain('Files (2)');

    // Save is the single primary button on the view.
    const primaries = container.querySelectorAll('.btn-primary');
    expect(primaries).toHaveLength(1);
    expect(primaries[0]?.textContent?.trim()).toBe('Save');
    expect((primaries[0] as HTMLButtonElement).disabled).toBe(true);

    const editor = container.querySelector<HTMLTextAreaElement>('textarea[aria-label="Code editor"]')!;
    await typeInto(editor, 'export const x = 2;\n');
    expect(container.textContent).toContain('Unsaved changes');
    expect((getButton('Save', container) as HTMLButtonElement).disabled).toBe(false);

    const beforeUnloadDirty = new Event('beforeunload', { cancelable: true });
    window.dispatchEvent(beforeUnloadDirty);
    expect(beforeUnloadDirty.defaultPrevented).toBe(true);

    // Discard reverts to saved content.
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);
    await click(getButton('Discard', container));
    expect(queryButton('Discard', container)).not.toBeNull();
    confirm.mockReturnValue(true);
    await click(getButton('Discard', container));
    confirm.mockRestore();
    expect(editor.value).toBe('export const x = 1;\n');
    expect(queryButton('Discard', container)).toBeNull();

    // Edit again and Save.
    await typeInto(editor, 'export const x = 3;\n');
    await click(getButton('Save', container));
    await waitFor(() => expect(savedBodies).toHaveLength(1));
    expect(savedBodies[0]).toEqual({
      targetId: 'main',
      path: 'src/App.tsx',
      content: 'export const x = 3;\n',
    });
    await waitFor(() => expect(container.textContent).toContain('Saved src/App.tsx'));

    await click(getButton('Ask an agent about this file', container));
    expect(agentRequests).toEqual([{ projectId: 'p1', text: 'Change `src/App.tsx`: ' }]);
  });

  it('switches a Markdown file between code and a safe preview, keeping unsaved edits', async () => {
    const contents: Record<string, string> = {
      'PROJECT.md': '---\nname: shop\n---\n# Shop\n\nSells **things**.\n',
      'notes.md': '# Notes\n',
      'app.ts': 'export {};\n',
    };
    const fileRoutes = Object.fromEntries(
      Object.entries(contents).map(([path, content]) => [
        `GET /api/projects/p1/files/content?targetId=main&path=${path}`,
        (): WorkspaceFileContentResponse => ({
          targetId: 'main',
          path,
          content,
          binary: false,
          sizeBytes: content.length,
        }),
      ]),
    );
    const saved: unknown[] = [];
    vi.mocked(api).mockImplementation(
      apiRoutes({
        'GET /api/projects': () => [project],
        'GET /api/runs': () => [],
        'GET /api/projects/p1/files?targetId=main': (): WorkspaceFileListResponse => ({
          ...emptyFileList,
          entries: Object.entries(contents).map(([path, content]) => ({
            name: path,
            path,
            kind: 'file',
            sizeBytes: content.length,
            mtime: '2026-11-12T00:00:00.000Z',
          })),
        }),
        ...fileRoutes,
        'PUT /api/projects/p1/files/content': (body) => {
          saved.push(body);
          return { ...(body as object), binary: false, sizeBytes: 1 };
        },
      }),
    );
    const { container } = await renderDom(createElement(CodeExplorerPage, { projectId: 'p1' }), {
      path: '/projects/p1/code',
    });
    const editor = () => container.querySelector<HTMLTextAreaElement>('textarea[aria-label="Code editor"]')!;
    const preview = () => container.querySelector<HTMLElement>('.code-stage-preview');
    const openFile = (path: string) =>
      click([...container.querySelectorAll('.code-tree-row')].find((r) => r.textContent?.includes(path))!);

    // Code comes first.
    await waitFor(() => expect(editor()?.value).toBe(contents['PROJECT.md']));
    expect(preview()).toBeNull();
    const first = editor();
    const edited = '# Shop\n\nSells **books**. <img src=x onerror="alert(1)"><script>alert(1)</script>\n';

    await click(getButton('Preview', container));
    expect(preview()?.querySelector('pre')?.textContent).toBe('name: shop');
    expect(preview()?.querySelector('strong')?.textContent).toBe('things');
    expect(container.querySelector('.code-stage-editor-wrap')?.hasAttribute('hidden')).toBe(true);
    expect(getButton('Preview', container).getAttribute('aria-checked')).toBe('true');

    // An unsaved edit shows in the preview, runs nothing, and is still there in the same editor.
    await click(getButton('Code', container));
    await typeInto(editor(), edited);
    await click(getButton('Preview', container));
    expect(preview()?.querySelector('strong')?.textContent).toBe('books');
    expect(preview()?.querySelector('img, script')).toBeNull();
    expect(preview()?.textContent).toContain('<script>alert(1)</script>');
    expect(container.textContent).toContain('Unsaved changes');
    await click(getButton('Code', container));
    expect(editor()).toBe(first);
    expect(editor().value).toBe(edited);

    // The choice holds for the next Markdown file; other files have only code.
    await click(getButton('Preview', container));
    await openFile('notes.md');
    await waitFor(() => expect(preview()?.textContent).toBe('Notes'));
    await openFile('app.ts');
    await waitFor(() => expect(editor()?.value).toBe(contents['app.ts']));
    expect(preview()).toBeNull();
    expect(queryButton('Preview', container)).toBeNull();

    // It can be saved from the preview.
    await openFile('PROJECT.md');
    expect(preview()?.textContent).toContain('books');
    await click(getButton('Save', container));
    await waitFor(() => expect(saved).toEqual([{ targetId: 'main', path: 'PROJECT.md', content: edited }]));
  });

  it('enforces token-only colours and >= 0.8rem font sizes in live-browser.css and code-explorer.css', () => {
    for (const rel of [
      'components/liveBrowser/live-browser.css',
      'components/codeExplorer/code-explorer.css',
    ]) {
      const css = readFileSync(resolve(HERE, rel), 'utf8');
      expect(css).not.toMatch(/#[0-9a-fA-F]{3,8}\b/);
      const fontSizes = [...css.matchAll(/font-size:\s*([0-9.]+)rem/g)].map((m) => Number(m[1]));
      for (const rem of fontSizes) {
        expect(rem).toBeGreaterThanOrEqual(0.8);
      }
      expect(css).not.toMatch(/font-size:\s*[0-9.]+px/);
    }
  });
});
