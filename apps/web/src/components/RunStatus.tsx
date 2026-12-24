import type { RunStatus, RunStatusKind } from '@emberline/protocol';
import { endedWithoutMerge, statusName, statusSummary } from '../runStatus';
import './run-status.css';

/** The status shape. Each status has its own, so it can be told without colour; a label or text goes beside it. */
export function StatusMark({ kind }: { kind: RunStatusKind | 'ended' }) {
  return <span className={`status-mark status-mark-${kind}`} aria-hidden="true" />;
}

/** Which shape a run gets: the check mark is only for work that was merged. */
export const markOf = (status: RunStatus): RunStatusKind | 'ended' =>
  endedWithoutMerge(status) ? 'ended' : status.kind;

/** The status in the same shape and words everywhere: a run, a task or a project. */
export function StatusLabel({ status }: { status: RunStatus }) {
  return (
    <span className={`status-label status-label-${markOf(status)}`} title={statusSummary(status)}>
      <StatusMark kind={markOf(status)} />
      {statusName(status)}
    </span>
  );
}
