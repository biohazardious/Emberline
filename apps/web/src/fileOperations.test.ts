// @vitest-environment happy-dom
import type {
  WorkspaceFileEntry,
  WorkspaceFileOperation,
  WorkspaceFileOperationResponse,
} from '@emberline/protocol';
import { act, createElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { api, ApiRequestError } from './api';
import type * as ApiModule from './api';
import { keepCodeDrafts } from './codeDrafts';
import { apiRoutes, cleanup, click, getButton, queryButton, renderDom, typeInto, waitFor } from './domRender';
import { pathAfter, rangeBetween, targetFolders, topmost } from './fileSelection';
import { CodeExplorerPage } from './pages/CodeExplorerPage';
import { installDialog, testProject, testRun } from './testRun';

vi.mock('./api', async (importOriginal) => ({
  ...(await importOriginal<typeof ApiModule>()),
  api: vi.fn(),
}));
vi.mock('./components/MonacoEditor', () => ({
  MonacoEditor: ({
    value,
    place,
    onChange,
  }: {
    value: string;
    place?: { line: number };
    onChange: (next: string) => void;
  }) =>
    createElement('textarea', {
      'aria-label': 'Code editor',
      'data-line': place?.line,
      value,
      onChange: (e: Event) => onChange((e.target as HTMLTextAreaElement).value),
    }),
}));
vi.mock('./monaco', () => ({ monacoTheme: () => 'vs' }));

const entry = (path: string, kind: 'file' | 'directory' = 'file'): WorkspaceFileEntry => ({
  path,
  name: path.split('/').at(-1)!,
  kind,
  sizeBytes: 10,
  mtime: '2026-12-01T00:00:00.000Z',
});
const START = [
  entry('.emberline', 'directory'),
  entry('.emberline/worktree.yml'),
  entry('docs', 'directory'),
  entry('src', 'directory'),
  entry('src/lib', 'directory'),
  entry('a.md'),
  entry('b.md'),
  entry('c.md'),
];
const answer = (patch: Partial<WorkspaceFileOperationResponse>): WorkspaceFileOperationResponse => ({
  targetId: 'main',
  changes: [],
  conflicts: [],
  left: [],
  undoId: 'u1',
  ...patch,
});

let entries: WorkspaceFileEntry[];
let sent: WorkspaceFileOperation[];
let undone: unknown[];
let respond: (operation: WorkspaceFileOperation) => WorkspaceFileOperationResponse;
let working: boolean;
let saved: string[];
let saveFails: boolean;
/** How the server answers a save that says which version it was made from. */
let refuses: string | null;
let uploads: string[];
let uploadedTo: string[];
/** Files load only once this is over. */
let loadsAfter: Promise<void> | null;

beforeEach(() => {
  installDialog();
  entries = START;
  sent = [];
  undone = [];
  working = false;
  saved = [];
  saveFails = false;
  respond = () => answer({});
  localStorage.clear();
  const contentOf = (path: string) => ({
    targetId: 'main',
    path,
    content: path,
    binary: false,
    sizeBytes: 10,
    version: 'v1',
  });
  refuses = null;
  uploads = [];
  uploadedTo = [];
  loadsAfter = null;
  vi.mocked(api).mockImplementation(
    apiRoutes({
      'GET /api/projects': () => [testProject('p1', 'Alpha')],
      'GET /api/runs': () =>
        working ? [testRun('r1', { worktreePath: '/workspaces/alpha', status: { kind: 'working' } })] : [],
      'GET /api/projects/p1/files?targetId=main': () => ({
        targetId: 'main',
        workspacePath: '/workspaces/alpha',
        entries,
      }),
      ...Object.fromEntries(
        ['a.md', 'b.md', 'c.md', 'docs/a.md', 'docs/new.md'].map((path) => [
          `GET /api/projects/p1/files/content?targetId=main&path=${encodeURIComponent(path)}`,
          () => (loadsAfter ? loadsAfter.then(() => contentOf(path)) : contentOf(path)),
        ]),
      ),
      'PUT /api/projects/p1/files/content': (body) => {
        const { path, content, version } = body as { path: string; content: string; version?: string };
        if (saveFails) throw new Error('The disk is full');
        if (refuses && version) throw new ApiRequestError(409, refuses, 'It was changed');
        saved.push(`${path}: ${content}`);
        return { ...contentOf(path), content, version: 'v2' };
      },
      'POST /api/projects/p1/files/upload': (body) => {
        const { files, onConflict } = body as { files: { path: string }[]; onConflict: string };
        uploads.push(onConflict);
        const paths = files.map((file) => file.path);
        uploadedTo.push(...paths);
        return onConflict === 'ask'
          ? { targetId: 'main', uploadedPaths: [], conflicts: paths }
          : { targetId: 'main', uploadedPaths: paths, conflicts: [] };
      },
      'POST /api/projects/p1/files/operations': (body) => {
        const { operation } = body as { operation: WorkspaceFileOperation };
        sent.push(operation);
        return respond(operation);
      },
      'POST /api/projects/p1/files/operations/undo': (body) => {
        undone.push(body);
        entries = START;
        return answer({ changes: [{ from: null, to: 'a.md' }], undoId: null });
      },
    }),
  );
});
afterEach(async () => {
  await cleanup();
  keepCodeDrafts('p1', 'main', []);
  vi.mocked(api).mockReset();
});

const row = (path: string) => document.querySelectorAll<HTMLElement>('.code-tree-row')[rowIndex(path)]!;
const names = () =>
  [...document.querySelectorAll('.code-tree-row-name')].map((n) => {
    const shown = n.cloneNode(true) as Element;
    shown.querySelector('.sr-only')?.remove();
    return shown.textContent?.trim() ?? '';
  });
const rowIndex = (name: string) => {
  const at = names().indexOf(name);
  if (at < 0) throw new Error(`no row ${name} in ${names().join(', ')}`);
  return at;
};
const press = (el: Element, init: MouseEventInit) =>
  act(
    async () => void el.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, ...init })),
  );
const key = (el: Element, name: string, init: KeyboardEventInit = {}) =>
  act(
    async () =>
      void el.dispatchEvent(
        new KeyboardEvent('keydown', { key: name, bubbles: true, cancelable: true, ...init }),
      ),
  );
const pickedNames = () =>
  [...document.querySelectorAll('.code-tree-row[data-picked] .code-tree-row-name')].map((n) =>
    n.textContent?.trim(),
  );
const labelled = (label: string) =>
  document.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`)!;
const dialog = () => document.querySelector<HTMLElement>('#file-dialog')!;

async function open() {
  await renderDom(createElement(CodeExplorerPage, { projectId: 'p1' }), { path: '/projects/p1/code' });
  await waitFor(() => expect(names()).toContain('c.md'));
}

describe('picking files', () => {
  it('works with Ctrl, Shift and plain presses, and Escape ends it', async () => {
    await open();
    await press(row('a.md'), { ctrlKey: true });
    await press(row('c.md'), { shiftKey: true });
    expect(pickedNames()).toEqual(['a.md', 'b.md', 'c.md']);
    await click(row('b.md'));
    expect(pickedNames()).toEqual(['a.md', 'c.md']);
    // Emberline's own folder cannot be picked.
    await click(row('.emberline'));
    expect(pickedNames()).toEqual(['a.md', 'c.md']);
    await click(getButton('Select all'));
    expect(pickedNames()).toEqual(['docs', 'src', 'a.md', 'b.md', 'c.md']);
    await key(document.body, 'Escape');
    expect(document.querySelector('.select-bar')).toBeNull();
  });

  it('works by touch: resting on a row picks it, and a folder still opens', async () => {
    await open();
    const touch = (type: string) =>
      act(
        async () =>
          void row('a.md').dispatchEvent(new PointerEvent(type, { pointerType: 'touch', bubbles: true })),
      );
    await touch('pointerdown');
    await waitFor(() => expect(pickedNames()).toEqual(['a.md']));
    await touch('pointerup');
    // The click that may follow is part of the same press, also on the bar that came up under the finger.
    await click(labelled('Delete'));
    expect(dialog()).toBeNull();
    expect(pickedNames()).toEqual(['a.md']);
    await click(labelled('Open src'));
    expect(names()).toContain('lib');
    // A screen reader does not see how far a row is moved in.
    expect(document.querySelectorAll('.code-tree-row-name')[rowIndex('lib')]!.textContent).toMatch(
      /lib\s+in the folder src$/,
    );
    expect(pickedNames()).toEqual(['a.md']);
  });

  it('works with the keyboard alone', async () => {
    await open();
    const name = (path: string) => row(path).querySelector('.code-tree-row-name')!;
    await key(name('a.md'), 'ArrowDown', { shiftKey: true });
    expect(document.activeElement).toBe(name('b.md'));
    expect(pickedNames()).toEqual(['a.md', 'b.md']);
    await key(name('b.md'), ' ');
    expect(pickedNames()).toEqual(['a.md']);
    await key(name('b.md'), 'F2');
    expect(dialog().textContent).toContain('Rename a.md');
  });
});

describe('file operations', () => {
  it('deletes the picked files after a question, closes them, and Undo brings them back', async () => {
    working = true;
    respond = () => {
      entries = START.filter((e) => e.path !== 'a.md' && e.path !== 'b.md');
      return answer({
        changes: [
          { from: 'a.md', to: null },
          { from: 'b.md', to: null },
        ],
      });
    };
    await open();
    await click(row('a.md'));
    await waitFor(() => expect(document.querySelector('textarea')?.value).toBe('a.md'));
    await typeInto(document.querySelector('textarea')!, 'edited');
    await press(row('a.md'), { ctrlKey: true });
    await click(row('b.md'));
    await click(labelled('Delete'));
    expect(sent).toEqual([]);
    expect(dialog().textContent).toContain('Delete 2 items?');
    expect(dialog().textContent).toContain('Unsaved changes are lost: a.md');
    expect(dialog().textContent).toContain('An agent is working in these files right now.');
    await click(getButton('Delete', dialog()));
    await waitFor(() => expect(names()).not.toContain('a.md'));
    expect(sent).toEqual([{ action: 'delete', paths: ['a.md', 'b.md'] }]);
    expect(dialog()).toBeNull();
    expect(document.querySelector('.code-stage-tab-name[title="a.md"]')).toBeNull();
    expect(document.querySelector('.code-tree-notice')?.textContent).toContain('Deleted 2 items');
    await click(getButton('Undo'));
    await waitFor(() => expect(names()).toContain('a.md'));
    expect(undone).toEqual([{ targetId: 'main', undoId: 'u1' }]);
    expect(queryButton('Undo')).toBeNull();
  });

  it('moves to a folder, asks when a name is taken, and the open file goes along with its edits', async () => {
    respond = (operation) => {
      if (!('onConflict' in operation) || operation.onConflict === 'ask')
        return answer({ conflicts: ['docs/a.md'], undoId: null });
      entries = [...START.filter((e) => e.path !== 'a.md'), entry('docs/a.md')];
      return answer({
        changes: [
          { from: 'docs/a.md', to: null },
          { from: 'a.md', to: 'docs/a.md' },
        ],
      });
    };
    await open();
    await click(row('a.md'));
    await waitFor(() => expect(document.querySelector('textarea')?.value).toBe('a.md'));
    await typeInto(document.querySelector('textarea')!, 'edited');
    await click(labelled('Actions for a.md'));
    await click(getButton('Move to…'));
    const folders = () => [...dialog().querySelectorAll('.code-folder-choice')].map((x) => x.textContent);
    // Not where it is already, and not Emberline's folder.
    expect(folders()).toEqual(['docs', 'src', 'src/lib']);
    expect(getButton('Move here').disabled).toBe(true);
    await typeInto(dialog().querySelector('input[type=search]')!, 'doc');
    expect(folders()).toEqual(['docs', 'New folder doc']);
    await click(dialog().querySelector('input[type=radio]')!);
    await click(getButton('Move here'));
    await waitFor(() => expect(dialog().textContent).toContain('a.md is already there'));
    await click(getButton('Replace'));
    await waitFor(() => expect(dialog()).toBeNull());
    expect(sent).toEqual([
      { action: 'move', paths: ['a.md'], to: 'docs', onConflict: 'ask' },
      { action: 'move', paths: ['a.md'], to: 'docs', onConflict: 'replace' },
    ]);
    expect(document.querySelector('.code-stage-tab-active .code-stage-tab-name')?.getAttribute('title')).toBe(
      'docs/a.md',
    );
    expect(document.querySelector('textarea')?.value).toBe('edited');
    expect(document.querySelector('.code-tree-notice')?.textContent).toContain('Moved to docs: a.md');
  });

  it('says in the dialog what went wrong, and keeps it open', async () => {
    respond = () => {
      throw new Error('b.md is already there');
    };
    await open();
    await click(labelled('Actions for a.md'));
    await click(getButton('Rename'));
    await typeInto(dialog().querySelector('input')!, 'b.md');
    await click(getButton('Rename', dialog()));
    await waitFor(() =>
      expect(dialog().querySelector('[role=alert]')?.textContent).toContain('already there'),
    );
    expect(sent).toEqual([{ action: 'rename', path: 'a.md', name: 'b.md' }]);
  });

  it('creates a file in a folder, and duplicates what was picked beside itself', async () => {
    await open();
    await click(labelled('Actions for docs'));
    await click(getButton('New file'));
    const input = document.querySelector<HTMLInputElement>('[aria-label="New file path"]')!;
    expect(input.value).toBe('docs/');
    await typeInto(input, 'docs/new.md');
    await click(getButton('Add file'));
    await waitFor(() => expect(sent).toEqual([{ action: 'create', kind: 'file', path: 'docs/new.md' }]));
    await waitFor(() => expect(document.querySelector('[aria-label="New file path"]')).toBeNull());
    await press(row('b.md'), { ctrlKey: true });
    await click(row('src'));
    await click(labelled('Duplicate'));
    await waitFor(() => expect(sent.at(-1)).toEqual({ action: 'copy', paths: ['b.md', 'src'], to: null }));
  });
});

describe('fileSelection', () => {
  it('follows paths through changes, in their order', () => {
    const swap = [
      { from: 'a', to: null },
      { from: 'src/a', to: 'a' },
    ];
    expect(pathAfter('a/x.ts', swap)).toBeNull();
    expect(pathAfter('src/a/x.ts', swap)).toBe('a/x.ts');
    expect(pathAfter('ab', swap)).toBe('ab');
  });

  it('knows ranges, topmost paths and where things can go', () => {
    expect(rangeBetween(['a', 'b', 'c'], 'c', 'b')).toEqual(['b', 'c']);
    expect(rangeBetween(['a', 'b'], 'gone', 'b')).toEqual(['b']);
    expect(topmost(['src/lib/x', 'src', 'srcs'])).toEqual(['src', 'srcs']);
    expect(targetFolders(START, ['src'], 'copy')).toEqual(['', 'docs']);
    expect(targetFolders(START, ['src/lib'], 'move')).toEqual(['', 'docs']);
  });
});

describe('unsaved edits', () => {
  const editor = () => document.querySelector('textarea')!;
  const asksBeforeUnload = () => {
    const event = new Event('beforeunload', { cancelable: true });
    window.dispatchEvent(event);
    return event.defaultPrevented;
  };

  it('are there again after another page was open, until they are saved or discarded', async () => {
    await open();
    await click(row('a.md'));
    await waitFor(() => expect(editor().value).toBe('a.md'));
    await typeInto(editor(), 'edited');
    await click(row('b.md'));
    await waitFor(() => expect(editor().value).toBe('b.md'));
    await cleanup();
    expect(asksBeforeUnload()).toBe(true);

    await open();
    // The file that was open last is the one shown.
    await waitFor(() => expect(editor().value).toBe('b.md'));
    await click(row('a.md'));
    await waitFor(() => expect(editor().value).toBe('edited'));
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(true);
    await click(getButton('Discard'));
    confirm.mockRestore();
    expect(editor().value).toBe('a.md');
    expect(asksBeforeUnload()).toBe(false);
    await cleanup();

    await open();
    await waitFor(() => expect(editor().value).toBe('a.md'));
    expect(queryButton('Discard')).toBeNull();
  });
});

describe('closing files', () => {
  const tabs = () => [...document.querySelectorAll('.code-stage-tab-name')].map((n) => n.textContent?.trim());
  const editor = () => document.querySelector('textarea');
  const question = () => document.querySelector<HTMLElement>('#close-dialog');
  const openAll = async () => {
    await open();
    // The first file opens by itself.
    await click(labelled('Close .emberline/worktree.yml'));
    for (const path of ['a.md', 'b.md', 'c.md']) {
      await click(row(path));
      await waitFor(() => expect(editor()?.value).toBe(path));
    }
  };
  const close = async (what: string) => {
    await click(labelled('Close files'));
    await click(
      [...document.querySelectorAll('[role="menuitem"]')].find((item) => item.textContent?.trim() === what)!,
    );
  };

  const ctrlS = () => key(document.body, 's', { ctrlKey: true });

  const asked = () => document.querySelector<HTMLElement>('#outdated-dialog, #upload-dialog')!;

  it('saves nothing while the file is still loading', async () => {
    let loaded!: () => void;
    loadsAfter = new Promise((resolve) => (loaded = resolve));
    await open();
    await click(row('a.md'));
    await ctrlS();
    expect(saved).toEqual([]);
    await act(async () => loaded());
    await waitFor(() => expect(editor()?.value).toBe('a.md'));
    await ctrlS();
    expect(saved).toEqual([]);
    await typeInto(editor()!, 'mine');
    await ctrlS();
    await waitFor(() => expect(saved).toEqual(['a.md: mine']));
  });

  it('asks before it saves over what somebody else saved since', async () => {
    await open();
    await click(row('a.md'));
    await waitFor(() => expect(editor()?.value).toBe('a.md'));
    await typeInto(editor()!, 'mine');
    refuses = 'file_changed';
    await ctrlS();
    await waitFor(() => expect(asked().textContent).toContain('a.md was changed since you opened it'));
    await click(getButton('Go on editing', asked()));
    expect(editor()?.value).toBe('mine');
    await ctrlS();
    await click(getButton('Replace it with mine', asked()));
    await waitFor(() => expect(saved).toEqual(['a.md: mine']));

    await typeInto(editor()!, 'mine again');
    await ctrlS();
    await click(getButton('Drop mine and show the new one', asked()));
    await waitFor(() => expect(editor()?.value).toBe('a.md'));
    expect(saved).toEqual(['a.md: mine']);
  });

  it('asks before an upload replaces a file', async () => {
    await open();
    await click(row('a.md'));
    await waitFor(() => expect(editor()?.value).toBe('a.md'));
    await typeInto(editor()!, 'mine');
    const input = document.querySelector<HTMLInputElement>('input[type=file]')!;
    Object.defineProperty(input, 'files', { value: [new File(['x'], 'a.md')], configurable: true });
    await act(async () => void input.dispatchEvent(new Event('change', { bubbles: true })));
    await waitFor(() => expect(asked().textContent).toContain('a.md is already there'));
    expect(asked().textContent).toContain('Unsaved changes are lost if you replace: a.md');
    expect(uploads).toEqual(['ask']);
    expect(editor()?.value).toBe('mine');
    await click(getButton('Replace', asked()));
    await waitFor(() => expect(uploads).toEqual(['ask', 'replace']));
    await waitFor(() => expect(editor()?.value).toBe('a.md'));
  });

  it('closes the others or all, and nothing opens by itself afterwards', async () => {
    await openAll();
    await click(row('b.md'));
    await close('Close others');
    expect(tabs()).toEqual(['b.md']);
    // One file has its own button.
    expect(labelled('Close files')).toBeNull();
    await click(row('a.md'));
    await waitFor(() => expect(tabs()).toEqual(['b.md', 'a.md']));
    await close('Close all');
    await act(async () => void (await new Promise((done) => setTimeout(done, 20))));
    expect(tabs()).toEqual([]);
    expect(question()).toBeNull();
  });

  it('asks about unsaved changes, and saves them before it closes', async () => {
    await openAll();
    await typeInto(editor()!, 'edited');
    await close('Close all');
    expect(question()?.textContent).toContain('Save changes to c.md?');
    await click(getButton('Cancel'));
    expect(tabs()).toHaveLength(3);

    await close('Close all');
    saveFails = true;
    await click(getButton('Save and close'));
    await waitFor(() => expect(question()?.textContent).toContain('The disk is full'));
    expect(tabs()).toHaveLength(3);
    saveFails = false;
    await click(getButton('Save and close'));
    await waitFor(() => expect(tabs()).toEqual([]));
    expect(saved).toEqual(['c.md: edited']);
  });

  it('asks for a single file too, and leaves the changes behind when told so', async () => {
    await openAll();
    await typeInto(editor()!, 'edited');
    await click(labelled('Close c.md'));
    expect(tabs()).toHaveLength(3);
    await click(getButton('Close without saving'));
    expect(tabs()).toEqual(['a.md', 'b.md']);
    expect(saved).toEqual([]);
    await click(row('c.md'));
    await waitFor(() => expect(editor()?.value).toBe('c.md'));
  });

  it('keeps a file open that could not be loaded, and loads it on another try', async () => {
    let fail = () => {};
    await open();
    loadsAfter = new Promise((_, reject) => (fail = () => reject(new Error('The disk is away'))));
    await click(row('b.md'));
    fail();
    await waitFor(() => expect(document.body.textContent).toContain('The disk is away'));
    expect(tabs()).toContain('b.md');
    loadsAfter = null;
    await click(getButton('Retry'));
    await waitFor(() => expect(editor()?.value).toBe('b.md'));
  });

  it('adds dropped files to the folder they are dropped on, and names it before', async () => {
    await open();
    const drag = async (type: string, on: Element) => {
      const event = new Event(type, { bubbles: true, cancelable: true });
      Object.assign(event, { dataTransfer: { files: [new File(['x'], 'x.txt')] } });
      await act(async () => void on.dispatchEvent(event));
    };
    const note = () => document.querySelector('.code-tree-drop-note')?.textContent;
    await drag('dragover', row('docs'));
    expect(note()).toBe('Drop to add to: docs');
    expect(row('docs').dataset.drop).toBe('true');
    await drag('dragover', row('a.md'));
    expect(note()).toBe('Drop to add to: Project root');
    await drag('drop', row('docs'));
    expect(note()).toBe('Uploading…');
    await waitFor(() => expect(uploadedTo).toEqual(['docs/x.txt']));
    await waitFor(() => expect(note()).toBeUndefined());
  });

  it('shows the size of small files', async () => {
    await open();
    expect(row('a.md').querySelector('.code-tree-row-size')?.textContent).toBe('10 B');
  });
});

describe('a text in the files', () => {
  const found = () => [...document.querySelectorAll<HTMLElement>('.code-text-hit')];
  const shown = () => document.querySelector<HTMLTextAreaElement>('textarea[aria-label="Code editor"]');

  it('is found with its line, and opens there', async () => {
    const files = vi.mocked(api).getMockImplementation()!;
    const searched: string[] = [];
    let fails = true;
    vi.mocked(api).mockImplementation((async (url: string, ...rest: []) => {
      if (!url.includes('/files/search?')) return files(url, ...rest);
      searched.push(new URL(url, 'http://x').searchParams.get('text')!);
      if (fails) throw new Error('The disk is away');
      return {
        hits: [
          { path: 'b.md', line: 3, column: 5, text: 'the Needle', at: 4, length: 6 },
          { path: 'b.md', line: 9, column: 1, text: 'needle two', at: 0, length: 6 },
          { path: 'c.md', line: 1, column: 1, text: 'needle', at: 0, length: 6 },
        ],
        more: false,
      };
    }) as typeof api);
    await open();
    await typeInto(document.querySelector<HTMLInputElement>('#code-file-search')!, ' needle');
    expect(searched).toEqual([]);
    await click(getButton('Text in files'));
    await waitFor(() => expect(document.body.textContent).toContain('The disk is away'));
    fails = false;
    await click(getButton('Retry'));
    await waitFor(() => expect(document.body.textContent).toContain('3 lines found'));
    expect(searched.at(-1)).toBe('needle');
    expect([...document.querySelectorAll('.code-text-file')].map((f) => f.textContent)).toEqual([
      'b.md',
      'c.md',
    ]);
    expect(found()[0]!.querySelector('mark')!.textContent).toBe('Needle');
    expect(document.querySelectorAll('.code-tree-row')).toHaveLength(0);
    expect(document.body.textContent).not.toContain('No files match the filter.');

    await click(found()[1]!);
    await waitFor(() => expect(shown()?.value).toBe('b.md'));
    expect(shown()!.dataset.line).toBe('9');
    await click(found()[2]!);
    await waitFor(() => expect(shown()?.value).toBe('c.md'));
    expect(shown()!.dataset.line).toBe('1');
    // Back to a file by its tab, the reader stays where they left it.
    await click(
      [...document.querySelectorAll('.code-stage-tab')].find((tab) => tab.textContent?.includes('b.md'))!,
    );
    await waitFor(() => expect(shown()?.value).toBe('b.md'));
    expect(shown()!.dataset.line).toBeUndefined();
  });
});

it('asks for the list with what it has, and keeps it when it is still the same', async () => {
  const files = vi.mocked(api).getMockImplementation()!;
  const asked: string[] = [];
  vi.mocked(api).mockImplementation((async (url: string, ...rest: []) => {
    if (!/\/files\?/.test(url)) return files(url, ...rest);
    asked.push(url);
    if (url.endsWith('&have=v7')) return { unchanged: true };
    return { targetId: 'main', workspacePath: '/workspaces/alpha', entries, version: 'v7' };
  }) as typeof api);
  await open();
  await click(labelled('Refresh workspace files'));
  await waitFor(() => expect(asked).toHaveLength(2));
  expect(asked[1]).toContain('&have=v7');
  expect(names()).toContain('c.md');
});
