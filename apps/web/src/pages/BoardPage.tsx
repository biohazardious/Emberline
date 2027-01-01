import {
  type BulkTicketResult,
  type PermissionMode,
  type Run,
  RUN_STATUS_KINDS,
  type Ticket,
  type TicketStatus,
} from '@emberline/protocol';
import { useQueryClient } from '@tanstack/react-query';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useLocation } from 'wouter';
import { api, errorMessage } from '../api';
import { filterTickets } from '../boardFilter';
import { bulkResultSummary, selectionAfter } from '../boardSelection';
import { BOARD_COLUMNS } from '../boardColumns';
import { BoardColumnsSection } from '../components/board/BoardColumnsSection';
import { BoardHeaderSection } from '../components/board/BoardHeaderSection';
import { type BoardCtx, byPosition, type DropTarget, slotPosition } from '../components/board/boardMeta';
import { TicketDrawer } from '../components/board/TicketDrawer';
import { IssueImportDialog } from '../components/IssueImportDialog';
import { WorktreeConfigBanner } from '../components/ProjectSettingsPanel';
import { QuotaPanel } from '../components/QuotaPanel';
import { useRuns, useTickets, useTicketTexts, useWholeTicket } from '../hooks/liveData';
import { useOverlayParam } from '../hooks/navigation';
import { useBoardSelection } from '../hooks/useBoardSelection';
import { useProject } from '../hooks/useProjects';
import { runPath } from '../projectPaths';
import type { Unmergeable } from '../reviewComments';
import { type MergeConsent, mergeRun } from '../runMerge';
import type { SyncResolvingNotice } from '../syncResolution';
import { isFiltering, NO_FILTER, type TaskFilter } from '../taskFilter';
import { dropIntoInProgress } from '../ticketDeps';
import { toastError, toastInfo } from '../toast';
import { t } from '../i18n';
import '../components/board/board.css';
import '../components/board/board-ux.css';

export { TicketDrawer } from '../components/board/TicketDrawer';

function boardFilterKey(projectId: string): string {
  return `emberline.board.filter.${projectId}`;
}

function readFilter(projectId: string): TaskFilter {
  try {
    const stored = JSON.parse(localStorage.getItem(boardFilterKey(projectId)) ?? 'null') as Partial<
      Record<keyof TaskFilter, unknown>
    > | null;
    const text = (value: unknown) => (typeof value === 'string' ? value : '');
    return {
      query: text(stored?.query),
      status: text(stored?.status),
      persona: text(stored?.persona),
      priority: text(stored?.priority),
      label: text(stored?.label),
    };
  } catch {
    return NO_FILTER;
  }
}

function byColumn(tickets: readonly Ticket[]): Map<TicketStatus, Ticket[]> {
  const grouped = new Map<TicketStatus, Ticket[]>(BOARD_COLUMNS.map((c) => [c.status, []]));
  for (const ticket of tickets) grouped.get(ticket.status)?.push(ticket);
  for (const list of grouped.values()) list.sort(byPosition);
  return grouped;
}

const urgency = (run: Run) => RUN_STATUS_KINDS.indexOf(run.status.kind);

export function BoardPage({ projectId }: { projectId: string }) {
  const { project, error: projectError, refresh: refreshProject } = useProject(projectId, 30_000);
  const {
    tickets,
    loading: ticketsLoading,
    error: ticketsError,
    patchLocal,
    refresh: refreshTickets,
  } = useTickets(projectId);
  const queryClient = useQueryClient();
  const { runs, refresh: refreshRuns } = useRuns();

  // The open task lives in the address, so coming back from its run reopens it.
  const [openParam, openTicket, closeTicket] = useOverlayParam('ticket');
  const openId = openParam ?? undefined;
  const [, navigate] = useLocation();

  const [armedStart, setArmedStart] = useState<{ id: string; nonce: number }>();
  useEffect(() => {
    setArmedStart((prev) => (prev && prev.id !== openId ? undefined : prev));
  }, [openId]);

  const [importOpen, setImportOpen] = useState(false);
  const [error, setError] = useState<string>();
  /** The task that was moved from its open details: what went wrong shows there. */
  const [movedInDrawer, setMovedInDrawer] = useState<string>();
  const [blockedDrop, setBlockedDrop] = useState<BoardCtx['blockedDrop']>();
  const [leftFilesDrop, setLeftFilesDrop] = useState<BoardCtx['leftFilesDrop']>();
  const [missingDrop, setMissingDrop] = useState<{ ticket: Ticket; target: DropTarget; why: Unmergeable }>();
  const [resolvingNotice, setResolvingNotice] = useState<SyncResolvingNotice>();
  const [conflictDrop, setConflictDrop] = useState<{ ticket: Ticket; runId: string; files: string[] }>();

  useEffect(() => {
    if (!tickets) return;
    if (resolvingNotice) {
      const target = tickets.find((x) => x.id === resolvingNotice.ticketId);
      if (target?.status === 'done') setResolvingNotice(undefined);
    }
    if (conflictDrop) {
      const target = tickets.find((x) => x.id === conflictDrop.ticket.id);
      if (target?.status !== conflictDrop.ticket.status) setConflictDrop(undefined);
    }
  }, [tickets, resolvingNotice, conflictDrop]);

  const [filter, setFilter] = useState(() => readFilter(projectId));
  const updateFilter = (next: TaskFilter) => {
    setFilter(next);
    try {
      if (isFiltering(next)) localStorage.setItem(boardFilterKey(projectId), JSON.stringify(next));
      else localStorage.removeItem(boardFilterKey(projectId));
    } catch {
      // Storage unavailable: the filter lasts for this visit.
    }
  };

  /** Newest run per ticket (runs arrive newest-first); of two agents on one, the more urgent one. */
  const latestRun = useMemo(() => {
    const map = new Map<string, Run>();
    for (const run of runs ?? []) {
      if (!run.ticketId) continue;
      const seen = map.get(run.ticketId);
      const newer = seen && Date.parse(run.createdAt) > Date.parse(seen.createdAt);
      const both = seen?.contender && run.contender && !run.handedOffTo && !seen.handedOffTo;
      if (!seen || (both ? urgency(run) < urgency(seen) : newer)) map.set(run.ticketId, run);
    }
    return map;
  }, [runs]);

  const filterActive = isFiltering(filter);
  const texts = useTicketTexts(projectId, filter.query.trim() !== '');
  const shown = useMemo(
    () => filterTickets(tickets ?? [], latestRun, filter, texts),
    [tickets, latestRun, filter, texts],
  );
  const allColumns = useMemo(() => byColumn(tickets ?? []), [tickets]);
  const visibleColumns = useMemo(() => byColumn(shown), [shown]);

  const orderedVisible = useMemo(
    () => BOARD_COLUMNS.flatMap((c) => (visibleColumns.get(c.status) ?? []).map((x) => x.id)),
    [visibleColumns],
  );
  const bulk = useBoardSelection(tickets, orderedVisible);

  const onBulkApplied = (result: BulkTicketResult) => {
    for (const ticket of result.updated) patchLocal(ticket);
    if (result.removed.length > 0) void refreshTickets();
    (result.failed.length > 0 ? toastError : toastInfo)(bulkResultSummary(result));
    bulk.replace(selectionAfter(result));
  };

  /** Finished work goes on top, where a task that a run finished goes too. */
  const topOfDone = () => allColumns.get('done')?.[0]?.id ?? null;

  /** The key of the task whose work is being merged, which can take a while. */
  const [merging, setMerging] = useState<string>();
  const mergingNow = useRef<string>(undefined);

  const move = async (
    ticket: Ticket,
    target: DropTarget,
    {
      skipMerge = false,
      permissionMode,
      ...consent
    }: MergeConsent & { skipMerge?: boolean; permissionMode?: PermissionMode } = {},
  ) => {
    const column = (allColumns.get(target.status) ?? []).filter((x) => x.id !== ticket.id);
    const position = slotPosition(column, target.beforeId);
    if (ticket.status === target.status && ticket.position === position) return;
    if (mergingNow.current) {
      toastInfo(t('{key} is being merged. Move this task when that is done.', { key: mergingNow.current }));
      return;
    }
    const currentRun = latestRun.get(ticket.id);
    const hasLiveRun = Boolean(currentRun && !currentRun.endedAt);
    const dropAction = target.status === 'in_progress' ? dropIntoInProgress(ticket, hasLiveRun) : 'move';
    setError(undefined);
    setBlockedDrop(undefined);
    setLeftFilesDrop(undefined);
    setMissingDrop(undefined);
    setResolvingNotice(undefined);
    setConflictDrop(undefined);

    if (dropAction === 'confirm') {
      setArmedStart((prev) => ({ id: ticket.id, nonce: (prev?.nonce ?? 0) + 1 }));
      openTicket(ticket.id, ['view']);
      return;
    }

    if (target.status === 'done' && ticket.status !== 'done' && currentRun?.branch && !skipMerge) {
      mergingNow.current = ticket.key;
      setMerging(ticket.key);
      const outcome = await mergeRun(currentRun, consent).finally(() => {
        mergingNow.current = undefined;
        setMerging(undefined);
      });
      if (outcome.kind === 'blocked')
        return setBlockedDrop({ ticket, target, count: outcome.count, consent });
      if (outcome.kind === 'left_files')
        return setLeftFilesDrop({ ticket, target, runId: currentRun.id, files: outcome.files, consent });
      if (outcome.kind === 'unmergeable') return setMissingDrop({ ticket, target, why: outcome.why });
      if (outcome.kind === 'error') return setError(outcome.text);
      if (outcome.kind !== 'merged') {
        void refreshRuns();
        void queryClient.invalidateQueries({ queryKey: ['run-recovery', currentRun.id] });
        if (outcome.kind === 'resolving') setResolvingNotice({ ...outcome, ticketId: ticket.id });
        else setConflictDrop({ ticket, runId: currentRun.id, files: outcome.conflicts });
        return;
      }
      toastInfo(outcome.toast);
    }

    patchLocal({ ...ticket, status: target.status, position });
    try {
      if (dropAction === 'start') {
        // One request: the server moves the task only once its agent was accepted, in the task's own mode unless one is given.
        const started = await api<{ ticket: Ticket; run: Run }>(`/api/tickets/${ticket.id}/start`, 'POST', {
          position,
          ...(permissionMode ? { permissionMode } : {}),
        });
        patchLocal(started.ticket);
        return;
      }
      const updated = await api<Ticket>(`/api/tickets/${ticket.id}`, 'PATCH', {
        status: target.status,
        position,
      });
      patchLocal(updated);
    } catch (e) {
      patchLocal(ticket);
      setError(errorMessage(e));
      // The answer can be lost after the server did it, and the task can have moved on meanwhile.
      void refreshTickets();
    }
  };

  const canSeed = !ticketsLoading && !ticketsError && (tickets?.length ?? 0) === 0;
  const { ticket: open, error: openError } = useWholeTicket(tickets?.find((x) => x.id === openId));

  const ctx: BoardCtx = {
    projectId,
    project,
    tickets,
    allColumns,
    visibleColumns,
    latestRun,
    canSeed,
    bulkSelection: bulk,
    onBulkApplied,
    filter,
    filterActive,
    filteredCount: shown.length,
    updateFilter,
    openImport: () => setImportOpen(true),
    patchTicket: patchLocal,
    error: error ?? (openError ? errorMessage(openError) : undefined),
    setError,
    merging,
    blockedDrop,
    leftFilesDrop,
    clearLeftFilesDrop: () => setLeftFilesDrop(undefined),
    missingDrop,
    resolvingNotice,
    conflictDrop,
    clearConflictDrop: () => setConflictDrop(undefined),
    clearBlockedDrop: () => setBlockedDrop(undefined),
    clearMissingDrop: () => setMissingDrop(undefined),
    clearResolvingNotice: () => setResolvingNotice(undefined),
    moveTicket: (ticket, target, opts) => move(ticket, target, opts),
    // A task that was started is its run; its details are behind Edit task there.
    openTicket: (id) => {
      const run = latestRun.get(id);
      if (run) navigate(runPath(run.id));
      else openTicket(id, ['view']);
    },
  };

  return (
    <div className="page-fill">
      <BoardHeaderSection ctx={ctx} />

      <QuotaPanel compact />

      {project && <WorktreeConfigBanner key={project.id} project={project} />}

      <BoardColumnsSection
        ctx={ctx}
        loading={ticketsLoading}
        loadError={ticketsError}
        onRetry={refreshTickets}
        projectError={projectError}
        onRetryProject={refreshProject}
      />

      {open && (
        <TicketDrawer
          key={open.id}
          ticket={open}
          allTickets={tickets ?? []}
          run={latestRun.get(open.id)}
          onClose={() => {
            setArmedStart(undefined);
            setMovedInDrawer(undefined);
            closeTicket();
          }}
          onChanged={patchLocal}
          armStart={armedStart?.id === open.id ? armedStart.nonce : 0}
          onMove={(status, permissionMode) => {
            if (status === open.status) return;
            // What a merge answers shows on the board, behind this.
            if (status === 'done') closeTicket();
            setMovedInDrawer(open.id);
            void move(open, { status, beforeId: status === 'done' ? topOfDone() : null }, { permissionMode });
          }}
          onStep={(by) => {
            const column = allColumns.get(open.status) ?? [];
            const at = column.findIndex((x) => x.id === open.id);
            const before = column[by < 0 ? at - 1 : at + 2];
            setMovedInDrawer(open.id);
            void move(open, { status: open.status, beforeId: before?.id ?? null });
          }}
          place={{
            first: allColumns.get(open.status)?.[0]?.id === open.id,
            last: allColumns.get(open.status)?.at(-1)?.id === open.id,
          }}
          moveError={movedInDrawer === open.id ? error : undefined}
          onDiscard={async () => {
            closeTicket();
            await move(open, { status: 'done', beforeId: topOfDone() }, { skipMerge: true });
          }}
        />
      )}

      {project && importOpen && (
        <IssueImportDialog
          projectId={project.id}
          projectName={project.name}
          onClose={() => setImportOpen(false)}
          onImported={(created) => created.forEach(patchLocal)}
        />
      )}
    </div>
  );
}
