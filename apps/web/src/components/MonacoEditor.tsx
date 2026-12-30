import type * as Monaco from 'monaco-editor';
import { useEffect, useRef, useState } from 'react';
import { t } from '../i18n';
import { loadMonaco, UNICODE_HIGHLIGHT } from '../monaco';
import { ViewLoadingState } from './ErrorBoundary';

export function MonacoEditor({
  filePath,
  language,
  value,
  theme,
  readOnly = false,
  onChange,
}: {
  filePath: string;
  language: string;
  value: string;
  theme: string;
  readOnly?: boolean;
  onChange: (next: string) => void;
}) {
  const containerRef = useRef<HTMLDivElement>(null);
  const editorRef = useRef<Monaco.editor.IStandaloneCodeEditor | null>(null);
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;
  // The editor is (re)created per file/language/theme with the value at that moment; later edits
  // flow in through the effect below, so the creation effect reads the value from a ref.
  const valueRef = useRef(value);
  valueRef.current = value;
  const readOnlyRef = useRef(readOnly);
  readOnlyRef.current = readOnly;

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
      editorRef.current = editor;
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
      <div ref={containerRef} style={{ width: '100%', height: '100%' }} />
    </>
  );
}
