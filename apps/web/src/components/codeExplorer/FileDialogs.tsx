import type {
  WorkspaceFileEntry,
  WorkspaceFileOperation,
  WorkspaceFileOperationResponse,
} from '@emberline/protocol';
import { Folder, FolderPlus } from 'lucide-react';
import { type FormEvent, type ReactNode, useEffect, useRef, useState } from 'react';
import { errorMessage } from '../../api';
import { fileName, targetFolders } from '../../fileSelection';
import { t, tx } from '../../i18n';
import { Modal } from '../ui/Modal';
import { SearchInput } from '../ui/SearchInput';

export type FileDialog =
  | { kind: 'delete'; paths: string[] }
  | { kind: 'rename'; path: string }
  | { kind: 'copy' | 'move'; paths: string[] };

type Conflict = Extract<WorkspaceFileOperation, { action: 'copy' | 'move' }>['onConflict'];

const LISTED = 8;
const FOLDER_SEARCH_ID = 'folder-search';

export function PathList({ paths }: { paths: readonly string[] }) {
  return (
    <ul className="modal-list mono code-file-paths">
      {paths.slice(0, LISTED).map((path) => (
        <li key={path}>{path}</li>
      ))}
      {paths.length > LISTED && <li>{t('and {count} more', { count: paths.length - LISTED })}</li>}
    </ul>
  );
}

/** Asks what a file operation still needs to know: a name, a folder, or a yes. */
export function FileDialogs({
  dialog,
  entries,
  unsaved,
  agentWorking,
  run,
  onClose,
}: {
  dialog: FileDialog;
  entries: readonly WorkspaceFileEntry[];
  /** Open files with changes that were not saved. */
  unsaved: readonly string[];
  /** An agent works in these very files right now. */
  agentWorking: boolean;
  /** Does it; rejects with what went wrong. */
  run: (operation: WorkspaceFileOperation) => Promise<WorkspaceFileOperationResponse>;
  onClose: () => void;
}) {
  const [name, setName] = useState(dialog.kind === 'rename' ? fileName(dialog.path) : '');
  const [filter, setFilter] = useState('');
  const [folder, setFolder] = useState<string | null>(null);
  const [conflicts, setConflicts] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // A dialog takes the focus only once it is open, so autoFocus would come too early.
  const primary = useRef<HTMLButtonElement>(null);
  const field = useRef<HTMLInputElement>(null);
  const asking = conflicts.length > 0;
  useEffect(() => {
    (field.current ?? primary.current)?.focus();
    // On a phone the keyboard would cover the folders.
    if (window.matchMedia?.('(hover: hover)').matches) document.getElementById(FOLDER_SEARCH_ID)?.focus();
  }, [asking]);

  const go = async (operation: WorkspaceFileOperation) => {
    setBusy(true);
    setError(null);
    try {
      const res = await run(operation);
      if (res.conflicts.length === 0) return onClose();
      setConflicts(res.conflicts);
    } catch (err) {
      setError(errorMessage(err));
    }
    setBusy(false);
  };

  const isFolder = (path: string) => entries.some((e) => e.path === path && e.kind === 'directory');
  const lost = (paths: readonly string[]) =>
    unsaved.filter((open) => paths.some((path) => open === path || open.startsWith(`${path}/`)));
  const notes = (gone: readonly string[]) => (
    <>
      {gone.length > 0 && (
        <p className="code-file-warning">
          {t('Unsaved changes are lost: {list}', { list: gone.map(fileName).join(', ') })}
        </p>
      )}
      {agentWorking && (
        <p className="code-file-warning">{t('An agent is working in these files right now.')}</p>
      )}
      {error && (
        <p className="code-file-error" role="alert">
          {error}
        </p>
      )}
    </>
  );
  const cancel = (
    <button type="button" className="btn" onClick={onClose}>
      {t('Cancel')}
    </button>
  );
  const frame = (title: string, onSubmit: () => void, content: ReactNode) => (
    <Modal id="file-dialog" title={title} onClose={onClose}>
      <form
        className="code-file-form"
        onSubmit={(e: FormEvent) => {
          e.preventDefault();
          onSubmit();
        }}
      >
        {content}
      </form>
    </Modal>
  );

  if (dialog.kind === 'delete') {
    const { paths } = dialog;
    const one = paths.length === 1 ? paths[0]! : null;
    return frame(
      one !== null
        ? t('Delete {name}?', { name: fileName(one) })
        : t('Delete {count} items?', { count: paths.length }),
      () => void go({ action: 'delete', paths }),
      <>
        {one === null && <PathList paths={paths} />}
        <p>
          {one !== null && isFolder(one)
            ? t('Everything in the folder goes with it. You can undo this right after.')
            : t('You can undo this right after.')}
        </p>
        {notes(lost(paths))}
        <div className="modal-actions">
          <button ref={primary} type="submit" className="btn danger" disabled={busy}>
            {t('Delete')}
          </button>
          {cancel}
        </div>
      </>,
    );
  }

  if (dialog.kind === 'rename') {
    const next = name.trim();
    const { path } = dialog;
    return frame(
      t('Rename {name}', { name: fileName(path) }),
      () => {
        if (next && next !== fileName(path)) void go({ action: 'rename', path, name: next });
      },
      <>
        <label className="modal-field">
          {t('New name')}
          <input
            className="input mono"
            ref={field}
            value={name}
            autoCapitalize="none"
            autoComplete="off"
            spellCheck={false}
            // The part before the ending is what mostly changes.
            onFocus={(e) => {
              const dot = e.target.value.lastIndexOf('.');
              e.target.setSelectionRange(0, dot > 0 ? dot : e.target.value.length);
            }}
            onChange={(e) => setName(e.target.value)}
          />
        </label>
        {notes([])}
        <div className="modal-actions">
          <button
            type="submit"
            className="btn btn-primary"
            disabled={busy || !next || next === fileName(path)}
          >
            {t('Rename')}
          </button>
          {cancel}
        </div>
      </>,
    );
  }

  const { kind: action, paths } = dialog;
  const send = (to: string, onConflict: Conflict) => void go({ action, paths, to, onConflict });

  if (conflicts.length > 0 && folder !== null) {
    return frame(
      conflicts.length === 1
        ? t('{name} is already there', { name: fileName(conflicts[0]!) })
        : t('{count} names are already there', { count: conflicts.length }),
      () => send(folder, 'keep_both'),
      <>
        {conflicts.length > 1 && <PathList paths={conflicts} />}
        <p>
          {conflicts.some(isFolder)
            ? t('A replaced folder goes as a whole, it is not merged. You can undo this right after.')
            : t('You can undo this right after.')}
        </p>
        {notes(lost(conflicts))}
        <div className="modal-actions">
          <button ref={primary} type="submit" className="btn btn-primary" disabled={busy}>
            {t('Keep both')}
          </button>
          <button
            type="button"
            className="btn danger"
            disabled={busy}
            onClick={() => send(folder, 'replace')}
          >
            {t('Replace')}
          </button>
          <button type="button" className="btn" disabled={busy} onClick={() => send(folder, 'skip')}>
            {t('Skip')}
          </button>
          {cancel}
        </div>
      </>,
    );
  }

  const wanted = filter
    .trim()
    .replace(/\\/g, '/')
    .replace(/^\/+|\/+$/g, '');
  const folders = targetFolders(entries, paths, action);
  const shown = folders.filter((path) => path.toLowerCase().includes(wanted.toLowerCase()));
  const isNew = wanted !== '' && !entries.some((e) => e.path === wanted);
  const choices = isNew ? [...shown, wanted] : shown;
  const chosen = folder !== null && choices.includes(folder) ? folder : null;
  const one = paths.length === 1 ? fileName(paths[0]!) : null;
  const title =
    action === 'copy'
      ? one !== null
        ? t('Copy {name} to…', { name: one })
        : t('Copy {count} items to…', { count: paths.length })
      : one !== null
        ? t('Move {name} to…', { name: one })
        : t('Move {count} items to…', { count: paths.length });
  return frame(
    title,
    () => {
      if (chosen !== null) send(chosen, 'ask');
    },
    <>
      <SearchInput
        id={FOLDER_SEARCH_ID}
        ariaLabel={t('Find or name a folder')}
        placeholder={t('Find or name a folder')}
        value={filter}
        onChange={setFilter}
        onEnter={() => {
          if (choices.length > 0) setFolder(choices[0]!);
        }}
      />
      <div className="code-folder-list" role="radiogroup" aria-label={t('Folder')}>
        {choices.map((path, i) => (
          <label key={path} className="code-folder-choice">
            <input type="radio" name="folder" checked={chosen === path} onChange={() => setFolder(path)} />
            {isNew && i === choices.length - 1 ? (
              <>
                <FolderPlus className="icon" aria-hidden />
                <span>{tx('New folder {name}', { name: <span className="mono">{path}</span> })}</span>
              </>
            ) : (
              <>
                <Folder className="icon" aria-hidden />
                <span className={path ? 'mono' : undefined}>{path || t('Project root')}</span>
              </>
            )}
          </label>
        ))}
      </div>
      {notes([])}
      <div className="modal-actions">
        <button type="submit" className="btn btn-primary" disabled={busy || chosen === null}>
          {action === 'copy' ? t('Copy here') : t('Move here')}
        </button>
        {cancel}
      </div>
    </>,
  );
}
