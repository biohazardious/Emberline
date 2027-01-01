import type * as Monaco from 'monaco-editor';
import { useEffect, useId, useRef, useState } from 'react';
import { t } from '../i18n';
import { loadMonaco, UNICODE_HIGHLIGHT } from '../monaco';
import { ViewLoadingState } from './ErrorBoundary';

/** A place to go to; a new object goes there again. */
export interface EditorPlace {
  line: number;
  column: number;
  length: number;
}

function goTo(editor: Monaco.editor.IStandaloneCodeEditor, { line, column, length }: EditorPlace): void {
  // It may have been hidden until now.
  editor.layout();
  editor.setSelection({
    startLineNumber: line,
    startColumn: column,
    endLineNumber: line,
    endColumn: column + length,
  });
  editor.revealLineInCenter(line);
}

export function MonacoEditor({
  filePath,
  language,
  value,
  theme,
  readOnly = false,
  place,
  onChange,
}: {
  filePath: string;
  language: string;
  value: string;
  theme: string;
  readOnly?: boolean;
  place?: EditorPlace;
  onChange: (next: string) => void;
}) {
  const containerRef = useRef<HTMLDivElement>(null);
  const wayOutRef = useRef<HTMLParagraphElement>(null);
  const wayOutId = useId();
  const editorRef = useRef<Monaco.editor.IStandaloneCodeEditor | null>(null);
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;
  // The editor is (re)created per file/language/theme with the value at that moment; later edits
  // flow in through the effect below, so the creation effect reads the value from a ref.
  const valueRef = useRef(value);
  valueRef.current = value;
  const readOnlyRef = useRef(readOnly);
  readOnlyRef.current = readOnly;

  const placeRef = useRef(place);
  placeRef.current = place;

  const [load, setLoad] = useState<'loading' | 'done' | 'failed'>('loading');
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let cancelled = false;
    let model: Monaco.editor.ITextModel | null = null;
    let sub: Monaco.IDisposable | null = null;

    const show = (monaco: typeof Monaco) => {
      if (cancelled || !containerRef.current) return;
      model = monaco.editor.createModel(valueRef.current, language);
      const editor = monaco.editor.create(containerRef.current, {
        model,
        theme,
        automaticLayout: true,
        minimap: { enabled: true },
        fontSize: 13,
        fontFamily: "'Geist Mono Variable', ui-monospace, SFMono-Regular, monospace",
        scrollBeyondLastLine: false,
        wordWrap: 'on',
        readOnly: readOnlyRef.current,
        unicodeHighlight: UNICODE_HIGHLIGHT,
        // No list of the file's own words popping up while typing.
        wordBasedSuggestions: 'off',
      });
      sub = editor.onDidChangeModelContent(() => {
        onChangeRef.current(editor.getValue());
      });
      // The same keys as in a terminal: Tab indents here.
      editor.onKeyDown(({ browserEvent: e }) => {
        if (e.key !== 'Enter' || !e.ctrlKey || !e.shiftKey) return;
        e.preventDefault();
        e.stopPropagation();
        wayOutRef.current?.focus();
      });
      editorRef.current = editor;
      if (placeRef.current) goTo(editor, placeRef.current);
      setLoad('done');
    };
    loadMonaco()
      .then(show)
      .catch(() => {
        if (!cancelled) setLoad('failed');
      });

    return () => {
      cancelled = true;
      sub?.dispose();
      editorRef.current?.dispose();
      editorRef.current = null;
      model?.dispose();
    };
  }, [filePath, language, theme, attempt]);

  useEffect(() => {
    editorRef.current?.updateOptions({ readOnly });
  }, [readOnly]);

  useEffect(() => {
    const editor = editorRef.current;
    if (editor && editor.getValue() !== value) {
      editor.setValue(value);
    }
  }, [value]);

  // For a file that is open already; another one goes there once its editor is made.
  useEffect(() => {
    if (place && editorRef.current) goTo(editorRef.current, place);
  }, [place]);

  return (
    <>
      {load === 'loading' && <ViewLoadingState label={t('Loading the editor…')} />}
      {load === 'failed' && (
        <div className="banner banner-warn banner-actions" role="alert">
          <span>{t('The editor could not be loaded. Nothing in your file changed.')}</span>
          <button
            type="button"
            className="btn btn-sm"
            onClick={() => {
              setLoad('loading');
              setAttempt((n) => n + 1);
            }}
          >
            {t('Try again')}
          </button>
          <button type="button" className="btn btn-sm btn-ghost" onClick={() => window.location.reload()}>
            {t('Reload page')}
          </button>
        </div>
      )}
      <div className="code-editor">
        <div ref={containerRef} className="code-editor-text" role="group" aria-describedby={wayOutId} />
        <p id={wayOutId} ref={wayOutRef} tabIndex={-1} className="code-editor-way-out wide-only">
          {t('Tab indents. Ctrl+Shift+Enter leaves the editor.')}
        </p>
      </div>
    </>
  );
}
