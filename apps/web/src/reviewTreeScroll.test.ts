// @vitest-environment happy-dom
import type { DiffFile } from '@emberline/protocol';
import { act, createElement } from 'react';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { ReviewFileTree } from './components/review/ReviewFileTree';
import { cleanup, renderDom, settle } from './domRender';
import { indexCommentCounts } from './reviewTree';

const VIEWPORT_PX = 300;
const ROW_PX = 30;

const files: DiffFile[] = Array.from({ length: 100 }, (_, i) => ({
  path: `f${String(i).padStart(3, '0')}.ts`,
  oldPath: null,
  status: 'modified',
  additions: 1,
  deletions: 0,
  hash: `h${i}`,
  staged: false,
  unstaged: false,
}));

const opened: string[] = [];
const tree = (selectedFile: string | null, listed = files) =>
  createElement(ReviewFileTree, {
    files: listed,
    loading: false,
    selectedFile,
    keyboardFocusedFile: null,
    commentIndex: indexCommentCounts([]),
    viewedByPath: new Map(),
    filterQuery: '',
    onFilterQueryChange: () => undefined,
    filterMode: 'all',
    onFilterModeChange: () => undefined,
    onSelectFile: (path) => opened.push(path),
    onToggleViewed: () => undefined,
  });

const viewport = () => document.querySelector<HTMLElement>('.files-list')!;
const userScroll = async (top: number) => {
  await act(async () => {
    viewport().scrollTop = top;
    viewport().dispatchEvent(new Event('scroll'));
  });
  await settle();
};
const renderedPaths = () =>
  [...document.querySelectorAll<HTMLElement>('[data-file-path]')].map((el) => el.dataset.filePath);

// happy-dom lays nothing out: give the tree viewport a height so the virtual window has one.
const clientHeight = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'clientHeight');
beforeAll(() => {
  Object.defineProperty(HTMLElement.prototype, 'clientHeight', {
    configurable: true,
    get(this: HTMLElement) {
      return this.classList.contains('files-list') ? VIEWPORT_PX : 0;
    },
  });
});
afterAll(() => {
  if (clientHeight) Object.defineProperty(HTMLElement.prototype, 'clientHeight', clientHeight);
});
afterEach(cleanup);

describe('ReviewFileTree: scrolling a virtualised tree', () => {
  it('a scroll that takes the selected file out of view is not snapped back', async () => {
    await renderDom(tree('f000.ts'));
    await userScroll(1500);
    expect(viewport().scrollTop).toBe(1500);
    expect(renderedPaths()).toContain('f055.ts');
    expect(renderedPaths()).not.toContain('f000.ts');
  });

  it('moving the selection scrolls it into view, and the user can scroll away again', async () => {
    const view = await renderDom(tree('f000.ts'));
    await view.rerender(tree('f080.ts'));
    await settle();
    expect(viewport().scrollTop).toBe(81 * ROW_PX - VIEWPORT_PX);
    expect(renderedPaths()).toContain('f080.ts');

    await userScroll(0);
    expect(viewport().scrollTop).toBe(0);
    expect(renderedPaths()).toContain('f000.ts');

    await view.rerender(tree('f005.ts'));
    await settle();
    expect(viewport().scrollTop).toBe(0);
  });
});

it('Tab always leads to one row, also when the open file is out of view or in a closed folder', async () => {
  const stops = () =>
    [...document.querySelectorAll<HTMLElement>('[role="treeitem"][tabindex="0"]')].map(
      (el) => el.dataset.treeKey,
    );
  await renderDom(tree('f000.ts'));
  const first = stops();
  expect(first).toHaveLength(1);
  await userScroll(1500);
  expect(stops()).toHaveLength(1);
  expect(stops()).not.toEqual(first);
  await cleanup();

  await renderDom(tree('src/a.ts', [{ ...files[0]!, path: 'src/a.ts' }]));
  await settle();
  expect(document.querySelector('[data-file-path="src/a.ts"]')).not.toBeNull();
  await act(async () => document.querySelector<HTMLElement>('.files-dir')!.click());
  expect(document.querySelector('[data-file-path="src/a.ts"]')).toBeNull();
  expect(stops()).toHaveLength(1);
});

it('a key on the Viewed box of a row does not open its file', async () => {
  await renderDom(tree(null));
  await settle();
  const row = document.querySelector<HTMLElement>('[data-file-path]')!;
  const press = (el: Element, key: string) =>
    act(async () => el.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true })));
  await press(row.querySelector('input, button')!, ' ');
  expect(opened).toEqual([]);
  await press(row, 'Enter');
  expect(opened).toEqual(['f000.ts']);
});
