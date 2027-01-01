// @vitest-environment happy-dom
import type { DiffFile, Run, RunDiffSummary, RunFileDiff } from '@emberline/protocol';
import { act, createElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { api } from './api';
import type * as ApiModule from './api';
import { ChangesView } from './components/review/ChangesView';
import type { RunMerge } from './components/run/useRunMerge';
import {
  apiRoutes,
  cleanup,
  click,
  deferred,
  getButton,
  renderDom,
  settle,
  typeInto,
  waitFor,
} from './domRender';

vi.mock('./api', async (importOriginal) => ({
  ...(await importOriginal<typeof ApiModule>()),
  api: vi.fn(),
}));
vi.mock('./components/TerminalView', () => ({ TerminalView: () => null }));

/** A stand-in for Monaco that counts the editors and text models it makes and throws away. */
const fake = vi.hoisted(() => {
  const counts = { editors: 0, editorsDisposed: 0, models: 0, modelsDisposed: 0 };
  type Model = { value: string; getValue(): string; setValue(v: string): void; getLanguageId(): string };
  let shown: { original: Model; modified: Model } | null = null;
  const sub = { dispose: () => undefined };
  type Press = (event: unknown) => void;
  const mouse: { down: Press[]; up: Press[] } = { down: [], up: [] };
  let selected = false;
  const side = {
    onMouseDown: (press: Press) => (mouse.down.push(press), sub),
    onMouseUp: (press: Press) => (mouse.up.push(press), sub),
    getSelection: () => ({ isEmpty: () => !selected }),
    getModel: () => shown?.modified,
    onDidChangeCursorPosition: () => sub,
    onDidChangeConfiguration: () => sub,
    getRawOptions: () => ({}),
    updateOptions: () => undefined,
    createDecorationsCollection: () => ({ set: () => undefined }),
    revealLineInCenter: () => undefined,
    setPosition: () => undefined,
  };
  const monaco = {
    editor: {
      MouseTargetType: { GUTTER_GLYPH_MARGIN: 2, GUTTER_LINE_NUMBERS: 3, CONTENT_TEXT: 6 },
      setTheme: () => undefined,
      setModelLanguage: () => undefined,
      createModel(value: string, language: string) {
        counts.models += 1;
        const model = {
          value,
          getValue: () => model.value,
          setValue: (v: string) => {
            model.value = v;
          },
          getLanguageId: () => language,
          dispose: () => {
            counts.modelsDisposed += 1;
          },
        };
        return model;
      },
      createDiffEditor() {
        counts.editors += 1;
        return {
          setModel: (m: typeof shown) => {
            shown = m;
          },
          getModel: () => shown,
          getModifiedEditor: () => side,
          getOriginalEditor: () => side,
          updateOptions: () => undefined,
          dispose: () => {
            counts.editorsDisposed += 1;
          },
        };
      },
    },
  };
  return {
    counts,
    monaco,
    /** Presses on one line of the new version and lets go on another, maybe with text selected by it. */
    pull(from: number, to: number, { type = 6, selects = false } = {}) {
      const event = (lineNumber: number) => ({
        target: { type, position: { lineNumber } },
        event: { leftButton: true },
      });
      selected = false;
      mouse.down[0]?.(event(from));
      selected = selects;
      mouse.up[0]?.(event(to));
    },
    shownText: () => shown?.modified.getValue() ?? null,
    shownModel: () => shown?.modified ?? null,
    reset() {
      Object.assign(counts, { editors: 0, editorsDisposed: 0, models: 0, modelsDisposed: 0 });
      shown = null;
      Object.assign(mouse, { down: [], up: [] });
    },
  };
});
vi.mock('./monaco', () => ({
  loadMonaco: () => Promise.resolve(fake.monaco),
  monacoTheme: (mode: string) => mode,
  UNICODE_HIGHLIGHT: {},
}));

const run = {
  id: 'r1',
  projectId: 'p1',
  ticketId: null,
  title: 'Fix it',
  agent: 'claude',
  state: 'done',
  branch: 'emberline/run-r1',
  worktreePath: '/workspaces/shop/.worktrees/r1',
  endedAt: '2026-11-12T11:00:00.000Z',
  stateChangedAt: '2026-11-12T11:00:00.000Z',
  attention: null,
  status: { kind: 'ready', reason: 'finished' },
} as unknown as Run;
const merge = { busy: false } as RunMerge;

const PATHS = ['a.ts', 'b.ts', 'c.ts'];
const file = (path: string): DiffFile => ({
  path,
  oldPath: null,
  status: 'modified',
  additions: 1,
  deletions: 1,
  hash: `h-${path}`,
  staged: false,
  unstaged: false,
});
const summary: RunDiffSummary = {
  runId: 'r1',
  isGitRepo: true,
  branch: 'emberline/run-r1',
  baseBranch: 'main',
  headSha: 'abc',
  aheadCount: 1,
  clean: false,
  hasRemote: false,
  scope: 'branch',
  totalAdditions: 3,
  totalDeletions: 3,
  files: PATHS.map(file),
};
const fileDiff = (path: string): RunFileDiff => ({
  path,
  scope: 'branch',
  status: 'modified',
  binary: false,
  original: `old ${path}`,
  modified: `new ${path}`,
  patch: `-old ${path}\n+new ${path}`,
});

/** Diffs the test answers by hand (the request stays in flight until it does); the rest answer at once. */
let held: Map<string, ReturnType<typeof deferred<RunFileDiff>>>;
let fileRequests: string[];

beforeEach(() => {
  fake.reset();
  held = new Map();
  fileRequests = [];
  const routes: Record<string, () => unknown> = {
    'GET /api/runs/r1/diff?scope=branch': () => summary,
    'GET /api/runs/r1/review': () => ({ comments: [], viewed: [], blockingOpen: 0, carriedBlocking: null }),
    'GET /api/runs/r1/merge-check': () => ({
      runId: 'r1',
      state: 'ready',
      target: 'main',
      reasons: [],
      canForce: false,
      checks: [],
      undo: null,
      reviewedAt: null,
    }),
  };
  for (const path of PATHS) {
    routes[`GET /api/runs/r1/diff/file?path=${path}&scope=branch`] = () => {
      fileRequests.push(path);
      return held.get(path)?.promise ?? fileDiff(path);
    };
  }
  vi.mocked(api).mockImplementation(apiRoutes(routes));
});
afterEach(async () => {
  await cleanup();
  vi.mocked(api).mockReset();
});

const press = (key: string) =>
  act(async () => {
    window.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true }));
  });
const shownPath = () => document.querySelector('[data-testid="active-diff-path"]')?.textContent ?? null;
const pending = () => document.querySelector('.monaco-diff-pending') !== null;

async function openReview() {
  await renderDom(createElement(ChangesView, { run, merge }), { path: '/runs/r1?view=changes' });
  await waitFor(() => expect(document.querySelector('[data-monaco-ready="true"]')).not.toBeNull());
  expect(shownPath()).toBe('a.ts');
  expect(fake.shownText()).toBe('new a.ts');
}

describe('ChangesView: switching files keeps one Monaco diff editor', () => {
  it('j/k swap pooled models in the same editor instead of rebuilding it', async () => {
    await openReview();
    await press('j');
    await waitFor(() => expect(fake.shownText()).toBe('new b.ts'));
    const bModel = fake.shownModel();
    await press('j');
    await waitFor(() => expect(fake.shownText()).toBe('new c.ts'));
    await press('k');
    await waitFor(() => expect(fake.shownText()).toBe('new b.ts'));
    await press('k');
    await waitFor(() => expect(fake.shownText()).toBe('new a.ts'));

    expect(fake.counts).toEqual({ editors: 1, editorsDisposed: 0, models: 6, modelsDisposed: 0 });
    // The second visit to b.ts was served from the cache and its models from the pool.
    expect(fileRequests).toEqual(['a.ts', 'b.ts', 'c.ts']);
    await press('j');
    expect(fake.shownModel()).toBe(bModel);
    expect(fake.counts.models).toBe(6);
  });

  it('while the next diff loads, the last one stays on screen under a loading cover', async () => {
    await openReview();
    held.set('b.ts', deferred<RunFileDiff>());
    await press('j');
    await settle();
    expect(shownPath()).toBe('b.ts');
    expect(pending()).toBe(true);
    expect(document.body.textContent).not.toContain('Select a changed file');
    expect(fake.shownText()).toBe('new a.ts');

    await act(async () => held.get('b.ts')!.resolve(fileDiff('b.ts')));
    await waitFor(() => expect(fake.shownText()).toBe('new b.ts'));
    expect(pending()).toBe(false);
    expect(fake.counts.editors).toBe(1);
    expect(fake.counts.editorsDisposed).toBe(0);
  });
});

describe('ChangesView: reading again', () => {
  it('reads the open file again with the list', async () => {
    const view = await renderDom(createElement(ChangesView, { run, merge }), {
      path: '/runs/r1?view=changes',
    });
    await waitFor(() => expect(fake.shownText()).toBe('new a.ts'));
    held.set('a.ts', deferred<RunFileDiff>());
    await view.rerender(
      createElement(ChangesView, { run: { ...run, stateChangedAt: '2026-11-12T12:00:00.000Z' }, merge }),
    );
    await waitFor(() => expect(fileRequests).toEqual(['a.ts', 'a.ts']));
    await act(async () => held.get('a.ts')!.resolve({ ...fileDiff('a.ts'), modified: 'newer a.ts' }));
    await waitFor(() => expect(fake.shownText()).toBe('newer a.ts'));
  });

  it('says that the list could not be read, and tries again', async () => {
    const routes = vi.mocked(api).getMockImplementation()!;
    let broken = true;
    vi.mocked(api).mockImplementation((async (url: string, ...rest: []) => {
      if (broken && url.endsWith('/diff?scope=branch')) throw new Error('git is busy');
      return routes(url, ...rest);
    }) as typeof api);
    await renderDom(createElement(ChangesView, { run, merge }), { path: '/runs/r1?view=changes' });
    await waitFor(() => expect(document.body.textContent).toContain('git is busy'));
    expect(document.body.textContent).not.toContain('No file matches the filter.');
    broken = false;
    await click(getButton(/^(Retry|Try again)/));
    await waitFor(() => expect(fake.shownText()).toBe('new a.ts'));
    expect(document.body.textContent).not.toContain('git is busy');
  });
});

describe('ChangesView: what could not be read', () => {
  it('says why one file is missing, only at that file, and reads it again', async () => {
    held.set('b.ts', deferred<RunFileDiff>());
    await openReview();
    await press('j');
    await act(async () => held.get('b.ts')!.reject(new Error('git is busy')));
    await waitFor(() => expect(document.body.textContent).toContain('git is busy'));
    await press('j');
    await waitFor(() => expect(fake.shownText()).toBe('new c.ts'));
    expect(document.body.textContent).not.toContain('git is busy');
    held.set('b.ts', deferred<RunFileDiff>());
    await press('k');
    await act(async () => held.get('b.ts')!.reject(new Error('git is busy')));
    await waitFor(() => expect(document.body.textContent).toContain('git is busy'));
    held.delete('b.ts');
    await click(getButton('Retry'));
    await waitFor(() => expect(fake.shownText()).toBe('new b.ts'));
    expect(document.body.textContent).not.toContain('git is busy');
  });

  it('does not show comments it could not load as none', async () => {
    const routes = vi.mocked(api).getMockImplementation()!;
    let broken = true;
    vi.mocked(api).mockImplementation((async (url: string, ...rest: []) => {
      if (broken && url.endsWith('/review')) throw new Error('the server is busy');
      return routes(url, ...rest);
    }) as typeof api);
    await renderDom(createElement(ChangesView, { run, merge }), { path: '/runs/r1?view=changes' });
    await waitFor(() => expect(document.body.textContent).toContain('Could not load the comments'));
    broken = false;
    await click(getButton('Retry'));
    await waitFor(() => expect(document.body.textContent).not.toContain('Could not load the comments'));
  });
});

describe('ChangesView: the mouse on a line', () => {
  const composer = () => document.querySelector('.diff-pane textarea');

  it('selects text without starting a comment', async () => {
    await openReview();
    await act(async () => fake.pull(1, 1, { selects: true }));
    await act(async () => fake.pull(1, 3, { selects: true }));
    await settle(400);
    expect(composer()).toBeNull();
  });

  it('starts a comment with a click on the text, and at once with one beside it', async () => {
    await openReview();
    await act(async () => fake.pull(1, 1));
    expect(composer()).toBeNull();
    await waitFor(() => expect(composer()).not.toBeNull());
    await cleanup();
    localStorage.clear();
    fake.reset();
    await openReview();
    await act(async () => fake.pull(1, 1, { type: 3 }));
    expect(composer()).not.toBeNull();
  });
});

describe('ChangesView: a new file', () => {
  it('ends in the empty line that its missing version is, so that line does not count as changed', async () => {
    await openReview();
    held.set('b.ts', deferred<RunFileDiff>());
    await press('j');
    await act(async () => held.get('b.ts')!.resolve({ ...fileDiff('b.ts'), original: '' }));
    await waitFor(() => expect(fake.shownText()).toBe('new b.ts\n'));
  });
});

describe('ChangesView: a late diff for a file already left', () => {
  it('A → B (slow) → back to A: B arriving afterwards does not replace A', async () => {
    await openReview();
    held.set('b.ts', deferred<RunFileDiff>());
    await press('j');
    await settle();
    expect(shownPath()).toBe('b.ts');
    await press('k');
    expect(shownPath()).toBe('a.ts');
    expect(pending()).toBe(false);

    await act(async () => held.get('b.ts')!.resolve(fileDiff('b.ts')));
    await settle();
    expect(shownPath()).toBe('a.ts');
    expect(fake.shownText()).toBe('new a.ts');
    expect(pending()).toBe(false);
    expect(document.querySelector('.monaco-diff-shell')?.hasAttribute('hidden')).toBe(false);
    expect(
      document.querySelector('[data-file-path][aria-selected="true"]')?.getAttribute('data-file-path'),
    ).toBe('a.ts');
  });
});

describe('ChangesView: j/k after typing a filter', () => {
  it('moves through the files the filter shows, not the list before it', async () => {
    // The filter appears once there are enough files to need one.
    summary.files = [...PATHS, 'd1.ts', 'd2.ts', 'd3.ts', 'd4.ts', 'd5.ts'].map(file);
    await openReview();
    const filter = document.querySelector<HTMLInputElement>('input[aria-label="Filter changed files"]')!;
    await typeInto(filter, 'c');
    expect(
      [...document.querySelectorAll('[data-file-path]')].map((el) => el.getAttribute('data-file-path')),
    ).toEqual(['c.ts']);
    await press('j');
    expect(shownPath()).toBe('c.ts');
  });
});
