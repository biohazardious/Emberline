import type { DiffFile } from '@emberline/protocol';
import { ChevronDown, ChevronRight, MessageSquare } from 'lucide-react';
import { type KeyboardEvent, useEffect, useMemo, useRef, useState } from 'react';
import {
  allTreeDirPaths,
  ancestorDirPaths,
  buildReviewTree,
  type CommentCountIndex,
  computeVirtualWindow,
  filterDiffFiles,
  flattenReviewTree,
  type ReviewFlatTreeRow,
  type ReviewTreeFilterMode,
  type ReviewTreeNode,
} from '../../reviewTree';
import { viewedState } from '../../reviewComments';
import { Select } from '../ui/Select';
import { t, tc } from '../../i18n';

const ROW_HEIGHT_PX = 30;
const VIRTUALISE_THRESHOLD = 60;
/** From here on a list is worth filtering. */
const FILTER_FROM = 8;

interface Props {
  files: readonly DiffFile[];
  loading: boolean;
  selectedFile: string | null;
  keyboardFocusedFile: string | null;
  commentIndex: CommentCountIndex;
  viewedByPath: ReadonlyMap<string, string>;
  filterQuery: string;
  onFilterQueryChange: (next: string) => void;
  filterMode: ReviewTreeFilterMode;
  onFilterModeChange: (next: ReviewTreeFilterMode) => void;
  onSelectFile: (path: string, viaKeyboard?: boolean) => void;
  onToggleViewed: (file: DiffFile, viewed: boolean) => void;
}

export function ReviewFileTree({
  files,
  loading,
  selectedFile,
  keyboardFocusedFile,
  commentIndex,
  viewedByPath,
  filterQuery,
  onFilterQueryChange,
  filterMode,
  onFilterModeChange,
  onSelectFile,
  onToggleViewed,
}: Props) {
  const [collapsedDirs, setCollapsedDirs] = useState<Set<string>>(() => new Set());
  const [scrollTop, setScrollTop] = useState(0);
  const [viewportHeight, setViewportHeight] = useState(640);
  const [focusedRowKey, setFocusedRowKey] = useState<string | null>(null);
  const viewportRef = useRef<HTMLDivElement>(null);

  const filteredFiles = useMemo(
    () => filterDiffFiles(files, commentIndex.byFile, viewedByPath, filterQuery, filterMode),
    [files, commentIndex.byFile, viewedByPath, filterQuery, filterMode],
  );

  const treeNodes: ReviewTreeNode[] = useMemo(
    () => buildReviewTree(filteredFiles, commentIndex.byFile, viewedByPath),
    [filteredFiles, commentIndex.byFile, viewedByPath],
  );

  const allDirs = useMemo(() => allTreeDirPaths(treeNodes), [treeNodes]);

  // Expand any collapsed ancestor directory when `selectedFile` moves there (e.g. via j/k, n/p, or gate link).
  useEffect(() => {
    if (!selectedFile) return;
    const ancestors = ancestorDirPaths(treeNodes, selectedFile);
    if (ancestors.length === 0) return;
    setCollapsedDirs((prev) => {
      if (!ancestors.some((dir) => prev.has(dir))) return prev;
      const next = new Set(prev);
      for (const dir of ancestors) next.delete(dir);
      return next;
    });
  }, [selectedFile, treeNodes]);

  const rows = useMemo(() => flattenReviewTree(treeNodes, collapsedDirs), [treeNodes, collapsedDirs]);

  const selectedRowIndex = useMemo(
    () => (selectedFile ? rows.findIndex((r) => r.kind === 'file' && r.path === selectedFile) : -1),
    [rows, selectedFile],
  );

  useEffect(() => {
    const el = viewportRef.current;
    if (!el) return;
    const measure = () => {
      if (el.clientHeight > 0) setViewportHeight(el.clientHeight);
    };
    measure();
    if (typeof ResizeObserver !== 'undefined') {
      const obs = new ResizeObserver(measure);
      obs.observe(el);
      return () => obs.disconnect();
    }
    return undefined;
  }, []);

  const isVirtualised = rows.length > VIRTUALISE_THRESHOLD;
  const windowSlice = useMemo(() => {
    if (!isVirtualised) {
      return { startIndex: 0, endIndex: rows.length, topSpacerPx: 0, bottomSpacerPx: 0 };
    }
    return computeVirtualWindow({
      totalCount: rows.length,
      scrollTop,
      viewportHeight,
      rowHeight: ROW_HEIGHT_PX,
      overscan: 10,
    });
  }, [isVirtualised, rows.length, scrollTop, viewportHeight]);

  // Scroll the selected row into view only when the selection moves (j/k, n/p, a gate link): a
  // scroll by the user that takes it out of view is left alone. A selection inside a collapsed
  // folder waits for the folder to open (`selectedRowIndex` turns valid one render later).
  const revealPendingRef = useRef<string | null>(null);
  useEffect(() => {
    revealPendingRef.current = selectedFile;
  }, [selectedFile]);
  useEffect(() => {
    const el = viewportRef.current;
    if (!el || !selectedFile || revealPendingRef.current !== selectedFile || selectedRowIndex < 0) return;
    revealPendingRef.current = null;
    const { adjustedScrollTop } = computeVirtualWindow({
      totalCount: rows.length,
      scrollTop: el.scrollTop,
      viewportHeight: el.clientHeight > 0 ? el.clientHeight : viewportHeight,
      rowHeight: ROW_HEIGHT_PX,
      ensureIndex: selectedRowIndex,
    });
    if (adjustedScrollTop !== null) {
      el.scrollTop = adjustedScrollTop;
      setScrollTop(adjustedScrollTop);
    }
  }, [selectedFile, selectedRowIndex, rows.length, viewportHeight]);

  const visibleRows = useMemo(
    () => rows.slice(windowSlice.startIndex, windowSlice.endIndex),
    [rows, windowSlice.startIndex, windowSlice.endIndex],
  );

  // Tab always leads to one row that is there: where the arrows went, else the open file, else the first in view.
  const inSlice = (index: number) => index >= windowSlice.startIndex && index < windowSlice.endIndex;
  const focusedIndex = focusedRowKey ? rows.findIndex((r) => r.key === focusedRowKey) : -1;
  const firstInView = isVirtualised ? Math.min(Math.ceil(scrollTop / ROW_HEIGHT_PX), rows.length - 1) : 0;
  const tabStop = [focusedIndex, selectedRowIndex].find(inSlice) ?? firstInView;

  const toggleDir = (dirPath: string) => {
    setCollapsedDirs((prev) => {
      const next = new Set(prev);
      if (next.has(dirPath)) next.delete(dirPath);
      else next.add(dirPath);
      return next;
    });
  };

  const allCollapsed = allDirs.length > 0 && allDirs.every((d) => collapsedDirs.has(d));
  const toggleCollapseAll = () => {
    setCollapsedDirs(allCollapsed ? new Set() : new Set(allDirs));
  };

  const handleRowKeyDown = (e: KeyboardEvent<HTMLDivElement>, row: ReviewFlatTreeRow, rowIndex: number) => {
    // A key on something in the row, such as its Viewed box, is meant for that.
    if (e.target !== e.currentTarget && (e.key === 'Enter' || e.key === ' ')) return;
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      const next = rows[Math.min(rows.length - 1, rowIndex + 1)];
      if (next) {
        setFocusedRowKey(next.key);
        if (next.kind === 'file') onSelectFile(next.path, true);
      }
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      const prev = rows[Math.max(0, rowIndex - 1)];
      if (prev) {
        setFocusedRowKey(prev.key);
        if (prev.kind === 'file') onSelectFile(prev.path, true);
      }
    } else if (e.key === 'ArrowLeft' && row.kind === 'dir' && !row.collapsed) {
      e.preventDefault();
      toggleDir(row.path);
    } else if (e.key === 'ArrowRight' && row.kind === 'dir' && row.collapsed) {
      e.preventDefault();
      toggleDir(row.path);
    } else if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      if (row.kind === 'dir') toggleDir(row.path);
      else onSelectFile(row.path, true);
    }
  };

  useEffect(() => {
    if (!focusedRowKey || !viewportRef.current) return;
    const node = [...viewportRef.current.querySelectorAll<HTMLElement>('[data-tree-key]')].find(
      (el) => el.dataset.treeKey === focusedRowKey,
    );
    node?.focus({ preventScroll: true });
  }, [focusedRowKey, visibleRows]);

  const viewed = files.filter((f) => viewedState(viewedByPath.get(f.path), f.hash) === 'viewed').length;
  return (
    <aside className="files" aria-label={t('Changed files')}>
      <div className="files-head">
        <span>{t('{viewed} of {count} viewed', { viewed, count: files.length })}</span>
        {allDirs.length > 3 && (
          <button type="button" className="link-btn" onClick={toggleCollapseAll}>
            {allCollapsed ? t('Expand all') : t('Collapse all')}
          </button>
        )}
      </div>
      {(files.length >= FILTER_FROM || filterQuery || filterMode !== 'all') && (
        <div className="files-filter">
          <input
            type="search"
            className="input"
            aria-label={t('Filter changed files')}
            placeholder={t('Filter files')}
            value={filterQuery}
            onChange={(e) => onFilterQueryChange(e.target.value)}
          />
          <Select
            className="input"
            aria-label={t('Which files to list')}
            value={filterMode}
            onChange={(chosen) => onFilterModeChange(chosen as ReviewTreeFilterMode)}
          >
            <option value="all">{t('All')}</option>
            <option value="commented">{t('With comments')}</option>
            <option value="unviewed">{t('Not viewed')}</option>
          </Select>
        </div>
      )}
      <div
        ref={viewportRef}
        className="files-list"
        role="tree"
        aria-label={t('Changed files')}
        onScroll={(e) => setScrollTop(e.currentTarget.scrollTop)}
      >
        {rows.length === 0 ? (
          <p className="changes-none muted">
            {loading ? t('Loading the files…') : t('No file matches the filter.')}
          </p>
        ) : (
          <>
            {windowSlice.topSpacerPx > 0 && (
              <div style={{ height: `${windowSlice.topSpacerPx}px`, flexShrink: 0 }} aria-hidden />
            )}

            {visibleRows.map((row, localIdx) => {
              const absoluteIdx = windowSlice.startIndex + localIdx;
              const indentPx = 8 + row.depth * 14;

              if (row.kind === 'dir') {
                return (
                  <div
                    key={row.key}
                    data-tree-key={row.key}
                    role="treeitem"
                    tabIndex={absoluteIdx === tabStop ? 0 : -1}
                    aria-expanded={!row.collapsed}
                    aria-level={row.ariaLevel}
                    aria-posinset={row.posInSet}
                    aria-setsize={row.setSize}
                    className="files-dir"
                    style={{ paddingLeft: `${indentPx}px`, height: `${ROW_HEIGHT_PX}px` }}
                    onClick={() => toggleDir(row.path)}
                    onKeyDown={(e) => handleRowKeyDown(e, row, absoluteIdx)}
                  >
                    {row.collapsed ? (
                      <ChevronRight className="icon" aria-hidden />
                    ) : (
                      <ChevronDown className="icon" aria-hidden />
                    )}
                    <span className="files-name" title={row.path}>
                      {row.label}
                    </span>
                    {row.collapsed && (
                      <CommentCount open={row.openComments} blocking={row.blockingComments} />
                    )}
                  </div>
                );
              }

              const active = row.path === selectedFile;
              const kbdFocused = row.path === keyboardFocusedFile || focusedRowKey === row.key;
              const f = row.file;
              return (
                <div
                  key={row.key}
                  data-tree-key={row.key}
                  data-file-path={row.path}
                  data-focused={kbdFocused ? 'true' : undefined}
                  role="treeitem"
                  tabIndex={absoluteIdx === tabStop ? 0 : -1}
                  aria-selected={active}
                  aria-level={row.ariaLevel}
                  aria-posinset={row.posInSet}
                  aria-setsize={row.setSize}
                  className="files-file"
                  style={{ paddingLeft: `${indentPx}px`, height: `${ROW_HEIGHT_PX}px` }}
                  onClick={() => {
                    setFocusedRowKey(null);
                    onSelectFile(row.path, false);
                  }}
                  onKeyDown={(e) => handleRowKeyDown(e, row, absoluteIdx)}
                >
                  <label className="files-viewed" onClick={(e) => e.stopPropagation()}>
                    <input
                      type="checkbox"
                      aria-label={
                        row.viewed === 'changed'
                          ? t('{label} viewed, but changed since', { label: row.label })
                          : t('{label} viewed', { label: row.label })
                      }
                      title={row.viewed === 'changed' ? t('Changed since you viewed it') : t('Viewed')}
                      checked={row.viewed === 'viewed'}
                      onChange={(e) => onToggleViewed(f, e.target.checked)}
                    />
                  </label>
                  <span className="files-name" data-status={f.status} title={row.path}>
                    {row.label}
                  </span>
                  {f.status !== 'modified' && <span className="files-status">{STATUS_WORDS[f.status]}</span>}
                  <CommentCount open={row.openComments} blocking={row.blockingComments} path={row.path} />
                  <span className="files-stats">
                    <span className="diff-added">+{f.additions}</span>{' '}
                    <span className="diff-deleted">−{f.deletions}</span>
                  </span>
                </div>
              );
            })}

            {windowSlice.bottomSpacerPx > 0 && (
              <div style={{ height: `${windowSlice.bottomSpacerPx}px`, flexShrink: 0 }} aria-hidden />
            )}
          </>
        )}
      </div>
    </aside>
  );
}

const STATUS_WORDS: Record<DiffFile['status'], string> = {
  added: tc('file', 'new'),
  untracked: tc('file', 'new'),
  deleted: t('deleted'),
  renamed: t('renamed'),
  modified: '',
};

function CommentCount({ open, blocking, path }: { open: number; blocking: number; path?: string }) {
  if (open === 0) return null;
  return (
    <span
      className="files-comments"
      data-blocking={blocking > 0 || undefined}
      data-testid={path && `file-comments-${path}`}
      title={
        open === 1
          ? blocking > 0
            ? t('{open} open comment, {blocking} blocking', { open, blocking })
            : t('{open} open comment', { open })
          : blocking > 0
            ? t('{open} open comments, {blocking} blocking', { open, blocking })
            : t('{open} open comments', { open })
      }
    >
      <MessageSquare className="icon" aria-hidden /> {open}
    </span>
  );
}
