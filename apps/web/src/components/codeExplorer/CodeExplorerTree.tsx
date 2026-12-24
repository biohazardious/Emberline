import type { WorkspaceFileEntry } from '@emberline/protocol';
import {
  Check,
  ChevronDown,
  ChevronRight,
  Copy,
  CopyPlus,
  Download,
  FilePlus,
  FileText,
  Folder,
  FolderInput,
  FolderOpen,
  FolderPlus,
  ListChecks,
  PencilLine,
  Plus,
  RefreshCw,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import {
  type FormEvent,
  type KeyboardEvent,
  type MouseEvent,
  type PointerEvent,
  type ReactNode,
  useEffect,
  useRef,
  useState,
} from 'react';
import { canChange, folderOf, rangeBetween } from '../../fileSelection';
import { MoreMenu, type MoreMenuItem } from '../ui/MoreMenu';
import { SearchInput } from '../ui/SearchInput';
import { ViewErrorBanner, ViewLoadingState } from '../ErrorBoundary';
import { describeFileType, FileTypeIcon, formatBytes, getFileDownloadUrl } from './fileTypes';
import type { FileDialog } from './FileDialogs';
import { FileSelectBar } from './FileSelectBar';
import { t } from '../../i18n';

export const FILE_SEARCH_ID = 'code-file-search';
/** A finger that rests this long on a row picks it. */
const LONG_PRESS_MS = 450;
const LONG_PRESS_SLIP_PX = 10;
/**
 * Lifting the finger after a long press may click what is under it by then, such as the bar that has
 * just appeared there. The next press counts again.
 */
function ignoreNextClick(): void {
  const swallow = (event: Event) => {
    event.preventDefault();
    event.stopPropagation();
    stop();
  };
  const stop = () => {
    window.removeEventListener('click', swallow, true);
    window.removeEventListener('pointerdown', stop, true);
  };
  window.addEventListener('click', swallow, true);
  window.addEventListener('pointerdown', stop, true);
}

const ROW_NAME = '.code-tree-row-name';

export function CodeExplorerTree({
  projectId,
  targetId,
  allEntries,
  visibleEntries,
  loading,
  hasData,
  hasError,
  loadError,
  filterText,
  onFilterTextChange,
  openDirs,
  onToggleDir,
  activePath,
  onOpenFile,
  picked,
  onPick,
  busy,
  onAsk,
  onDuplicate,
  notice,
  onRefresh,
  uploading,
  uploadTargetDir,
  onUploadTargetDirChange,
  onUploadFiles,
  onCreate,
}: {
  projectId: string;
  targetId: string;
  allEntries: WorkspaceFileEntry[];
  visibleEntries: WorkspaceFileEntry[];
  loading: boolean;
  hasData: boolean;
  hasError: boolean;
  loadError?: unknown;
  filterText: string;
  onFilterTextChange: (next: string) => void;
  openDirs: ReadonlySet<string>;
  onToggleDir: (dirPath: string) => void;
  activePath: string | null;
  onOpenFile: (relPath: string) => void;
  /** The picked paths; null while nothing is being picked, and a press opens a row. */
  picked: ReadonlySet<string> | null;
  onPick: (next: ReadonlySet<string> | null) => void;
  /** An operation on files is under way. */
  busy: boolean;
  onAsk: (dialog: FileDialog) => void;
  onDuplicate: (paths: readonly string[]) => void;
  /** What was done last, with the way back. */
  notice: ReactNode;
  onRefresh: () => void;
  uploading: boolean;
  uploadTargetDir: string;
  onUploadTargetDirChange: (next: string) => void;
  onUploadFiles: (files: FileList | File[]) => Promise<void>;
  onCreate: (kind: 'file' | 'directory', relPath: string) => Promise<boolean>;
}) {
  const [showUploadBox, setShowUploadBox] = useState(false);
  const [dragOverTree, setDragOverTree] = useState(false);
  const [creating, setCreating] = useState<'file' | 'directory' | null>(null);
  const [newPath, setNewPath] = useState('');
  const fileInputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  /** The row picked last: Shift picks from here. */
  const anchor = useRef<string | null>(null);
  const hold = useRef<{ timer: number; x: number; y: number } | null>(null);
  /** The press under way picked its row by resting on it. */
  const held = useRef(false);

  const fileCount = allEntries.filter((f) => f.kind === 'file').length;
  const rows = visibleEntries.filter((entry) => canChange(entry.path)).map((entry) => entry.path);

  const startCreating = (kind: 'file' | 'directory', folder = '') => {
    setCreating(kind);
    setNewPath(folder && `${folder}/`);
  };

  const submitNew = async (e: FormEvent) => {
    e.preventDefault();
    const cleaned = newPath
      .trim()
      .replace(/\\/g, '/')
      .replace(/^\/+|\/+$/g, '');
    if (!cleaned || !creating) return;
    if (await onCreate(creating, cleaned)) setCreating(null);
  };

  const toggle = (path: string) => {
    if (!canChange(path)) return;
    const next = new Set(picked);
    if (!next.delete(path)) next.add(path);
    anchor.current = path;
    onPick(next);
  };
  /** All from the row picked last to this one, in place of what Shift picked before. */
  const extend = (path: string) => {
    if (!canChange(path)) return;
    anchor.current ??= path;
    onPick(new Set(rangeBetween(rows, anchor.current, path)));
  };
  const done = () => {
    anchor.current = null;
    onPick(null);
  };

  const selecting = picked !== null;
  const doneRef = useRef(done);
  useEffect(() => {
    doneRef.current = done;
  });
  useEffect(() => {
    if (!selecting) return;
    const onKey = (event: globalThis.KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented) return;
      if (document.querySelector('dialog[open]')) return;
      doneRef.current();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [selecting]);

  const endHold = () => {
    if (hold.current) window.clearTimeout(hold.current.timer);
    hold.current = null;
  };
  useEffect(() => endHold, []);
  const startHold = (e: PointerEvent, path: string) => {
    held.current = false;
    endHold();
    if (e.pointerType !== 'touch' || selecting) return;
    const timer = window.setTimeout(() => {
      hold.current = null;
      held.current = true;
      ignoreNextClick();
      toggle(path);
    }, LONG_PRESS_MS);
    hold.current = { timer, x: e.clientX, y: e.clientY };
  };

  const press = (e: MouseEvent, entry: WorkspaceFileEntry) => {
    if (e.shiftKey) return extend(entry.path);
    if (selecting || e.ctrlKey || e.metaKey) return toggle(entry.path);
    anchor.current = entry.path;
    open(entry);
  };
  const open = (entry: WorkspaceFileEntry) => {
    if (entry.kind === 'file') return onOpenFile(entry.path);
    onToggleDir(entry.path);
    onUploadTargetDirChange(entry.path);
  };

  const onListKeyDown = (e: KeyboardEvent) => {
    if (!(e.target instanceof HTMLElement) || !e.target.matches(ROW_NAME) || e.altKey) return;
    const names = [...(listRef.current?.querySelectorAll<HTMLElement>(ROW_NAME) ?? [])];
    const at = names.indexOf(e.target);
    const entry = visibleEntries[at];
    if (!entry) return;
    const mod = e.ctrlKey || e.metaKey;
    const chosen = picked?.size ? [...picked] : canChange(entry.path) ? [entry.path] : [];
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      const to = at + (e.key === 'ArrowDown' ? 1 : -1);
      const next = visibleEntries[to];
      if (next) {
        names[to]?.focus();
        if (e.shiftKey) {
          if (!selecting) anchor.current = entry.path;
          extend(next.path);
        }
      }
    } else if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
      if (entry.kind !== 'directory' || openDirs.has(entry.path) === (e.key === 'ArrowRight')) return;
      onToggleDir(entry.path);
    } else if (e.key === ' ') toggle(entry.path);
    else if (mod && e.key.toLowerCase() === 'a') onPick(new Set(rows));
    else if (e.key === 'F2' && chosen.length === 1) onAsk({ kind: 'rename', path: chosen[0]! });
    else if ((e.key === 'Delete' || (e.key === 'Backspace' && e.metaKey)) && chosen.length > 0)
      onAsk({ kind: 'delete', paths: chosen });
    else return;
    e.preventDefault();
  };

  const rowMenu = (entry: WorkspaceFileEntry): MoreMenuItem[] => {
    const { path, kind } = entry;
    const isDir = kind === 'directory';
    return [
      ...(isDir
        ? [
            {
              label: t('New file'),
              icon: <FilePlus className="icon" />,
              onSelect: () => startCreating('file', path),
            },
            {
              label: t('New folder'),
              icon: <FolderPlus className="icon" />,
              onSelect: () => startCreating('directory', path),
            },
          ]
        : [
            {
              label: t('Download'),
              icon: <Download className="icon" />,
              href: getFileDownloadUrl(projectId, targetId, path),
            },
          ]),
      ...(canChange(path)
        ? [
            {
              label: t('Rename'),
              icon: <PencilLine className="icon" />,
              onSelect: () => onAsk({ kind: 'rename', path }),
            },
            {
              label: t('Duplicate'),
              icon: <CopyPlus className="icon" />,
              onSelect: () => onDuplicate([path]),
            },
            {
              label: t('Copy to…'),
              icon: <Copy className="icon" />,
              onSelect: () => onAsk({ kind: 'copy', paths: [path] }),
            },
            {
              label: t('Move to…'),
              icon: <FolderInput className="icon" />,
              onSelect: () => onAsk({ kind: 'move', paths: [path] }),
            },
            {
              label: t('Delete'),
              icon: <Trash2 className="icon" />,
              danger: true,
              onSelect: () => onAsk({ kind: 'delete', paths: [path] }),
            },
          ]
        : []),
    ];
  };

  const triggerUpload = async (files: FileList | File[]) => {
    await onUploadFiles(files);
    setShowUploadBox(false);
    if (fileInputRef.current) fileInputRef.current.value = '';
  };

  return (
    <aside
      className={`panel code-tree-panel${dragOverTree ? ' code-tree-panel-drag' : ''}`}
      onDragOver={(e) => {
        e.preventDefault();
        setDragOverTree(true);
      }}
      onDragLeave={() => setDragOverTree(false)}
      onDrop={(e) => {
        e.preventDefault();
        setDragOverTree(false);
        if (e.dataTransfer.files?.length) {
          void triggerUpload(e.dataTransfer.files);
        }
      }}
    >
      <input
        ref={fileInputRef}
        type="file"
        multiple
        className="code-tree-file-input"
        onChange={(e) => {
          if (e.target.files?.length) {
            void triggerUpload(e.target.files);
          }
        }}
      />

      {picked ? (
        <FileSelectBar
          count={picked.size}
          busy={busy}
          onSelectAll={() => onPick(new Set(rows))}
          onCopy={() => onAsk({ kind: 'copy', paths: [...picked] })}
          onMove={() => onAsk({ kind: 'move', paths: [...picked] })}
          onDuplicate={() => onDuplicate([...picked])}
          onRename={() => onAsk({ kind: 'rename', path: [...picked][0]! })}
          onDelete={() => onAsk({ kind: 'delete', paths: [...picked] })}
          onDone={done}
        />
      ) : (
        <div className="code-tree-header">
          <span className="eyebrow code-tree-heading">{t('Files ({fileCount})', { fileCount })}</span>
          <div className="code-tree-header-actions">
            <MoreMenu
              compact
              icon={Plus}
              ariaLabel={t('Add files')}
              items={[
                {
                  label: t('New file'),
                  icon: <FilePlus className="icon" />,
                  onSelect: () => startCreating('file'),
                },
                {
                  label: t('New folder'),
                  icon: <FolderPlus className="icon" />,
                  onSelect: () => startCreating('directory'),
                },
                {
                  label: t('Upload files'),
                  icon: <Upload className="icon" />,
                  onSelect: () => setShowUploadBox(true),
                },
              ]}
            />
            <button
              type="button"
              className="icon-btn"
              aria-label={t('Select files')}
              title={t('Select files')}
              disabled={rows.length === 0}
              onClick={() => onPick(new Set())}
            >
              <ListChecks className="icon" aria-hidden />
            </button>
            <button
              type="button"
              className="icon-btn"
              onClick={onRefresh}
              aria-label={t('Refresh workspace files')}
              title={t('Refresh workspace files')}
            >
              <RefreshCw className="icon" aria-hidden />
            </button>
          </div>
        </div>
      )}

      {showUploadBox && (
        <div className="code-tree-upload-box">
          <label className="small muted code-tree-upload-label" htmlFor="code-upload-folder">
            {t('Target folder (optional)')}
          </label>
          <input
            id="code-upload-folder"
            className="input mono code-tree-upload-input"
            placeholder={t('public/downloads (blank = root)')}
            value={uploadTargetDir}
            onChange={(e) => onUploadTargetDirChange(e.target.value)}
          />
          <div className="code-tree-upload-actions">
            <button
              type="button"
              className="btn btn-sm code-tree-upload-choose"
              disabled={uploading}
              onClick={() => fileInputRef.current?.click()}
            >
              {uploading ? (
                t('Uploading…')
              ) : (
                <>
                  <Upload className="icon" aria-hidden /> {t('Choose files')}
                </>
              )}
            </button>
            <button
              type="button"
              className="btn btn-sm btn-ghost code-tree-action-btn"
              onClick={() => setShowUploadBox(false)}
            >
              {t('Cancel')}
            </button>
          </div>
        </div>
      )}

      {creating && (
        <form
          key={creating}
          onSubmit={(e) => void submitNew(e)}
          className="code-tree-create-form"
          onKeyDown={(e) => {
            if (e.key !== 'Escape') return;
            e.preventDefault();
            setCreating(null);
          }}
        >
          <input
            className="input mono code-tree-create-input"
            aria-label={creating === 'file' ? t('New file path') : t('New folder path')}
            placeholder={creating === 'file' ? 'src/newFile.ts' : 'src/newFolder'}
            value={newPath}
            onChange={(e) => setNewPath(e.target.value)}
            autoCapitalize="none"
            autoComplete="off"
            spellCheck={false}
            autoFocus
          />
          <button type="submit" className="btn btn-sm code-tree-create-btn">
            {creating === 'file' ? t('Add file') : t('Add folder')}
          </button>
          <button
            type="button"
            className="icon-btn"
            aria-label={t('Cancel')}
            onClick={() => setCreating(null)}
          >
            <X className="icon" aria-hidden />
          </button>
        </form>
      )}

      <SearchInput
        id={FILE_SEARCH_ID}
        className="code-explorer-search"
        hint="Ctrl P"
        onEnter={() => {
          const best = visibleEntries.find((entry) => entry.kind === 'file');
          if (!filterText.trim() || !best) return;
          onOpenFile(best.path);
          onFilterTextChange('');
        }}
        ariaLabel={t('Filter workspace files')}
        placeholder={t('Filter files…')}
        value={filterText}
        onChange={onFilterTextChange}
      />

      <div ref={listRef} className="code-tree-list" onKeyDown={onListKeyDown}>
        {loading && !hasData && !hasError && (
          <ViewLoadingState compact label={t('Loading workspace files…')} />
        )}
        {loadError !== undefined && !hasData && (
          <ViewErrorBanner
            compact
            label={t('Could not load workspace files')}
            error={loadError}
            onRetry={onRefresh}
          />
        )}
        {visibleEntries.map((entry) => {
          const depth = entry.path.split('/').length - 1;
          const isDir = entry.kind === 'directory';
          const isCollapsed = isDir && !openDirs.has(entry.path);
          const isSelected = !isDir && activePath === entry.path;
          const fileDesc = !isDir ? describeFileType(entry.path) : null;

          const isPicked = picked?.has(entry.path) ?? false;
          const pickable = canChange(entry.path);
          const Chevron = isCollapsed ? ChevronRight : ChevronDown;
          const FolderIcon = isCollapsed ? Folder : FolderOpen;

          return (
            <div
              key={entry.path}
              className={`code-tree-row${isSelected ? ' code-tree-row-selected' : ''}`}
              data-dir={isDir || undefined}
              data-picked={isPicked || undefined}
              style={{ paddingLeft: `${6 + (filterText.trim() ? 0 : depth) * 12}px` }}
              onClick={(e) => press(e, entry)}
              onPointerDown={(e) => startHold(e, entry.path)}
              onPointerMove={(e) => {
                const from = hold.current;
                if (from && Math.hypot(e.clientX - from.x, e.clientY - from.y) > LONG_PRESS_SLIP_PX)
                  endHold();
              }}
              onPointerUp={endHold}
              onPointerCancel={endHold}
              onContextMenu={(e) => {
                // A phone's own menu for a long press.
                if (hold.current || held.current) e.preventDefault();
              }}
            >
              {selecting && (
                <span className="code-tree-check" data-off={!pickable || undefined} aria-hidden>
                  {isPicked && <Check className="icon" />}
                </span>
              )}
              {selecting && isDir && !filterText.trim() && (
                <button
                  type="button"
                  className="icon-btn code-tree-chevron"
                  aria-expanded={!isCollapsed}
                  aria-label={
                    isCollapsed
                      ? t('Open {name}', { name: entry.name })
                      : t('Close {name}', { name: entry.name })
                  }
                  onPointerDown={(e) => e.stopPropagation()}
                  onClick={(e) => {
                    e.stopPropagation();
                    onToggleDir(entry.path);
                  }}
                >
                  <Chevron className="icon" aria-hidden />
                </button>
              )}
              {/* The whole row takes the click; the button is there for the keyboard. */}
              <button
                type="button"
                className={`code-tree-row-name${isDir ? ' code-tree-row-dir' : ''}`}
                aria-expanded={isDir && !selecting && !filterText.trim() ? !isCollapsed : undefined}
                aria-current={isSelected || undefined}
                aria-pressed={selecting ? isPicked : undefined}
                aria-disabled={(selecting && !pickable) || undefined}
              >
                {isDir ? (
                  <>
                    {!selecting && (
                      <>
                        <Chevron className="icon" aria-hidden />{' '}
                      </>
                    )}
                    <FolderIcon className="icon" aria-hidden />
                  </>
                ) : (
                  <FileTypeIcon icon={fileDesc?.icon ?? FileText} />
                )}{' '}
                {entry.name}
                {filterText.trim() && entry.path !== entry.name && (
                  <span className="muted"> {folderOf(entry.path)}</span>
                )}
              </button>
              {!isDir && entry.sizeBytes >= 100 * 1024 && (
                <span className="muted mono code-tree-row-size">{formatBytes(entry.sizeBytes)}</span>
              )}
              {!selecting && (!isDir || pickable) && (
                <span
                  className="code-tree-row-menu"
                  onClick={(e) => e.stopPropagation()}
                  onPointerDown={(e) => e.stopPropagation()}
                >
                  <MoreMenu
                    compact
                    ariaLabel={t('Actions for {name}', { name: entry.path })}
                    items={rowMenu(entry)}
                  />
                </span>
              )}
            </div>
          );
        })}
        {visibleEntries.length === 0 && !loading && !hasError && loadError === undefined && (
          <p className="muted small code-tree-empty">
            {filterText.trim() ? t('No files match the filter.') : t('No matching files in workspace.')}
          </p>
        )}
      </div>
      {!selecting && notice}
    </aside>
  );
}
