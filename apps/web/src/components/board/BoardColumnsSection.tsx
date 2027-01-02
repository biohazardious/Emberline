import { LoaderCircle } from 'lucide-react';
import { type DragEvent, useState } from 'react';
import { Link } from 'wouter';
import { shortFileList } from '../../holdRecovery';
import { runPath } from '../../projectPaths';
import { blockingMessage, leftFilesText, unmergeableText } from '../../reviewComments';
import { NO_FILTER } from '../../taskFilter';
import { BoardBulkBar } from '../BoardBulkBar';
import { BOARD_COLUMNS } from '../../boardColumns';
import { TicketCard } from '../BoardCard';
import { NARROW, useMediaQuery } from '../../hooks/mediaQuery';
import { ViewErrorBanner, ViewLoadingState } from '../ErrorBoundary';
import { SyncResolutionBanner } from '../HoldRecovery';
import type { BoardCtx, DropTarget } from './boardMeta';
import { t } from '../../i18n';

/** The board shows this many finished tasks until it is asked for all of them. */
const DONE_SHOWN = 10;

/** On a phone the board is one list, and what is going on comes first. */
const PHONE_ORDER = (['in_progress', 'review', 'ready', 'backlog', 'done'] as const).flatMap((status) =>
  BOARD_COLUMNS.filter((c) => c.status === status),
);

export function BoardColumnsSection({
  ctx,
  loading,
  loadError,
  onRetry,
  projectError,
  onRetryProject,
}: {
  ctx: BoardCtx;
  loading?: boolean;
  loadError?: unknown;
  onRetry?: () => void | Promise<void>;
  projectError?: unknown;
  onRetryProject?: () => void | Promise<void>;
}) {
  const {
    projectId,
    project,
    tickets,
    allColumns,
    visibleColumns,
    latestRun,
    bulkSelection,
    onBulkApplied,
    filterActive,
    filteredCount,
    updateFilter,
    error,
    merging,
    blockedDrop,
    leftFilesDrop,
    clearLeftFilesDrop,
    missingDrop,
    resolvingNotice,
    clearBlockedDrop,
    clearMissingDrop,
    clearResolvingNotice,
    conflictDrop,
    clearConflictDrop,
    moveTicket,
    openTicket,
  } = ctx;
  const narrow = useMediaQuery(NARROW);
  const columns = narrow ? PHONE_ORDER : BOARD_COLUMNS;
  const [allDone, setAllDone] = useState(false);
  const [dragId, setDragId] = useState<string>();
  const [drop, setDrop] = useState<DropTarget>();

  const onDrop = (e: DragEvent) => {
    e.preventDefault();
    const ticket = tickets?.find((t) => t.id === dragId);
    const target = drop;
    setDragId(undefined);
    setDrop(undefined);
    if (ticket && target) void moveTicket(ticket, target);
  };

  return (
    <>
      {Boolean(projectError && !project) && (
        <ViewErrorBanner
          label={t('Could not load project details')}
          error={projectError}
          onRetry={onRetryProject}
        />
      )}
      {Boolean(loadError) && (
        <ViewErrorBanner label={t('Could not load the tasks')} error={loadError} onRetry={onRetry} />
      )}
      {error && (
        <div className="banner banner-error" role="alert">
          {error}
        </div>
      )}
      {merging && (
        <p className="banner banner-info" role="status">
          <LoaderCircle className="icon icon-spin" aria-hidden /> {t('Merging {key}…', { key: merging })}
        </p>
      )}
      {resolvingNotice && <SyncResolutionBanner notice={resolvingNotice} onDismiss={clearResolvingNotice} />}
      {blockedDrop && (
        <div className="banner banner-warn board-blocked-drop" role="alert">
          <span>
            {t('{blockingMessage} on {key}. It was not moved to Done.', {
              blockingMessage: blockingMessage(blockedDrop.count),
              key: blockedDrop.ticket.key,
            })}
          </span>
          <button
            type="button"
            className="btn btn-sm"
            onClick={() =>
              void moveTicket(blockedDrop.ticket, blockedDrop.target, { ...blockedDrop.consent, force: true })
            }
          >
            {t('Merge anyway')}
          </button>
          <button type="button" className="btn btn-sm btn-ghost" onClick={clearBlockedDrop}>
            {t('Cancel')}
          </button>
        </div>
      )}
      {leftFilesDrop && (
        <div className="banner banner-warn board-blocked-drop" role="alert">
          <span>{leftFilesText(leftFilesDrop.files, leftFilesDrop.ticket.key)}</span>
          <Link href={runPath(leftFilesDrop.runId, 'changes')} className="btn btn-sm">
            {t('Look at the changes')}
          </Link>
          <button
            type="button"
            className="btn btn-sm"
            onClick={() =>
              void moveTicket(leftFilesDrop.ticket, leftFilesDrop.target, {
                ...leftFilesDrop.consent,
                acceptFiles: true,
              })
            }
          >
            {t('Merge these too')}
          </button>
          <button
            type="button"
            className="btn btn-sm"
            onClick={() => void moveTicket(leftFilesDrop.ticket, leftFilesDrop.target, { skipMerge: true })}
          >
            {t('Move to Done without merging')}
          </button>
          <button type="button" className="btn btn-sm btn-ghost" onClick={clearLeftFilesDrop}>
            {t('Cancel')}
          </button>
        </div>
      )}
      {conflictDrop && (
        <div className="banner banner-warn board-blocked-drop" role="alert">
          <span>
            {t('{key} conflicts with {defaultBranch} in {shortFileList}. Nothing was merged.', {
              defaultBranch: project?.defaultBranch ?? 'main',
              key: conflictDrop.ticket.key,
              shortFileList: shortFileList(conflictDrop.files),
            })}
          </span>
          <Link href={runPath(conflictDrop.runId, 'changes')} className="btn btn-sm">
            {t('Open run')}
          </Link>
          <button type="button" className="btn btn-sm btn-ghost" onClick={clearConflictDrop}>
            {t('Dismiss')}
          </button>
        </div>
      )}
      {missingDrop && (
        <div className="banner banner-warn board-blocked-drop" role="alert">
          <span>{unmergeableText(missingDrop.why, missingDrop.ticket.key)}</span>
          <button
            type="button"
            className="btn btn-sm"
            onClick={() => void moveTicket(missingDrop.ticket, missingDrop.target, { skipMerge: true })}
          >
            {t('Move to Done without merging')}
          </button>
          <button type="button" className="btn btn-sm btn-ghost" onClick={clearMissingDrop}>
            {t('Cancel')}
          </button>
        </div>
      )}

      {bulkSelection.active && (
        <BoardBulkBar
          projectId={projectId}
          columns={BOARD_COLUMNS}
          selection={bulkSelection.selection}
          tickets={tickets ?? []}
          onApplied={onBulkApplied}
          onExit={() => bulkSelection.setActive(false)}
        />
      )}

      {loading && !tickets ? (
        <ViewLoadingState label={t('Loading tasks…')} />
      ) : !tickets && !loadError ? (
        <div className="empty">
          <p>{t('This project has no tasks yet.')}</p>
        </div>
      ) : (
        <>
          {filterActive && filteredCount === 0 && (tickets?.length ?? 0) > 0 && (
            <div className="empty board-filter-empty">
              <p>{t('No task matches the filter.')}</p>
              <button type="button" className="btn btn-sm" onClick={() => updateFilter(NO_FILTER)}>
                {t('Clear filter')}
              </button>
            </div>
          )}
          <div
            className="board"
            onDragEnd={() => {
              setDragId(undefined);
              setDrop(undefined);
            }}
          >
            {columns.map((col) => {
              const whole = visibleColumns.get(col.status) ?? [];
              // Finished work only grows: the newest is on top, and the rest waits behind a button.
              const list =
                col.status !== 'done' || allDone || filterActive ? whole : whole.slice(0, DONE_SHOWN);
              // The list on a phone names only the columns that hold something.
              if (narrow && whole.length === 0) return null;
              const totalInCol = (allColumns.get(col.status) ?? []).length;
              const isTarget = drop?.status === col.status;
              return (
                <section
                  key={col.status}
                  id={`col-${col.status}`}
                  className={`board-col board-col-${col.status}${isTarget ? ' drop-target' : ''}`}
                  aria-label={col.label}
                  onDragOver={(e) => {
                    if (!dragId) return;
                    e.preventDefault();
                    // A card says its own place, so this is the title, the space below or the hint of an
                    // empty column. A long Done is cut short: a task let go below its cards goes on top.
                    const onTop =
                      list.length < whole.length || (e.target as HTMLElement).closest('.board-col-head');
                    setDrop({ status: col.status, beforeId: onTop ? (whole[0]?.id ?? null) : null });
                  }}
                  onDrop={onDrop}
                >
                  <header className="board-col-head">
                    <span className="board-col-dot" aria-hidden="true" />
                    <h2>{col.label}</h2>
                    {bulkSelection.active && list.length > 0 && (
                      <button
                        type="button"
                        className="btn btn-xs btn-ghost board-col-select"
                        aria-label={
                          bulkSelection.columnSelected(list.map((t) => t.id))
                            ? t('Unselect every shown task in {label}', { label: col.label })
                            : t('Select every shown task in {label}', { label: col.label })
                        }
                        onClick={() => bulkSelection.toggleColumn(list.map((t) => t.id))}
                      >
                        {bulkSelection.columnSelected(list.map((t) => t.id)) ? t('None') : t('All')}
                      </button>
                    )}
                    <span className="board-count">
                      {filterActive && whole.length !== totalInCol
                        ? `${whole.length}/${totalInCol}`
                        : whole.length}
                    </span>
                  </header>
                  <ol className="board-cards">
                    {list.map((ticket) => (
                      <TicketCard
                        key={ticket.id}
                        ticket={ticket}
                        run={latestRun.get(ticket.id)}
                        dragging={dragId === ticket.id}
                        dropBefore={drop?.beforeId === ticket.id && dragId !== ticket.id}
                        selection={
                          bulkSelection.active
                            ? {
                                selected: bulkSelection.isSelected(ticket.id),
                                onToggle: (range) => bulkSelection.toggle(ticket.id, range),
                              }
                            : undefined
                        }
                        onOpen={() => openTicket(ticket.id)}
                        onDragStart={(e) => {
                          e.dataTransfer.effectAllowed = 'move';
                          e.dataTransfer.setData('text/plain', ticket.key);
                          setDragId(ticket.id);
                        }}
                        onDragOver={(e) => {
                          if (!dragId) return;
                          e.preventDefault();
                          e.stopPropagation();
                          const rect = e.currentTarget.getBoundingClientRect();
                          const after = e.clientY > rect.top + rect.height / 2;
                          const beforeId = after ? (whole[whole.indexOf(ticket) + 1]?.id ?? null) : ticket.id;
                          setDrop({ status: col.status, beforeId });
                        }}
                      />
                    ))}
                    {isTarget && drop?.beforeId === null && <li className="drop-marker" aria-hidden="true" />}
                  </ol>
                  {list.length < whole.length && (
                    <button type="button" className="btn btn-sm btn-ghost" onClick={() => setAllDone(true)}>
                      {t('Show all {count}', { count: whole.length })}
                    </button>
                  )}
                  {list.length === 0 && !isTarget && (
                    <p className="board-empty">
                      {filterActive && totalInCol > 0 ? t('No matching task') : col.hint}
                    </p>
                  )}
                </section>
              );
            })}
          </div>
        </>
      )}
    </>
  );
}
