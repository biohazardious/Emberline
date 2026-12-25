import type { GitFileChange, GitFileDiff } from '@emberline/protocol';
import { useEffect, useState } from 'react';
import { errorMessage } from '../../api';
import { isEditableShortcutTarget } from '../../reviewShortcuts';
import { MonacoDiff } from '../MonacoDiff';
import { DrawingDiff, DrawingSwitch, isDrawing, PictureDiff } from '../review/PictureDiff';
import { detectLanguage } from '../../diffLanguage';
import { t, tx } from '../../i18n';

const noop = () => {};

/**
 * A list of changed files and the diff of the selected one, read on demand. Shared by the Commits
 * tab and Compare. `j` and `k` move through the files unless a field has the keyboard.
 */
export function GitDiffView({
  files,
  loadFile,
}: {
  files: GitFileChange[];
  loadFile: (path: string) => Promise<GitFileDiff>;
}) {
  const [selected, setSelected] = useState<string | null>(null);
  // The diff remembers the loader that read it: the same path in another commit or compare is not it.
  const [loaded, setLoaded] = useState<{ source: typeof loadFile; diff: GitFileDiff } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [lines, setLines] = useState(false);
  // The Review page keeps no stored preference, only side by side as its starting view.
  const sideBySide = true;

  const current = files.find((f) => f.path === selected)?.path ?? files[0]?.path ?? null;

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'j' && e.key !== 'k') return;
      if (e.ctrlKey || e.metaKey || e.altKey || isEditableShortcutTarget(e.target)) return;
      const at = files.findIndex((f) => f.path === current);
      const next = files[Math.min(files.length - 1, Math.max(0, at + (e.key === 'j' ? 1 : -1)))];
      if (next) setSelected(next.path);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [files, current]);

  useEffect(() => {
    if (current === null) return;
    let stale = false;
    setError(null);
    loadFile(current).then(
      (d) => {
        if (!stale) setLoaded({ source: loadFile, diff: d });
      },
      (e: unknown) => {
        if (!stale) setError(errorMessage(e));
      },
    );
    return () => {
      stale = true;
    };
  }, [current, loadFile]);

  if (files.length === 0) return <p className="muted">{t('No files changed.')}</p>;
  const shown = loaded?.source === loadFile && loaded.diff.path === current ? loaded.diff : null;

  return (
    <div className="git-diff">
      <ul className="git-files" aria-label={t('Changed files')}>
        {files.map((f) => (
          <li key={f.path}>
            <button
              type="button"
              className={`git-file${f.path === current ? ' active' : ''}`}
              aria-current={f.path === current ? 'true' : undefined}
              onClick={() => setSelected(f.path)}
            >
              <span className="git-file-path">{f.path}</span>
              {f.binary ? (
                <span className="muted small">{t('binary')}</span>
              ) : (
                <>
                  <span className="git-add">+{f.additions}</span>
                  <span className="git-del">−{f.deletions}</span>
                </>
              )}
            </button>
          </li>
        ))}
      </ul>
      <div className="git-diff-pane">
        {shown && isDrawing(shown.path) && !shown.binary && !shown.truncated && (
          <div>
            <DrawingSwitch lines={lines} onChange={setLines} />
          </div>
        )}
        {error !== null ? (
          <p className="muted">{t('Could not load this file: {error}', { error })}</p>
        ) : shown === null ? (
          <p className="muted">{t('Loading…')}</p>
        ) : shown.picture ? (
          <PictureDiff path={shown.path} picture={shown.picture} />
        ) : shown.binary ? (
          <p className="muted">{t('Binary file')}</p>
        ) : shown.truncated ? (
          <p className="muted">{t('Too large to show (over 1 MiB)')}</p>
        ) : isDrawing(shown.path) && !lines ? (
          <DrawingDiff {...shown} />
        ) : (
          <MonacoDiff
            filePath={shown.path}
            language={detectLanguage(shown.path)}
            original={shown.original}
            modified={shown.modified}
            renderSideBySide={sideBySide}
            comments={[]}
            onLineClick={noop}
            onFocusComment={noop}
            hint={<>{tx('<kbd>j</kbd>/<kbd>k</kbd> files', { kbd: <kbd className="kbd" /> })}</>}
          />
        )}
      </div>
    </div>
  );
}
