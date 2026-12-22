import { RUN_STATUS_LABELS, type RunStatus, type RunStatusKind } from '@emberline/protocol';
import { statusSummary } from '../runStatus';
import './run-status.css';
import { t } from '../i18n';

/** The status shape. Each status has its own, so it can be told without colour; a label or text goes beside it. */
export function StatusMark({ kind }: { kind: RunStatusKind }) {
  return <span className={`status-mark status-mark-${kind}`} aria-hidden="true" />;
}

/** The status in the same shape and words everywhere: a run, a task or a project. */
export function StatusLabel({ status }: { status: RunStatus }) {
  return (
    <span className={`status-label status-label-${status.kind}`} title={statusSummary(status)}>
      <StatusMark kind={status.kind} />
      {t(RUN_STATUS_LABELS[status.kind])}
    </span>
  );
}
