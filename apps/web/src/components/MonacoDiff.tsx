import type { ReviewComment } from '@emberline/protocol';
import type * as Monaco from 'monaco-editor';
import { type ReactNode, useEffect, useMemo, useRef, useState } from 'react';
import './monaco-diff.css';
import { useThemeMode } from '../hooks/useThemeMode';
import { loadMonaco, monacoTheme, UNICODE_HIGHLIGHT } from '../monaco';
import { type DiffLine, diffHunks, firstLines, placeOf } from '../diffLines';
import { glyphHoverText } from '../reviewComments';
import { LazyMonacoModelPool } from './review/monacoModelPool';
import { translateFoldedLines } from '../monacoFoldedLines';
import { t, tx } from '../i18n';

const PREVIEW_LINE_CAP = 140;
/** A second press within this time belongs to the first. */
const DOUBLE_CLICK_MS = 300;

interface Props {
  filePath: string;
  language: string;
  original: string;
  modified: string;
  patch?: string;
  renderSideBySide: boolean;
  /** Unresolved comments on this file; line comments get a glyph in the margin (coloured by priority). */
  comments: ReviewComment[];
  /** A click on a line that has no comment glyph starts a line comment there. */
  onLineClick: (line: number, side: 'modified' | 'original') => void;
  /** A click on a comment glyph focuses that comment's chip. */
  onFocusComment: (id: string) => void;
  /** Tracks cursor/line selection so keyboard `c` attaches to the active line. */
  onActiveLineChange?: (pos: { line: number; side: 'modified' | 'original' } | null) => void;
  /** Scrolls the diff editor to a specific line when jumping to a comment. */
  revealTarget?: { line: number; side: 'modified' | 'original'; nonce: number } | null;
  /** The next file's diff is loading: this one stays on screen, covered, until it arrives. */
  pending?: boolean;
  /** Hidden but kept alive (the selected file is binary or failed to load), so it is not rebuilt. */
  hidden?: boolean;
  /**
   * The keys line above the diff; the Review page's (comments and their keys) by default. A page
   * without comments (the Git page) names only the keys it has.
   */
  hint?: ReactNode;
}

/**
 * A file that is new or gone always ends in a newline here, whose empty last line is the one line both
 * versions have. Without it Monaco marks an empty line as removed above a new file, or as added.
 */
function endedAlike(before: string, after: string): [string, string] {
  const end = (text: string) => (text === '' || text.endsWith('\n') ? text : `${text}\n`);
  return before === '' || after === '' ? [end(before), end(after)] : [before, after];
}

export function MonacoDiff({
  filePath,
  language,
  original: before,
  modified: after,
  patch,
  renderSideBySide,
  comments,
  onLineClick,
  onFocusComment,
  onActiveLineChange,
  revealTarget,
  pending = false,
  hidden = false,
  hint,
}: Props) {
  const [original, modified] = endedAlike(before, after);
  const containerRef = useRef<HTMLDivElement>(null);
  const diffEditorRef = useRef<Monaco.editor.IStandaloneDiffEditor | null>(null);
  const poolRef = useRef<LazyMonacoModelPool<Monaco.editor.ITextModel> | null>(null);
  const [ready, setReady] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  /** Counts the presses on Try again. */
  const [attempt, setAttempt] = useState(0);

  const commentsRef = useRef(comments);
  commentsRef.current = comments;
  const handlersRef = useRef({ onLineClick, onFocusComment, onActiveLineChange });
  handlersRef.current = { onLineClick, onFocusComment, onActiveLineChange };
  const initialSideBySideRef = useRef(renderSideBySide);
  const initialContentRef = useRef({ filePath, language, original, modified });
  initialContentRef.current = { filePath, language, original, modified };

  const decorationsRef = useRef<{
    original: Monaco.editor.IEditorDecorationsCollection;
    modified: Monaco.editor.IEditorDecorationsCollection;
  } | null>(null);

  const themeMode = useThemeMode();
  const themeRef = useRef(themeMode);
  themeRef.current = themeMode;

  useEffect(() => {
    if (ready) void loadMonaco().then((monaco) => monaco.editor.setTheme(monacoTheme(themeMode)));
  }, [themeMode, ready]);

  const applyDecorations = useRef(() => {});
  applyDecorations.current = () => {
    if (!decorationsRef.current) return;
    for (const side of ['original', 'modified'] as const) {
      decorationsRef.current[side].set(
        commentsRef.current.flatMap((c) =>
          c.side === side && c.currentLine !== null && c.currentLine !== undefined
            ? [
                {
                  range: {
                    startLineNumber: c.currentLine,
                    startColumn: 1,
                    endLineNumber: c.currentLine,
                    endColumn: 1,
                  },
                  options: {
                    glyphMarginClassName: `comment-glyph comment-glyph-${c.priority}`,
                    glyphMarginHoverMessage: {
                      value: glyphHoverText(c),
                      isTrusted: false,
                      supportHtml: false,
                    },
                  },
                },
              ]
            : [],
        ),
      );
    }
  };

  useEffect(() => {
    let cancelled = false;
    let disposeSubs: (() => void) | null = null;
    let rafId = 0;
    let idleTimer: ReturnType<typeof setTimeout> | null = null;

    const mountMonaco = () => {
      void loadMonaco()
        .then((monaco) => {
          if (cancelled || !containerRef.current) return;

          const diffEditor = monaco.editor.createDiffEditor(containerRef.current, {
            theme: monacoTheme(themeRef.current),
            readOnly: true,
            originalEditable: false,
            renderSideBySide: initialSideBySideRef.current,
            automaticLayout: true,
            minimap: { enabled: false },
            renderOverviewRuler: false,
            scrollBeyondLastLine: false,
            maxComputationTime: 1000,
            diffWordWrap: 'off',
            fontSize: 13,
            lineHeight: 19,
            fontFamily: "'Geist Mono Variable', ui-monospace, SFMono-Regular, Menlo, monospace",
            renderIndicators: true,
            glyphMargin: true,
            padding: { top: 8, bottom: 8 },
            unicodeHighlight: UNICODE_HIGHLIGHT,
            // Long unchanged parts fold away, so a small change in a long file is on screen at once.
            hideUnchangedRegions: { enabled: true },
          });
          const stopTranslating = translateFoldedLines(containerRef.current);

          const pool = new LazyMonacoModelPool<Monaco.editor.ITextModel>(monaco.editor, 12);
          const cur = initialContentRef.current;
          const pair = pool.acquire(`${cur.filePath}\0${cur.language}`, {
            original: cur.original,
            modified: cur.modified,
            language: cur.language,
          });
          diffEditor.setModel({ original: pair.original, modified: pair.modified });

          const modEditor = diffEditor.getModifiedEditor();
          const origEditor = diffEditor.getOriginalEditor();

          // Monaco's own options for these names are lost each time it lays the diff out again.
          const keepName = (side: Monaco.editor.ICodeEditor, ariaLabel: string) => {
            const set = () => {
              if (side.getRawOptions().ariaLabel !== ariaLabel) side.updateOptions({ ariaLabel });
            };
            set();
            return side.onDidChangeConfiguration(set);
          };
          const subNames = [keepName(origEditor, t('Before')), keepName(modEditor, t('After'))];

          const { MouseTargetType } = monaco.editor;
          const notALine = new Set([
            MouseTargetType.GUTTER_VIEW_ZONE,
            MouseTargetType.CONTENT_VIEW_ZONE,
            MouseTargetType.OVERLAY_WIDGET,
          ]);
          const lineAt = (e: Monaco.editor.IEditorMouseEvent) =>
            // The bar over folded lines, and removed lines shown inline, are not lines of this side.
            notALine.has(e.target.type) ? undefined : e.target.position?.lineNumber;
          let pressed: { line: number; side: 'modified' | 'original' } | null = null;
          let clickTimer: ReturnType<typeof setTimeout> | undefined;
          const onDown = (side: 'modified' | 'original') => (e: Monaco.editor.IEditorMouseEvent) => {
            clearTimeout(clickTimer);
            const line = lineAt(e);
            pressed = line && e.event.leftButton ? { line, side } : null;
            if (line) handlersRef.current.onActiveLineChange?.({ line, side });
          };
          const onUp = (side: 'modified' | 'original') => (e: Monaco.editor.IEditorMouseEvent) => {
            const line = lineAt(e);
            const clicked = line !== undefined && pressed?.line === line && pressed.side === side;
            pressed = null;
            if (!clicked) return;
            if (e.target.type === MouseTargetType.GUTTER_GLYPH_MARGIN) {
              const hit = commentsRef.current.find(
                (c) => c.side === side && (c.currentLine ?? null) === line,
              );
              if (hit) {
                handlersRef.current.onFocusComment(hit.id);
                return;
              }
            }
            if (e.target.type !== MouseTargetType.CONTENT_TEXT) {
              handlersRef.current.onLineClick(line, side);
              return;
            }
            // On the text itself a second press selects a word, and a pull selects more: that is for copying.
            const editor = side === 'modified' ? modEditor : origEditor;
            const model = editor.getModel();
            clickTimer = setTimeout(() => {
              if (editor.getModel() !== model) return;
              if (editor.getSelection()?.isEmpty() !== false) handlersRef.current.onLineClick(line, side);
            }, DOUBLE_CLICK_MS);
          };

          const subsMouse = [
            modEditor.onMouseDown(onDown('modified')),
            origEditor.onMouseDown(onDown('original')),
            modEditor.onMouseUp(onUp('modified')),
            origEditor.onMouseUp(onUp('original')),
          ];
          const subCursorMod = modEditor.onDidChangeCursorPosition((e) => {
            handlersRef.current.onActiveLineChange?.({ line: e.position.lineNumber, side: 'modified' });
          });
          const subCursorOrig = origEditor.onDidChangeCursorPosition((e) => {
            handlersRef.current.onActiveLineChange?.({ line: e.position.lineNumber, side: 'original' });
          });

          decorationsRef.current = {
            original: origEditor.createDecorationsCollection([]),
            modified: modEditor.createDecorationsCollection([]),
          };

          diffEditorRef.current = diffEditor;
          poolRef.current = pool;
          applyDecorations.current();
          setReady(true);

          disposeSubs = () => {
            clearTimeout(clickTimer);
            for (const sub of subsMouse) sub.dispose();
            subCursorMod.dispose();
            subCursorOrig.dispose();
            for (const sub of subNames) sub.dispose();
            stopTranslating();
          };
        })
        .catch((err: unknown) => {
          if (!cancelled) {
            setLoadError(err instanceof Error ? err.message : String(err));
          }
        });
    };

    // Yield post-paint so the fast diff preview settles before Monaco's bundle executes.
    rafId = window.requestAnimationFrame(() => {
      idleTimer = setTimeout(mountMonaco, 180);
    });

    return () => {
      cancelled = true;
      window.cancelAnimationFrame(rafId);
      if (idleTimer !== null) clearTimeout(idleTimer);
      disposeSubs?.();
      decorationsRef.current = null;
      const editor = diffEditorRef.current;
      const pool = poolRef.current;
      diffEditorRef.current = null;
      poolRef.current = null;
      if (pool) {
        pool.disposeAll(() => editor?.setModel(null));
      }
      if (editor) {
        editor.dispose();
      }
    };
  }, [attempt]);

  useEffect(() => {
    if (diffEditorRef.current) {
      diffEditorRef.current.updateOptions({ renderSideBySide });
    }
  }, [renderSideBySide]);

  useEffect(() => {
    if (!ready || !diffEditorRef.current || !poolRef.current) return;
    const editor = diffEditorRef.current;
    const pair = poolRef.current.acquire(`${filePath}\0${language}`, { original, modified, language }, () =>
      editor.setModel(null),
    );
    const current = editor.getModel();
    if (!current || current.original !== pair.original || current.modified !== pair.modified) {
      editor.setModel({ original: pair.original, modified: pair.modified });
    }
    applyDecorations.current();
  }, [ready, filePath, language, original, modified]);

  useEffect(() => {
    if (ready) applyDecorations.current();
  }, [ready, comments, original, modified]);

  useEffect(() => {
    if (!ready || !revealTarget || !diffEditorRef.current) return;
    const diffEditor = diffEditorRef.current;
    const targetEditor =
      revealTarget.side === 'original' ? diffEditor.getOriginalEditor() : diffEditor.getModifiedEditor();
    const reveal = () => {
      // The cursor first: it unfolds the line, which moves it.
      targetEditor.setPosition({ lineNumber: revealTarget.line, column: 1 });
      targetEditor.revealLineInCenter(revealTarget.line);
    };
    if (diffEditor.getLineChanges() !== null) {
      reveal();
      return;
    }
    // Lines fold once the diff is computed; a cursor set before that would not unfold its line.
    const sub = diffEditor.onDidUpdateDiff(() => {
      sub.dispose();
      reveal();
    });
    return () => sub.dispose();
  }, [ready, revealTarget]);

  const previewLines = useMemo((): DiffLine[] => {
    if (ready) return [];
    const hunks = diffHunks({ patch: patch ?? '', original, modified });
    if (hunks.length > 0) return firstLines(hunks, PREVIEW_LINE_CAP).flatMap((hunk) => hunk.lines);
    return modified
      .split('\n')
      .slice(0, PREVIEW_LINE_CAP)
      .map((text, i) => ({ kind: 'context', original: null, modified: i + 1, text }));
  }, [ready, patch, modified, original]);

  return (
    <div
      className="monaco-diff-shell"
      data-diff-file={filePath}
      data-monaco-ready={ready ? 'true' : 'false'}
      hidden={hidden}
    >
      <p className="monaco-diff-hint">
        {hint ?? (
          <>
            {tx(
              'Click a line to comment. <kbd>j</kbd> and <kbd>k</kbd> move between files, {kbd2} shows all keys.',
              { kbd: <kbd className="kbd" />, kbd2: <kbd className="kbd">?</kbd> },
            )}
          </>
        )}
      </p>

      {loadError && (
        <div className="banner banner-warn banner-actions" role="alert" title={loadError}>
          <span>{t('The full view of the changes could not be loaded. This is a simple one.')}</span>
          <button
            type="button"
            className="btn btn-sm"
            onClick={() => {
              setLoadError(null);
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

      <div className="monaco-diff-stage">
        {!ready && (
          <div
            className="review-fast-diff-preview mono"
            role="region"
            aria-label={t('Diff preview for {filePath}', { filePath })}
          >
            {previewLines.map((line, idx) => {
              const place = placeOf(line);
              return (
                <div
                  key={idx}
                  className={`review-fast-diff-line review-fast-diff-${line.kind}`}
                  onClick={() => {
                    if (!window.getSelection()?.toString()) onLineClick(place.line, place.side);
                  }}
                >
                  <span className="review-fast-diff-ln">{place.line}</span>
                  <span className="review-fast-diff-code">
                    {{ added: '+', deleted: '-', context: ' ' }[line.kind]}
                    {line.text}
                  </span>
                </div>
              );
            })}
          </div>
        )}

        <div ref={containerRef} className="monaco-diff-canvas" />

        {pending && (
          <div className="monaco-diff-pending" role="status">
            {t('Loading the file…')}
          </div>
        )}
      </div>
    </div>
  );
}
