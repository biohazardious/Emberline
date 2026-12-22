import type { GitRollbackPreview, GitRollbackResult } from '@emberline/protocol';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { api, errorMessage } from '../../api';
import { toastInfo } from '../../toast';
import { SectionState } from '../SectionState';
import { Modal } from '../ui/Modal';
import { t } from '../../i18n';

/** What would bring the commits back after a roll back, one sentence each. */
export function returnsNotes(p: GitRollbackPreview): string[] {
  const notes: string[] = [];
  if (p.onOrigin)
    notes.push(
      p.autoPull
        ? t(
            'origin still has commits you are about to remove, and auto-pull brings them back within minutes. Turn auto-pull off first if they should stay away.',
          )
        : t('origin still has commits you are about to remove. The next pull brings them back.'),
    );
  if (p.runs.length > 0)
    notes.push(
      p.runs.length === 1
        ? t('{count} run may have started from these commits. Merging it would bring the commits back.', {
            count: p.runs.length,
          })
        : t('{count} runs may have started from these commits. Merging them would bring the commits back.', {
            count: p.runs.length,
          }),
    );
  return notes;
}

/** Asks before a branch goes back to an earlier commit, naming every commit that goes. */
export function RollbackDialog({
  projectId,
  sha,
  onClose,
}: {
  projectId: string;
  sha: string;
  onClose: () => void;
}) {
  const client = useQueryClient();
  const url = `/api/projects/${projectId}/git/rollback`;
  const preview = useQuery({
    queryKey: ['git', projectId, 'rollback', sha],
    queryFn: () => api<GitRollbackPreview>(`${url}?sha=${sha}`),
    // Always what is true now: this is what the person agrees to.
    gcTime: 0,
    staleTime: 0,
  });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const p = preview.data;

  const rollBack = async (head: string) => {
    setBusy(true);
    setError(undefined);
    try {
      const done = await api<GitRollbackResult>(url, 'POST', { sha, head });
      toastInfo(
        t('Rolled {branch} back to {sha}. The old state is kept as backup {backup}.', {
          branch: done.branch,
          sha: sha.slice(0, 8),
          backup: done.backup,
        }),
      );
      await client.invalidateQueries({ queryKey: ['git', projectId] });
      onClose();
    } catch (e) {
      setError(errorMessage(e));
      setBusy(false);
      void preview.refetch();
    }
  };

  const older = p ? p.count - p.commits.length : 0;
  return (
    <Modal id="roll-back" title={t('Roll back to {sha}', { sha: sha.slice(0, 8) })} onClose={onClose}>
      {!p ? (
        <SectionState
          loading={preview.isPending}
          error={preview.error ?? undefined}
          onRetry={() => void preview.refetch()}
          loadingText={t('Checking what would go…')}
          errorPrefix={t('Could not check this roll back')}
        />
      ) : (
        <>
          <p>
            {p.count === 1
              ? t('{branch} loses {count} commit, kept in a backup that you can bring back later.', {
                  branch: p.branch,
                  count: p.count,
                })
              : t('{branch} loses {count} commits, kept in a backup that you can bring back later.', {
                  branch: p.branch,
                  count: p.count,
                })}
          </p>
          <ul className="modal-list" aria-label={t('Commits that go')}>
            {p.commits.map((c) => (
              <li key={c.shortSha}>
                <code>{c.shortSha}</code> {c.subject}
              </li>
            ))}
            {p.count > p.commits.length && (
              <li className="muted">
                {older === 1
                  ? t('and {older} older commit', { older })
                  : t('and {older} older commits', { older })}
              </li>
            )}
          </ul>
          {returnsNotes(p).map((note) => (
            <p key={note} className="banner banner-warn">
              {note}
            </p>
          ))}
          {p.dirty && (
            <p className="banner banner-error" role="alert">
              {t('The project folder has uncommitted changes. Commit or discard them first.')}
            </p>
          )}
          <div className="modal-actions">
            <button
              type="button"
              className="btn danger"
              disabled={busy || p.dirty}
              onClick={() => void rollBack(p.head)}
            >
              {busy
                ? t('Rolling back…')
                : p.count === 1
                  ? t('Roll back {count} commit', { count: p.count })
                  : t('Roll back {count} commits', { count: p.count })}
            </button>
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
