import type { AgentPersona, BulkTicketResult, Project, Run, Ticket, TicketStatus } from '@emberline/protocol';
import type { BoardSelectionState } from '../../hooks/useBoardSelection';
import type { Unmergeable } from '../../reviewComments';
import type { MergeConsent } from '../../runMerge';
import type { SyncResolvingNotice } from '../../syncResolution';
import type { TaskFilter } from '../../taskFilter';
import type { AnswerProblem } from '../../answer';
import type { MaterialCandidate, WizardMaterial } from '../wizard/materials';

export const POSITION_STEP = 1024;

export const byPosition = (a: Ticket, b: Ticket) => a.position - b.position;

/** Position that slots a ticket in front of `beforeId` (or at the end) of an ordered column. */
export function slotPosition(column: Ticket[], beforeId: string | null): number {
  const index = beforeId ? column.findIndex((t) => t.id === beforeId) : -1;
  const next = index === -1 ? undefined : column[index];
  const prev = index === -1 ? column.at(-1) : column[index - 1];
  if (prev && next) return (prev.position + next.position) / 2;
  if (next) return next.position - POSITION_STEP;
  if (prev) return prev.position + POSITION_STEP;
  return POSITION_STEP;
}

export interface DropTarget {
  status: TicketStatus;
  beforeId: string | null;
}

export interface BoardCtx {
  projectId: string;
  project: Project | undefined;
  tickets: Ticket[] | undefined;
  allColumns: Map<TicketStatus, Ticket[]>;
  visibleColumns: Map<TicketStatus, Ticket[]>;
  latestRun: Map<string, Run>;
  canSeed: boolean;
  bulkSelection: BoardSelectionState;
  onBulkApplied: (result: BulkTicketResult) => void;
  filter: TaskFilter;
  filterActive: boolean;
  filteredCount: number;
  updateFilter: (next: TaskFilter) => void;
  openImport: () => void;
  patchTicket: (ticket: Ticket) => void;
  error: string | undefined;
  setError: (message: string | undefined) => void;
  /** The key of the task whose work is being merged. */
  merging?: string | undefined;
  blockedDrop: { ticket: Ticket; target: DropTarget; count: number; consent: MergeConsent } | undefined;
  /** A check of the app whose agent changed files, dropped on Done. */
  leftFilesDrop:
    { ticket: Ticket; target: DropTarget; runId: string; files: string[]; consent: MergeConsent } | undefined;
  clearLeftFilesDrop: () => void;
  missingDrop: { ticket: Ticket; target: DropTarget; why: Unmergeable } | undefined;
  resolvingNotice?: SyncResolvingNotice | undefined;
  /** A merge that stopped on conflicts. */
  conflictDrop: { ticket: Ticket; runId: string; files: string[] } | undefined;
  clearConflictDrop: () => void;
  clearBlockedDrop: () => void;
  clearMissingDrop: () => void;
  clearResolvingNotice?: () => void;
  moveTicket: (
    ticket: Ticket,
    target: DropTarget,
    opts?: MergeConsent & { skipMerge?: boolean },
  ) => Promise<void>;
  openTicket: (id: string) => void;
}

export interface DrawerCtx {
  ticket: Ticket;
  allTickets: Ticket[];
  /** The run that says how far the task is; absent before its first start. */
  run: Run | undefined;
  /** Who a new run is for. */
  persona: AgentPersona;
  title: string;
  setTitle: (value: string) => void;
  body: string;
  setBody: (value: string) => void;
  priority: number;
  setPriority: (value: number) => void;
  /** Files chosen for the task, not saved yet. */
  files: readonly WizardMaterial[];
  fileProblems: readonly AnswerProblem[];
  /** Undefined while an agent works on it, or when it is done: nobody would read them. */
  addFiles: ((files: readonly MaterialCandidate[]) => void) | undefined;
  removeFile: (id: string) => void;
  dirty: boolean;
  /** Back to what is saved. */
  discard: () => void;
  busyAction: string | undefined;
  setBusyAction: (value: string | undefined) => void;
  save: () => Promise<void>;
  onChanged: (ticket: Ticket) => void;
  onMove: (status: TicketStatus) => void;
  /** What moving it to another column sets off, if anything. */
  moveNote: string;
}
