// @vitest-environment happy-dom
import type {
  DiffFile,
  ReviewComment,
  RunDetail,
  RunDiffSummary,
  RunFileDiff,
  RunMergeCheck,
  RunReviewState,
} from '@emberline/protocol';
import { Toasts } from './toast';
import { act, createElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { api, ApiRequestError } from './api';
import type * as ApiModule from './api';
import { cleanup, click, getButton, queryButton, renderDom, typeInto, waitFor } from './domRender';
import { ChangesView } from './components/review/ChangesView';
import type { RunMerge } from './components/run/useRunMerge';
import { testStatus } from './testStatus';

vi.mock('./api', async (importOriginal) => ({
  ...(await importOriginal<typeof ApiModule>()),
  api: vi.fn(),
}));

vi.mock('./monaco', () => ({
  loadMonaco: () => new Promise(() => undefined),
}));

vi.mock('./components/TerminalView', () => ({ TerminalView: () => null }));

function build300FileFixture(): DiffFile[] {
  const files: DiffFile[] = [];
  for (let i = 0; i < 300; i += 1) {
    const pkg = `pkg-${String(Math.floor(i / 25)).padStart(2, '0')}`;
    const name = `mod-${String(i).padStart(3, '0')}.ts`;
    files.push({
      path: `packages/${pkg}/src/${name}`,
      oldPath: null,
      status: i % 7 === 0 ? 'added' : 'modified',
      additions: (i % 15) + 1,
      deletions: i % 5,
      hash: `${String(i).padStart(40, 'a')}`,
      staged: false,
      unstaged: false,
    });
  }
  return files;
}

const runDetail = {
  id: 'r-300',
  projectId: 'proj-1',
  ticketId: 'EMB-21',
  title: 'EMB-21 Keyboard-first review',
  prompt: 'Implement keyboard-first review page',
  agent: 'claude',
  state: 'done',
  cancelled: false,
  status: testStatus(),
  autoRetry: null,
  handedOffTo: null,
  branch: 'emberline/emb-21',
  worktreePath: '/workspaces/.worktrees/emberline/r-300',
  terminalId: null,
  reviewReady: false,
  predecessorRunId: null,
  endedAt: '2026-11-12T06:00:00.000Z',
  stateChangedAt: '2026-11-12T06:00:00.000Z',
  attention: null,
} as unknown as RunDetail;

function pressKey(key: string, init: KeyboardEventInit = {}) {
  return act(async () => {
    window.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...init }));
  });
}

describe('ChangesView', () => {
  let check: Partial<RunMergeCheck>;
  let posts: { path: string; body: unknown }[];
  const merge = {
    busy: false,
    merge: vi.fn(() => Promise.resolve()),
    discard: vi.fn(() => Promise.resolve()),
    notice: null,
  } satisfies RunMerge;
  const text = () => document.body.textContent ?? '';
  const primary = () => [...document.querySelectorAll('.verdict .btn-primary')].map((b) => b.textContent);
  const open = async (path = '/runs/r-300?view=changes') => {
    const view = await renderDom(createElement(ChangesView, { run: runDetail, merge }), { path });
    await waitFor(() => expect(document.querySelector('.verdict[data-state]')).not.toBeNull());
    return view;
  };
  let isGitRepo = true;
  let files: DiffFile[];
  let comments: ReviewComment[];
  let failing: string | null;
  let deleted: ReviewComment[];
  let fileDiffRequests: string[];

  const reviewState = (): RunReviewState => {
    const unresolved = comments.filter((c) => c.status !== 'resolved');
    const blockingOpen = unresolved.filter((c) => c.priority === 'blocking').length;
    return {
      comments,
      viewed: [],
      blockingOpen,
      carriedBlocking: null,
    };
  };

  beforeEach(() => {
    files = build300FileFixture();
    isGitRepo = true;
    fileDiffRequests = [];
    failing = null;
    deleted = [];
    check = {};
    posts = [];
    merge.merge.mockClear();
    comments = [
      {
        id: 'c-first',
        runId: 'r-300',
        round: 1,
        filePath: files[0]!.path,
        line: 3,
        currentLine: 3,
        outdated: false,
        anchorText: null,
        anchorHash: 'h0',
        verifiedAt: null,
        side: 'modified',
        body: 'Validate input bounds before slicing window',
        intent: 'fix',
        priority: 'important',
        status: 'open',
        createdAt: '2026-11-12T06:01:00.000Z',
        sentAt: null,
        resolvedAt: null,
        carriedTo: null,
      },
      {
        id: 'c-block-2',
        runId: 'r-300',
        round: 1,
        filePath: files[2]!.path,
        line: 12,
        currentLine: 12,
        outdated: false,
        anchorText: null,
        anchorHash: 'h2',
        verifiedAt: null,
        side: 'modified',
        body: 'Blocking leak: dispose Monaco text models on unmount',
        intent: 'fix',
        priority: 'blocking',
        status: 'open',
        createdAt: '2026-11-12T06:02:00.000Z',
        sentAt: null,
        resolvedAt: null,
        carriedTo: null,
      },
    ];

    const summary: RunDiffSummary = {
      runId: 'r-300',
      isGitRepo: true,
      branch: 'emberline/emb-21',
      baseBranch: 'main',
      headSha: 'abc1234',
      aheadCount: 1,
      clean: true,
      hasRemote: false,
      scope: 'branch',
      files,
      totalAdditions: 1200,
      totalDeletions: 300,
    };

    vi.mocked(api).mockImplementation((async (rawPath: string, method = 'GET', body?: unknown) => {
      const url = new URL(rawPath, 'http://localhost');
      const key = `${method} ${url.pathname}`;

      if (failing && key.endsWith(failing)) throw new Error('The disk is full');
      if (key === 'GET /api/runs/r-300') return runDetail;
      if (key === 'GET /api/runs/r-300/diff') return { ...summary, isGitRepo };
      if (key === 'GET /api/runs/r-300/diff/file') {
        const filePath = url.searchParams.get('path') ?? files[0]!.path;
        fileDiffRequests.push(filePath);
        const diff: RunFileDiff = {
          path: filePath,
          scope: 'branch',
          status: 'modified',
          original: `export const file = '${filePath}';\nexport const v = 1;\n`,
          modified: `export const file = '${filePath}';\nexport const v = 2;\n`,
          patch: `@@ -1,2 +1,2 @@\n export const file = '${filePath}';\n-export const v = 1;\n+export const v = 2;`,
          binary: false,
        };
        return diff;
      }
      if (key === 'GET /api/runs/r-300/review') return reviewState();
      if (key === 'GET /api/runs/r-300/merge-check') {
        const open = reviewState().blockingOpen;
        return {
          runId: 'r-300',
          state: open > 0 ? 'blocked' : 'ready',
          target: 'main',
          reasons: open > 0 ? [{ code: 'comments', text: `${open} blocking` }] : [],
          canForce: open > 0,
          checks: [],
          undo: null,
          reviewedAt: null,
          ...check,
        } satisfies RunMergeCheck;
      }
      if (url.pathname.startsWith('/api/runs/r-300/review/comments/')) {
        const id = url.pathname.split('/')[6];
        if (method === 'DELETE') {
          deleted = comments.filter((c) => c.id === id);
          comments = comments.filter((c) => c.id !== id);
          return undefined;
        }
        if (url.pathname.endsWith('/restore')) {
          comments = [...comments, ...deleted];
          return deleted[0];
        }
      }
      if (method === 'POST' && !url.pathname.endsWith('/review/comments')) {
        posts.push({ path: url.pathname, body });
        return {};
      }
      if (key === 'GET /api/runs/r-300/artifacts') return [];
      if (key === 'POST /api/runs/r-300/review/comments') {
        const payload = body as { filePath: string; body: string; priority: ReviewComment['priority'] };
        const created: ReviewComment = {
          id: `c-new-${comments.length + 1}`,
          runId: 'r-300',
          round: 1,
          filePath: payload.filePath,
          line: null,
          currentLine: null,
          outdated: false,
          anchorText: null,
          anchorHash: null,
          verifiedAt: null,
          side: 'modified',
          body: payload.body,
          intent: 'fix',
          priority: payload.priority,
          status: 'open',
          createdAt: '2026-11-12T06:05:00.000Z',
          sentAt: null,
          resolvedAt: null,
          carriedTo: null,
        };
        comments = [...comments, created];
        return created;
      }
      if (url.pathname.startsWith('/api/runs/r-300/review/comments/') && method === 'PATCH') {
        const id = url.pathname.split('/').pop()!;
        const patch = body as Partial<ReviewComment>;
        comments = comments.map((c) => (c.id === id ? { ...c, ...patch } : c));
        return comments.find((c) => c.id === id);
      }

      throw new ApiRequestError(404, 'not_found', `no test route for ${method} ${rawPath}`);
    }) as typeof api);
  });

  afterEach(async () => {
    await cleanup();
    vi.mocked(api).mockReset();
  });

  it('virtualises a 300-file tree, links what blocks the merge, and handles shortcuts', async () => {
    await open();
    await waitFor(() => {
      const activePath = document.querySelector('[data-testid="active-diff-path"]');
      expect(activePath?.textContent).toBe(files[0]!.path);
    });
    expect(fileDiffRequests).toEqual([files[0]!.path]);

    expect(text()).toContain('0 of 300 viewed');
    const renderedTreeItems = document.querySelectorAll('[role="treeitem"]');
    expect(renderedTreeItems.length).toBeGreaterThan(5);
    expect(renderedTreeItems.length).toBeLessThan(60);
    const count = (path: string) =>
      document.querySelector<HTMLElement>(`[data-testid="file-comments-${path}"]`)!;
    expect(count(files[0]!.path).dataset.blocking).toBeUndefined();
    expect(count(files[2]!.path).dataset.blocking).toBe('true');

    expect(text()).toContain('Not ready to merge');
    const link = [...document.querySelectorAll('.verdict-links button')].find((b) =>
      b.textContent?.includes(files[2]!.path),
    );
    await click(link!);
    await waitFor(() => {
      expect(document.querySelector('[data-testid="active-diff-path"]')?.textContent).toBe(files[2]!.path);
      const chip = document.getElementById('review-comment-c-block-2');
      expect(chip?.getAttribute('data-focused')).toBe('true');
    });

    await pressKey('k');
    await waitFor(() => {
      expect(document.querySelector('[data-testid="active-diff-path"]')?.textContent).toBe(files[1]!.path);
      const row = document.querySelector(`[data-file-path="${files[1]!.path}"]`);
      expect(row?.getAttribute('data-focused')).toBe('true');
    });

    await pressKey('p');
    await waitFor(() => {
      expect(document.querySelector('[data-testid="active-diff-path"]')?.textContent).toBe(files[0]!.path);
      expect(document.getElementById('review-comment-c-first')?.getAttribute('data-focused')).toBe('true');
    });

    await pressKey('b');
    await waitFor(() => expect(text()).toContain('2 blocking'));

    await pressKey('c');
    await waitFor(() => expect(document.querySelector('#comment-body')).not.toBeNull());
    await typeInto(document.querySelector<HTMLTextAreaElement>('#comment-body')!, 'j k n p b ? check');
    expect(document.querySelector('[data-testid="active-diff-path"]')?.textContent).toBe(files[0]!.path);
    await click(getButton('Discard'));

    await pressKey('?', { shiftKey: true });
    await waitFor(() =>
      expect(document.querySelector('dialog')?.textContent).toContain('Keyboard shortcuts'),
    );
  });

  it('comments make Request changes the first action, and Merge the second', async () => {
    comments = [{ ...comments[0]! }];
    await open();
    await waitFor(() => expect(primary()).toEqual(['Request changes (1)']));
    await click(getButton('Merge'));
    expect(merge.merge).toHaveBeenCalledTimes(1);
  });

  it('says at the comment why it was not saved, and keeps it', async () => {
    await open();
    await click(getButton('Comment on file'));
    await typeInto(document.querySelector<HTMLTextAreaElement>('#comment-body')!, 'Use a constant');
    failing = '/review/comments';
    await click(getButton('Add comment'));
    const composer = () => document.querySelector('.comment-composer');
    await waitFor(() => expect(composer()!.textContent).toContain('The disk is full'));
    expect(document.querySelector<HTMLTextAreaElement>('#comment-body')!.value).toBe('Use a constant');
    failing = null;
    await click(getButton('Add comment'));
    await waitFor(() => expect(composer()).toBeNull());
    expect(text()).not.toContain('The disk is full');
  });

  it('brings a deleted comment back for a moment', async () => {
    await open();
    const toasts = await renderDom(createElement(Toasts), { path: '/runs/r-300?view=changes' });
    const chip = () => document.getElementById('review-comment-c-first');
    await waitFor(() => expect(chip()).not.toBeNull());
    await click(getButton('Delete', chip()!));
    await waitFor(() => expect(chip()).toBeNull());
    await click(getButton('Undo', toasts.container));
    await waitFor(() => expect(chip()).not.toBeNull());
  });

  it('asks again whether it can be merged when that could not be checked', async () => {
    failing = '/merge-check';
    await renderDom(createElement(ChangesView, { run: runDetail, merge }), {
      path: '/runs/r-300?view=changes',
    });
    await waitFor(() => expect(text()).toContain('Could not check whether this can be merged'));
    failing = null;
    await click(getButton('Retry'));
    await waitFor(() => expect(document.querySelector('.verdict[data-state]')).not.toBeNull());
  });

  it('without comments Merge is the first action', async () => {
    comments = [];
    await open();
    expect(text()).toContain('Ready to merge into main');
    expect(primary()).toEqual(['Merge']);
  });

  it('offers no merge while the run is working', async () => {
    comments = [];
    check = { state: 'active', reasons: [{ code: 'running', text: 'The agent is still working.' }] };
    await open();
    expect(text()).toContain('Not ready to merge yet');
    expect(text()).toContain('The agent is still working.');
    expect(queryButton('Merge')).toBeNull();
  });

  it('offers to undo a merge, and to bring an undone one back instead of merging', async () => {
    comments = [];
    check = { state: 'merged', undo: 'undo' };
    await open();
    expect(queryButton('Undo merge')).not.toBeNull();
    await cleanup();
    check = {
      state: 'blocked',
      undo: 'restore',
      reasons: [{ code: 'undone', text: 'Its merge into main was undone.' }],
    };
    await open();
    expect(text()).toContain('Merge undone');
    expect(queryButton('Bring merge back')).not.toBeNull();
    expect(queryButton('Merge')).toBeNull();
    expect(queryButton('Request changes')).toBeNull();
  });

  it('says that a result that was not kept is gone, not that the project has no repository', async () => {
    comments = [];
    isGitRepo = false;
    check = { state: 'blocked', reasons: [{ code: 'not_kept', text: 'The other result was kept.' }] };
    await open();
    expect(text()).toContain('Result not kept');
    expect(text()).toContain('The files of this run were removed');
    expect(text()).not.toContain('not a git repository');
    expect(queryButton('Request changes')).toBeNull();
    await cleanup();
    check = { state: 'blocked', reasons: [{ code: 'no_repository', text: 'No repository.' }] };
    await open();
    expect(text()).toContain('This project is not a git repository');
  });

  it('opens a failed check with its output and asks the agent to fix it', async () => {
    comments = [];
    check = {
      checks: [
        {
          id: 'build',
          state: 'failed',
          summary: 'Failed',
          output: '1 test failed',
          fixPrompt: 'Fix the test',
        },
        { id: 'secrets', state: 'passed', summary: 'None found', output: null, fixPrompt: null },
      ],
    };
    await open();
    const checks = document.querySelector<HTMLDetailsElement>('.checks')!;
    expect(checks.open).toBe(true);
    expect(checks.querySelector('summary')?.textContent).toBe('Build, lint and tests failed');
    expect(checks.querySelector('pre')?.textContent).toBe('1 test failed');
    await click(getButton('Ask the agent to fix it'));
    expect(posts).toEqual([{ path: '/api/runs/r-300/prompt', body: { text: 'Fix the test' } }]);
  });

  it('keeps a comment being written across a reload', async () => {
    comments = [];
    const first = await open();
    await waitFor(() => expect(document.querySelector('[data-testid="active-diff-path"]')).not.toBeNull());
    await click(getButton('Comment on file'));
    await typeInto(document.querySelector<HTMLTextAreaElement>('#comment-body')!, 'Rename this');
    await first.unmount();
    await open();
    expect(document.querySelector<HTMLTextAreaElement>('#comment-body')?.value).toBe('Rename this');
    await click(getButton('Add comment'));
    await waitFor(() => expect(comments.map((c) => c.body)).toEqual(['Rename this']));
    await waitFor(() => expect(document.querySelector('#comment-body')).toBeNull());
  });

  it('opens with the file its link names', async () => {
    await open(`/runs/r-300?view=changes&file=${encodeURIComponent(files[4]!.path)}`);
    await waitFor(() => expect(fileDiffRequests).toContain(files[4]!.path));
    await waitFor(() =>
      expect(document.querySelector('[data-testid="active-diff-path"]')?.textContent).toBe(files[4]!.path),
    );
  });

  describe('on a phone', () => {
    const wide = window.matchMedia;
    beforeEach(() => {
      window.matchMedia = ((query: string) => ({
        matches: query.includes('820px'),
        addEventListener: () => undefined,
        removeEventListener: () => undefined,
      })) as unknown as typeof window.matchMedia;
      files.splice(3);
    });
    afterEach(() => {
      window.matchMedia = wide;
    });
    const section = (at: number) => document.querySelector<HTMLElement>(`[data-file="${files[at]!.path}"]`)!;
    const line = (at: number, name: string) =>
      section(at).querySelector<HTMLButtonElement>(`[aria-label="${name}"]`);

    it('lists every file with its lines, and comments on the line that is tapped', async () => {
      comments = [{ ...comments[0]!, line: 2, currentLine: 2 }, comments[1]!];
      const file = `/runs/r-300?view=changes&file=${encodeURIComponent(files[1]!.path)}`;
      await open(file);
      expect(document.querySelectorAll('.phone-file')).toHaveLength(3);
      expect(document.querySelector('.diff-pane')).toBeNull();
      // A comment stands under its line; one whose line is not shown stands above them.
      await click(section(0).querySelector('.phone-file-viewed input')!);
      await click(section(0).querySelector('.phone-file-name')!);
      await waitFor(() => expect(line(1, 'Comment on line 2')).not.toBeNull());
      expect(line(1, 'Comment on line 2 of the old version')).not.toBeNull();

      await click(line(1, 'Comment on line 2')!);
      expect(section(1).querySelector('.comment-composer')?.textContent).toContain('Comment on line 2');
      await typeInto(document.querySelector<HTMLTextAreaElement>('#comment-body')!, 'Why 2?');
      await click(getButton('Add comment'));
      await waitFor(() =>
        expect(comments.at(-1)).toMatchObject({ body: 'Why 2?', filePath: files[1]!.path }),
      );
      const post = vi.mocked(api).mock.calls.find(([, method]) => method === 'POST');
      expect(post?.[2]).toMatchObject({ filePath: files[1]!.path, line: 2, side: 'modified' });
      await waitFor(() => expect(document.querySelector('#comment-body')).toBeNull());
    });

    it('goes to the comment that blocks the merge', async () => {
      await open();
      const seen = vi.spyOn(HTMLElement.prototype, 'scrollIntoView').mockImplementation(() => undefined);
      await waitFor(() => expect(document.querySelector('.verdict-links button')).not.toBeNull());
      await click(document.querySelector('.verdict-links button')!);
      await waitFor(() =>
        expect(seen.mock.contexts.map((el) => (el as HTMLElement).id)).toContain('review-comment-c-block-2'),
      );
      expect(section(2).textContent).toContain('Blocking leak');
      seen.mockRestore();
    });
  });
});
