// @vitest-environment happy-dom
import { createElement } from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import { MonacoDiff } from './components/MonacoDiff';
import { cleanup, click, renderDom } from './domRender';

// The editor is still loading.
vi.mock('./monaco', () => ({ loadMonaco: () => new Promise(() => undefined), monacoTheme: () => 'vs' }));
afterEach(cleanup);

it('comments on the line of the file, not of the patch, while the editor loads', async () => {
  const onLineClick = vi.fn();
  const { container } = await renderDom(
    createElement(MonacoDiff, {
      filePath: 'a.ts',
      language: 'typescript',
      original: 'x',
      modified: 'x',
      patch: 'diff --git a/a.ts b/a.ts\n--- a/a.ts\n+++ b/a.ts\n@@ -40,2 +50,2 @@\n one\n-two\n+TWO\n',
      renderSideBySide: false,
      comments: [],
      onLineClick,
      onFocusComment: () => undefined,
    }),
  );
  const lines = [...container.querySelectorAll<HTMLElement>('.review-fast-diff-line')];
  expect(lines.map((l) => l.textContent)).toEqual(['50 one', '41-two', '51+TWO']);
  for (const line of lines) await click(line);
  expect(onLineClick.mock.calls).toEqual([
    [50, 'modified'],
    [41, 'original'],
    [51, 'modified'],
  ]);
});
