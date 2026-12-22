import { type DragEvent, useState } from 'react';
import { Link } from 'wouter';
import { shortFileList } from '../../holdRecovery';
import { runPath } from '../../projectPaths';
import { blockingMessage, unmergeableText } from '../../reviewComments';
import { BoardBulkBar } from '../BoardBulkBar';
import { BOARD_COLUMNS, TicketCard } from '../BoardCard';
import { NARROW, useMediaQuery } from '../../hooks/mediaQuery';
import { ViewErrorBanner, ViewLoadingState } from '../ErrorBoundary';
import { SyncResolutionBanner } from '../HoldRecovery';
import type { BoardCtx, DropTarget } from './boardMeta';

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
    blockedDrop,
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
          label="Could not load project details"
          error={projectError}
          onRetry={onRetryProject}
        />
      )}
      {Boolean(loadError) && (
        <ViewErrorBanner label="Could not load the tasks" error={loadError} onRetry={onRetry} />
      )}
      {error && (
        <div className="banner banner-error" role="alert">
          {error}
        </div>
      )}
      {resolvingNotice && <SyncResolutionBanner notice={resolvingNotice} onDismiss={clearResolvingNotice} />}
      {blockedDrop && (
        <div className="banner banner-warn board-blocked-drop" role="alert">
          <span>
            {blockingMessage(blockedDrop.count)} on {blockedDrop.ticket.key}. It was not moved to Done.
          </span>
          <button
            type="button"
            className="btn btn-sm"
            onClick={() => void moveTicket(blockedDrop.ticket, blockedDrop.target, { force: true })}
          >
            Merge anyway
          </button>
          <button type="button" className="btn btn-sm btn-ghost" onClick={clearBlockedDrop}>
            Cancel
          </button>
        </div>
      )}
      {conflictDrop && (
        <div className="banner banner-warn board-blocked-drop" role="alert">
          <span>
            {conflictDrop.ticket.key} conflicts with main in {shortFileList(conflictDrop.files)}. Nothing was
            merged.
          </span>
          <Link href={runPath(conflictDrop.runId, 'changes')} className="btn btn-sm">
            Open run
          </Link>
          <button type="button" className="btn btn-sm btn-ghost" onClick={clearConflictDrop}>
            Dismiss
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
            Move to Done without merging
          </button>
          <button type="button" className="btn btn-sm btn-ghost" onClick={clearMissingDrop}>
            Cancel
          </button>
        </div>
      )}

      {bulkSelection.active && (
        <BoardBulkBar
          projectId={projectId}
          columns={BOARD_COLUMNS}
          selection={bulkSelection.selection}
          onApplied={onBulkApplied}
          onExit={() => bulkSelection.setActive(false)}
        />
      )}

      {loading && !tickets ? (
        <ViewLoadingState label="Loading tasks…" />
      ) : !tickets && !loadError ? (
        <div className="empty">
          <p>This project has no tasks yet.</p>
        </div>
      ) : (
        <>
          {filterActive && filteredCount === 0 && (tickets?.length ?? 0) > 0 && (
            <div className="empty board-filter-empty">
              <p>No task matches the filter.</p>
              <button type="button" className="btn btn-sm" onClick={() => updateFilter('')}>
                Clear filter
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
              const done = col.status === 'done';
              const list = !done
                ? whole
                : allDone || filterActive
                  ? [...whole].reverse()
                  : whole.slice(-DONE_SHOWN).reverse();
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
                    if (
                      e.target === e.currentTarget ||
                      (e.target as HTMLElement).classList.contains('board-cards')
                    ) {
                      setDrop({ status: col.status, beforeId: null });
                    }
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
                        aria-label={`${bulkSelection.columnSelected(list.map((t) => t.id)) ? 'Unselect' : 'Select'} every shown task in ${col.label}`}
                        onClick={() => bulkSelection.toggleColumn(list.map((t) => t.id))}
                      >
                        {bulkSelection.columnSelected(list.map((t) => t.id)) ? 'None' : 'All'}
                      </button>
                    )}
                    <span className="board-count">
                      {filterActive && whole.length !== totalInCol
                        ? `${whole.length}/${totalInCol}`
                        : whole.length}
                    </span>
                  </header>
                  <ol className="board-cards">
                    {done && isTarget && <li className="drop-marker" aria-hidden="true" />}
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
                          if (done) return setDrop({ status: 'done', beforeId: null });
                          const rect = e.currentTarget.getBoundingClientRect();
                          const after = e.clientY > rect.top + rect.height / 2;
                          const beforeId = after ? (list[list.indexOf(ticket) + 1]?.id ?? null) : ticket.id;
                          setDrop({ status: col.status, beforeId });
                        }}
                      />
                    ))}
                    {!done && isTarget && drop?.beforeId === null && (
                      <li className="drop-marker" aria-hidden="true" />
                    )}
                  </ol>
                  {list.length < whole.length && (
                    <button type="button" className="btn btn-sm btn-ghost" onClick={() => setAllDone(true)}>
                      Show all {whole.length}
                    </button>
                  )}
                  {list.length === 0 && !isTarget && (
                    <p className="board-empty">
                      {filterActive && totalInCol > 0 ? 'No matching task' : col.hint}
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
