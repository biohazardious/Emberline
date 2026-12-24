// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';

const EditorWorker = vi.hoisted(() => class EditorWorker {});
vi.mock('monaco-editor/esm/vs/editor/editor.worker?worker', () => ({ default: EditorWorker }));

import { createMonacoWorker } from './monacoWorker';
import { translateFoldedLines } from './monacoFoldedLines';

vi.mock('./i18n', () => ({
  t: (text: string, values?: { count?: string }) => `tr:${text.replace('{count}', values?.count ?? '')}`,
}));

afterEach(() => vi.unstubAllGlobals());

describe('createMonacoWorker', () => {
  it("gives Monaco's own worker, which computes the diffs, and a silent one for a language", () => {
    const Silent = class {};
    vi.stubGlobal('Worker', Silent);
    expect(createMonacoWorker('editorWorkerService')).toBeInstanceOf(EditorWorker);
    expect(createMonacoWorker('typescript')).toBeInstanceOf(Silent);
  });
});

describe('translateFoldedLines', () => {
  const bar = (count: number) =>
    `<div class="diff-hidden-lines"><div class="top" title="Click or drag to show more above"></div>
     <span title="Double click to unfold">${count} hidden lines</span></div>`;
  const texts = (root: HTMLElement) => [...root.querySelectorAll('span')].map((el) => el.textContent);

  it('translates the bars there are and those Monaco draws later, and leaves code alone', async () => {
    const root = document.createElement('div');
    root.innerHTML = `${bar(57)}<p><span>9 hidden lines</span></p>`;
    const stop = translateFoldedLines(root);
    expect(texts(root)).toEqual(['tr:57 hidden lines', '9 hidden lines']);
    expect(root.querySelector<HTMLElement>('.top')!.title).toBe('tr:Click or drag to show more above');

    root.insertAdjacentHTML('beforeend', bar(131));
    await vi.waitFor(() => expect(texts(root).at(-1)).toBe('tr:131 hidden lines'));
    stop();
  });
});
