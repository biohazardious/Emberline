import type { WorkspaceFileEntry, WorkspaceTextHit } from '@emberline/protocol';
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
  type ReactNode,
  useEffect,
  useRef,
  useState,
} from 'react';
import { canChange, folderOf, rangeBetween } from '../../fileSelection';
import { useLongPress } from '../../hooks/useLongPress';
import { MoreMenu, type MoreMenuItem } from '../ui/MoreMenu';
import { SearchInput } from '../ui/SearchInput';
import { ViewErrorBanner, ViewLoadingState } from '../ErrorBoundary';
import { describeFileType, FileTypeIcon, formatBytes, getFileDownloadUrl } from './fileTypes';
import type { FileDialog } from './FileDialogs';
import { TextHits } from './TextHits';
import { FileSelectBar } from './FileSelectBar';
import { t } from '../../i18n';
import { RadioGroup } from '../ui/RadioGroup';

export const FILE_SEARCH_ID = 'code-file-search';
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
  onShowDir,
  activePath,
  onOpenFile,
  onOpenHit,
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
  /** Leaves the search and opens the folder where it is in the list. */
  onShowDir: (dirPath: string) => void;
  activePath: string | null;
  onOpenFile: (relPath: string) => void;
  /** A line that was found by a text in it. */
  onOpenHit: (hit: WorkspaceTextHit) => void;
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
  /** Into the target folder, unless another one is named. */
  onUploadFiles: (files: FileList | File[], folder?: string) => Promise<void>;
  onCreate: (kind: 'file' | 'directory', relPath: string) => Promise<boolean>;
}) {
  const [showUploadBox, setShowUploadBox] = useState(false);
  /** The folder that files dragged over the list would go to. */
  const [dropDir, setDropDir] = useState<string | null>(null);
  const [creating, setCreating] = useState<'file' | 'directory' | null>(null);
  const [newPath, setNewPath] = useState('');
  const fileInputRef = useRef<HTMLInputElement>(null);
  /** What the search looks at: the names of the files, or what is in them. */
  const [inside, setInside] = useState(false);
  const searchesText = inside && filterText.trim() !== '';
  const listRef = useRef<HTMLDivElement>(null);
  /** The row picked last: Shift picks from here. */
  const anchor = useRef<string | null>(null);

  /** The folder that was picked in the search: its row comes into view once the whole list is back. */
  const found = useRef<string | null>(null);
  useEffect(() => {
    if (found.current === null || filterText.trim()) return;
    const row = [...(listRef.current?.querySelectorAll<HTMLElement>('.code-tree-row') ?? [])].find(
      (each) => each.dataset.path === found.current,
    );
    found.current = null;
    row?.scrollIntoView({ block: 'center' });
    row?.querySelector<HTMLElement>(ROW_NAME)?.focus({ preventScroll: true });
  }, [filterText, visibleEntries]);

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

  /** A finger that rests on a row picks it. */
  const onHold = useLongPress(selecting);

  const press = (e: MouseEvent, entry: WorkspaceFileEntry) => {
    if (e.shiftKey) return extend(entry.path);
    if (selecting || e.ctrlKey || e.metaKey) return toggle(entry.path);
    anchor.current = entry.path;
    open(entry);
  };
  const open = (entry: WorkspaceFileEntry) => {
    if (entry.kind === 'file') return onOpenFile(entry.path);
    if (filterText.trim()) {
      found.current = entry.path;
      onShowDir(entry.path);
    } else onToggleDir(entry.path);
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
      if (filterText.trim()) return;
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

  /** A folder's row stands for the folder, a file's for the one it is in, and the rest for the project. */
  const dropDirAt = (target: EventTarget): string => {
    if (!(target instanceof Element)) return '';
    if (target.closest('.code-tree-upload-box')) return uploadTargetDir;
    const path = target.closest<HTMLElement>('.code-tree-row')?.dataset.path;
    const entry = visibleEntries.find((each) => each.path === path);
    if (!entry) return '';
    return entry.kind === 'directory' ? entry.path : folderOf(entry.path);
  };

  const triggerUpload = async (files: FileList | File[], folder?: string) => {
    await onUploadFiles(files, folder);
    setShowUploadBox(false);
    if (fileInputRef.current) fileInputRef.current.value = '';
  };

  return (
    <aside
      className={`panel code-tree-panel${dropDir !== null ? ' code-tree-panel-drag' : ''}`}
      onDragOver={(e) => {
        e.preventDefault();
        setDropDir(dropDirAt(e.target));
      }}
      onDragLeave={(e) => {
        if (!(e.relatedTarget instanceof Node) || !e.currentTarget.contains(e.relatedTarget))
          setDropDir(null);
      }}
      onDrop={(e) => {
        e.preventDefault();
        setDropDir(null);
        if (e.dataTransfer.files?.length) {
          void triggerUpload(e.dataTransfer.files, dropDirAt(e.target));
        }
      }}
    >
      {dropDir !== null && (
        <p className="code-tree-drop-note" role="status">
          {t('Drop to add to: {folder}', { folder: dropDir || t('Project root') })}
        </p>
      )}
      {uploading && dropDir === null && (
        <p className="code-tree-drop-note" role="status">
          {t('Uploading…')}
        </p>
      )}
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
          if (searchesText) return listRef.current?.querySelector<HTMLElement>('.code-text-hit')?.click();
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
      {filterText.trim() && (
        <RadioGroup className="segmented code-search-in" aria-label={t('What to search')}>
          {[false, true].map((text) => (
            <button
              key={String(text)}
              type="button"
              role="radio"
              aria-checked={inside === text}
              className={inside === text ? 'active' : undefined}
              onClick={() => {
                onPick(null);
                setInside(text);
              }}
            >
              {text ? t('Text in files') : t('File names')}
            </button>
          ))}
        </RadioGroup>
      )}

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
        {searchesText && (
          <TextHits projectId={projectId} targetId={targetId} text={filterText} onOpen={onOpenHit} />
        )}
        {(searchesText ? [] : visibleEntries).map((entry) => {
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
              data-path={entry.path}
              data-dir={isDir || undefined}
              data-drop={(isDir && dropDir === entry.path) || undefined}
              data-picked={isPicked || undefined}
              style={{ paddingLeft: `${6 + (filterText.trim() ? 0 : depth) * 12}px` }}
              onClick={(e) => press(e, entry)}
              {...onHold(() => toggle(entry.path))}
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
                {!filterText.trim() && entry.path !== entry.name && (
                  <span className="sr-only">
                    {' '}
                    {t('in the folder {folder}', { folder: folderOf(entry.path) })}
                  </span>
                )}
              </button>
              {!isDir && (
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
        {!searchesText && visibleEntries.length === 0 && !loading && !hasError && loadError === undefined && (
          <p className="muted small code-tree-empty">
            {filterText.trim() ? t('No files match the filter.') : t('No matching files in workspace.')}
          </p>
        )}
      </div>
      {!selecting && notice}
    </aside>
  );
}
