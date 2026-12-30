import type * as Monaco from 'monaco-editor';
import { createMonacoWorker } from './monacoWorker';

/** Lookalike and invisible characters stay marked; the letters of Turkish, such as ı, are not lookalikes. */
export const UNICODE_HIGHLIGHT: Monaco.editor.IUnicodeHighlightOptions = {
  allowedLocales: { _os: true, _vscode: true, tr: true },
};

let monacoPromise: Promise<typeof Monaco> | null = null;

/** Loads Monaco once (code-split) and registers the Emberline light and dark editor themes. */
export function loadMonaco(): Promise<typeof Monaco> {
  if (!monacoPromise) {
    const globalScope = globalThis as unknown as {
      MonacoEnvironment?: { getWorker: (moduleId: string, label: string) => Worker };
    };
    globalScope.MonacoEnvironment ??= { getWorker: (_moduleId, label) => createMonacoWorker(label) };
    monacoPromise = import('monaco-editor').then((monaco) => {
      monaco.editor.defineTheme('emberline-dark', {
        base: 'vs-dark',
        inherit: true,
        rules: [],
        colors: {
          'editor.background': '#181715',
          'editor.lineHighlightBackground': '#211f1d',
          'editorGutter.background': '#181715',
          'diffEditor.insertedTextBackground': '#22c55e18',
          'diffEditor.removedTextBackground': '#ef444418',
          'diffEditor.insertedLineBackground': '#22c55e12',
          'diffEditor.removedLineBackground': '#ef444412',
          'editorLineNumber.foreground': '#8a837b',
          'editorLineNumber.activeForeground': '#ff6b2b',
        },
      });
      monaco.editor.defineTheme('emberline-light', {
        base: 'vs',
        inherit: true,
        rules: [],
        colors: {
          'editor.background': '#ffffff',
          'editor.lineHighlightBackground': '#f5f4f2',
          'editorGutter.background': '#ffffff',
          'diffEditor.insertedTextBackground': '#16a34a22',
          'diffEditor.removedTextBackground': '#dc262622',
          'diffEditor.insertedLineBackground': '#16a34a12',
          'diffEditor.removedLineBackground': '#dc262612',
          'editorLineNumber.foreground': '#827b73',
          'editorLineNumber.activeForeground': '#c2410c',
        },
      });
      return monaco;
    });
    // The next one to ask tries again.
    monacoPromise.catch(() => (monacoPromise = null));
  }
  return monacoPromise;
}

export const monacoTheme = (mode: 'dark' | 'light') =>
  mode === 'light' ? 'emberline-light' : 'emberline-dark';
