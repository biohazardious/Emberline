import type { MergeUndoAction, RunMergeUndo, RunMergeUndoResult } from '@emberline/protocol';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { useLocation } from 'wouter';
import { api, errorMessage } from '../../api';
import { liveKeys } from '../../hooks/liveData';
import { t } from '../../i18n';
import { taskPath } from '../../projectPaths';
import { toastInfo } from '../../toast';
import { SectionState } from '../SectionState';
import { Modal } from '../ui/Modal';

export const mergeUndoLabel = (action: MergeUndoAction): string =>
  action === 'undo' ? t('Undo merge') : t('Bring merge back');

/** What happens to the branch, in one sentence. */
function effect({ action, branch, fileCount }: RunMergeUndo): string {
  if (action === 'undo')
    return fileCount === 1
      ? t("A new commit takes this run's work out of {branch}. {count} file changes:", {
          branch,
          count: fileCount,
        })
      : t("A new commit takes this run's work out of {branch}. {count} files change:", {
          branch,
          count: fileCount,
        });
  return fileCount === 1
    ? t("A new commit puts this run's work back into {branch}. {count} file changes:", {
        branch,
        count: fileCount,
      })
    : t("A new commit puts this run's work back into {branch}. {count} files change:", {
        branch,
        count: fileCount,
      });
}

function laterNote(later: number): string | null {
  if (later === 0) return null;
  return later === 1
    ? t('The {count} commit made after it stays.', { count: later })
    : t('The {count} commits made after it stay.', { count: later });
}

function ticketNote(ticket: RunMergeUndo['ticket']): string | null {
  if (!ticket) return null;
  return ticket.to === 'backlog'
    ? t('Task {key} goes back to Backlog. Nothing starts it by itself.', { key: ticket.key })
    : t('Task {key} goes back to Done.', { key: ticket.key });
}

/** Asks before one run's merge is undone, or brought back; what was merged after it stays. */
export function MergeUndoDialog({
  runId,
  projectId,
  onClose,
}: {
  runId: string;
  projectId: string;
  onClose: () => void;
}) {
  const client = useQueryClient();
  const [, navigate] = useLocation();
  const url = `/api/runs/${runId}/merge-undo`;
  const preview = useQuery({
    queryKey: ['merge-undo', runId],
    queryFn: () => api<RunMergeUndo>(url),
    // Always what is true now: this is what the person agrees to.
    gcTime: 0,
    staleTime: 0,
    retry: false,
  });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const p = preview.data;

  const run = async (fn: () => Promise<void>) => {
    setBusy(true);
    setError(undefined);
    try {
      await fn();
      onClose();
    } catch (e) {
      setError(errorMessage(e));
      setBusy(false);
      void preview.refetch();
    }
  };
  const confirm = ({ action, head }: RunMergeUndo) =>
    run(async () => {
      const done = await api<RunMergeUndoResult>(url, 'POST', { action, head });
      toastInfo(
        done.action === 'undo'
          ? t("This run's work is out of {branch}. You can bring it back any time.", { branch: done.branch })
          : t("This run's work is back in {branch}.", { branch: done.branch }),
      );
      for (const queryKey of [
        ['git', projectId],
        liveKeys.runs,
        ['run', runId],
        ['merge-check', runId],
        ['diff-summary', runId],
        liveKeys.tickets(projectId),
      ])
        void client.invalidateQueries({ queryKey });
    });
  const makeTicket = () =>
    run(async () => {
      const { ticketId } = await api<{ ticketId: string }>(`${url}/ticket`, 'POST', {});
      navigate(taskPath(projectId, ticketId));
    });

  const conflicts = p?.conflicts ?? [];
  return (
    <Modal id="merge-undo" title={mergeUndoLabel(p?.action ?? 'undo')} onClose={onClose}>
      {!p ? (
        <SectionState
          loading={preview.isPending}
          error={preview.error ?? undefined}
          onRetry={() => void preview.refetch()}
          loadingText={t('Checking what would change…')}
          errorPrefix={t('Could not check this merge')}
        />
      ) : (
        <>
          <ul className="modal-list" aria-label={t('Commits')}>
            {p.commits.map((c) => (
              <li key={c.shortSha}>
                <code>{c.shortSha}</code> {c.subject}
              </li>
            ))}
          </ul>
          {conflicts.length > 0 ? (
            <>
              <p className="banner banner-warn">
                {t(
                  'Later work changed the same places, so Emberline cannot do this by itself. An agent can do it as a task and keep the later work.',
                )}
              </p>
              <ul className="modal-list" aria-label={t('Conflicting files')}>
                {conflicts.map((file) => (
                  <li key={file}>
                    <code>{file}</code>
                  </li>
                ))}
              </ul>
            </>
          ) : (
            <>
              <p>{effect(p)}</p>
              <ul className="modal-list" aria-label={t('Files that change')}>
                {p.files.map((file) => (
                  <li key={file}>
                    <code>{file}</code>
                  </li>
                ))}
                {p.fileCount > p.files.length && (
                  <li className="muted">{t('and {count} more', { count: p.fileCount - p.files.length })}</li>
                )}
              </ul>
              {[laterNote(p.later), ticketNote(p.ticket)].map((note) => note && <p key={note}>{note}</p>)}
              {p.dirty && (
                <p className="banner banner-error" role="alert">
                  {t('The project folder has uncommitted changes. Commit or discard them first.')}
                </p>
              )}
            </>
          )}
          <div className="modal-actions">
            {conflicts.length === 0 ? (
              <button
                type="button"
                className={`btn ${p.action === 'undo' ? 'danger' : 'btn-primary'}`}
                disabled={busy || p.dirty}
                onClick={() => void confirm(p)}
              >
                {busy ? t('Working…') : mergeUndoLabel(p.action)}
              </button>
            ) : (
              <button
                type="button"
                className="btn btn-primary"
                disabled={busy}
                onClick={() => void makeTicket()}
              >
                {p.conflictTicketId ? t('Open its task') : t('Create a task for it')}
              </button>
            )}
            <button type="button" className="btn btn-ghost" autoFocus onClick={onClose}>
              {t('Cancel')}
            </button>
          </div>
        </>
      )}
      {error && (
        <p className="form-error" role="alert">
          {error}
        </p>
      )}
    </Modal>
  );
}
