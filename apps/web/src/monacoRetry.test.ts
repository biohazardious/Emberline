// @vitest-environment happy-dom
import { createElement } from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import { MonacoDiff } from './components/MonacoDiff';
import { MonacoEditor } from './components/MonacoEditor';
import { cleanup, click, getButton, renderDom, waitFor } from './domRender';

const loads = vi.hoisted(() => ({ n: 0 }));
vi.mock('./monaco', () => ({
  loadMonaco: () => {
    loads.n += 1;
    return Promise.reject(new Error('chunk is gone'));
  },
  monacoTheme: (mode: string) => mode,
  UNICODE_HIGHLIGHT: {},
}));
afterEach(cleanup);

it('keeps the simple view when the editor does not load, and tries again on a press', async () => {
  const { container } = await renderDom(
    createElement(MonacoDiff, {
      filePath: 'a.ts',
      language: 'typescript',
      original: 'one',
      modified: 'two',
      theme: 'dark',
      renderSideBySide: false,
      comments: [],
      onLineClick: () => undefined,
    } as unknown as Parameters<typeof MonacoDiff>[0]),
  );
  await waitFor(() => expect(container.textContent).toContain('could not be loaded'));
  expect(container.textContent).not.toContain('chunk is gone');
  expect(container.querySelector('.review-fast-diff-preview')?.textContent).toContain('two');
  expect(loads.n).toBe(1);
  await click(getButton('Try again'));
  await waitFor(() => expect(loads.n).toBe(2));
});

it('says that the editor is missing instead of showing an empty file', async () => {
  loads.n = 0;
  const { container } = await renderDom(
    createElement(MonacoEditor, {
      filePath: 'a.ts',
      language: 'typescript',
      value: 'one',
      theme: 'dark',
      onChange: () => undefined,
    }),
  );
  await waitFor(() => expect(container.textContent).toContain('Nothing in your file changed'));
  await click(getButton('Try again'));
  await waitFor(() => expect(loads.n).toBe(2));
});
