// @vitest-environment happy-dom
import type { RunFileDiff } from '@emberline/protocol';
import { act, createElement } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { GitDiffView } from './components/git/GitDiffView';
import { ReviewDiffPane } from './components/review/ReviewDiffPane';
import { cleanup, click, getButton, renderDom, waitFor } from './domRender';

vi.mock('./components/MonacoDiff', () => ({
  MonacoDiff: ({ hidden }: { hidden?: boolean }) => createElement('div', { 'data-testid': 'lines', hidden }),
}));
afterEach(cleanup);

const PNG = 'data:image/png;base64,AAAA';
const diff = (path: string, patch: Partial<RunFileDiff>): RunFileDiff => ({
  path,
  scope: 'branch',
  status: 'modified',
  binary: false,
  original: '',
  modified: '',
  patch: '',
  ...patch,
});
const none = () => undefined;
const pane = (activeFileDiff: RunFileDiff) =>
  createElement(ReviewDiffPane, {
    runId: 'r1',
    selectedFile: activeFileDiff.path,
    activeFileDiff,
    loadingFile: false,
    fileError: null,
    onRetryFile: () => Promise.resolve(),
    renderSideBySide: true,
    draft: null,
    onDraftChange: none,
    commentBusy: false,
    onAddComment: none,
    fileComments: [],
    fileChips: [],
    renderChip: none,
    onFocusComment: none,
    onActiveLineChange: none,
    revealTarget: null,
  });

describe('a changed picture', () => {
  it('stands there before and after, with its size', async () => {
    const { container } = await renderDom(
      pane(
        diff('logo.png', {
          binary: true,
          picture: { before: { url: PNG, sizeBytes: 3 }, after: { url: `${PNG}BBBB`, sizeBytes: 6 } },
        }),
      ),
    );
    const images = [...container.querySelectorAll('img')];
    expect(images.map((i) => i.alt)).toEqual(['Before: logo.png', 'After: logo.png']);
    expect(images.map((i) => i.getAttribute('src'))).toEqual([PNG, `${PNG}BBBB`]);
    expect(container.textContent).not.toContain('not a text file');
    await act(async () => void images[1]!.dispatchEvent(new Event('error')));
    expect(container.textContent).toContain('The browser cannot show this picture.');
  });

  it('says which side has none, and when one is too large', async () => {
    const { container } = await renderDom(
      pane(
        diff('new.png', {
          binary: true,
          picture: { before: null, after: { url: null, sizeBytes: 9_000_000 } },
        }),
      ),
    );
    expect(container.textContent).toContain('There was no picture here.');
    expect(container.textContent).toContain('This picture is too large to show here.');
    expect(container.querySelector('img')).toBeNull();
  });

  it('shows a drawing in frames without scripts, and its lines on request', async () => {
    const svg = (r: number) => `<svg xmlns="http://www.w3.org/2000/svg"><circle r="${r}"/></svg>`;
    const { container } = await renderDom(pane(diff('icon.svg', { original: svg(1), modified: svg(2) })));
    const frames = [...container.querySelectorAll('iframe')];
    expect(frames).toHaveLength(2);
    expect(frames.every((f) => f.getAttribute('sandbox') === '')).toBe(true);
    const lines = () => container.querySelector<HTMLElement>('[data-testid="lines"]')!;
    expect(lines().hidden).toBe(true);
    await click(getButton('Show the lines', container));
    expect(lines().hidden).toBe(false);
    expect(container.querySelector('iframe')).toBeNull();
    expect(getButton('Show the picture', container)).toBeTruthy();
  });

  it('shows on the Git page too', async () => {
    const { container } = await renderDom(
      createElement(GitDiffView, {
        files: [
          { path: 'logo.png', oldPath: null, status: 'deleted', additions: 0, deletions: 0, binary: true },
        ],
        loadFile: async () => ({
          path: 'logo.png',
          original: '',
          modified: '',
          binary: true,
          truncated: false,
          picture: { before: { url: PNG, sizeBytes: 3 }, after: null },
        }),
      }),
    );
    await waitFor(() => expect(container.querySelector('img')?.alt).toBe('Before: logo.png'));
    expect(container.textContent).toContain('The picture was deleted.');
  });
});
