// @vitest-environment happy-dom
import { createElement, useState } from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import { CodeExplorerTree } from './components/codeExplorer/CodeExplorerTree';
import { cleanup, click, renderDom } from './domRender';

afterEach(cleanup);

const entry = (path: string, kind: 'file' | 'directory') => ({
  path,
  name: path.split('/').at(-1)!,
  kind,
  sizeBytes: 1,
  mtime: '',
});
const all = [entry('src', 'directory'), entry('src/pages', 'directory'), entry('src/pages/a.ts', 'file')];

it('a folder found by its name is shown in the whole list', async () => {
  const scrolled = vi.fn();
  Element.prototype.scrollIntoView = scrolled;
  const toggled = vi.fn();
  const shown = vi.fn();
  const none = () => undefined;
  function Tree() {
    const [filterText, setFilterText] = useState('pages');
    return createElement(CodeExplorerTree, {
      projectId: 'p1',
      targetId: 'main',
      allEntries: all,
      visibleEntries: filterText ? [all[1]!] : all,
      loading: false,
      hasData: true,
      hasError: false,
      filterText,
      onFilterTextChange: setFilterText,
      openDirs: new Set<string>(),
      onToggleDir: toggled,
      onShowDir: (path: string) => {
        shown(path);
        setFilterText('');
      },
      activePath: null,
      onOpenFile: none,
      onOpenHit: none,
      picked: null,
      onPick: none,
      busy: false,
      onAsk: none,
      onDuplicate: none,
      notice: null,
      onRefresh: none,
      uploading: false,
      uploadTargetDir: '',
      onUploadTargetDirChange: none,
      onUploadFiles: () => Promise.resolve(),
      onCreate: () => Promise.resolve(false),
    });
  }
  const { container } = await renderDom(createElement(Tree));
  const row = (path: string) => container.querySelector(`.code-tree-row[data-path="${path}"]`)!;
  await click(row('src/pages').querySelector('button')!);
  expect(shown).toHaveBeenCalledWith('src/pages');
  expect(toggled).not.toHaveBeenCalled();
  expect(scrolled.mock.contexts).toEqual([row('src/pages')]);
  expect(row('src/pages').contains(document.activeElement)).toBe(true);
  await click(row('src').querySelector('button')!);
  expect(toggled).toHaveBeenCalledWith('src');
});
