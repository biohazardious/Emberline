import type { GitRollbackPreview, GitRollbackResult } from '@emberline/protocol';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { api, errorMessage } from '../../api';
import { toastInfo } from '../../toast';
import { SectionState } from '../SectionState';
import { Modal } from '../ui/Modal';

const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`;

/** What would bring the commits back after a roll back, one sentence each. */
export function returnsNotes(p: GitRollbackPreview): string[] {
  const notes: string[] = [];
  if (p.onOrigin)
    notes.push(
      p.autoPull
        ? `origin still has commits you are about to remove, and auto-pull brings them back within minutes. Turn auto-pull off first if they should stay away.`
        : `origin still has commits you are about to remove. The next pull brings them back.`,
    );
  if (p.runs.length > 0)
    notes.push(
      `${plural(p.runs.length, 'run')} may have started from these commits. Merging ${p.runs.length === 1 ? 'it' : 'them'} would bring the commits back.`,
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
        `Rolled ${done.branch} back to ${sha.slice(0, 8)}. The old state is kept as backup ${done.backup}.`,
      );
      await client.invalidateQueries({ queryKey: ['git', projectId] });
      onClose();
    } catch (e) {
      setError(errorMessage(e));
      setBusy(false);
      void preview.refetch();
    }
  };

  return (
    <Modal id="roll-back" title={`Roll back to ${sha.slice(0, 8)}`} onClose={onClose}>
      {!p ? (
        <SectionState
          loading={preview.isPending}
          error={preview.error ?? undefined}
          onRetry={() => void preview.refetch()}
          loadingText="Checking what would go…"
          errorPrefix="Could not check this roll back"
        />
      ) : (
        <>
          <p>
            {p.branch} loses {plural(p.count, 'commit')}, kept in a backup that you can bring back later.
          </p>
          <ul className="modal-list" aria-label="Commits that go">
            {p.commits.map((c) => (
              <li key={c.shortSha}>
                <code>{c.shortSha}</code> {c.subject}
              </li>
            ))}
            {p.count > p.commits.length && (
              <li className="muted">and {plural(p.count - p.commits.length, 'older commit')}</li>
            )}
          </ul>
          {returnsNotes(p).map((note) => (
            <p key={note} className="banner banner-warn">
              {note}
            </p>
          ))}
          {p.dirty && (
            <p className="banner banner-error" role="alert">
              The project folder has uncommitted changes. Commit or discard them first.
            </p>
          )}
          <div className="modal-actions">
            <button
              type="button"
              className="btn danger"
              disabled={busy || p.dirty}
              onClick={() => void rollBack(p.head)}
            >
              {busy ? 'Rolling back…' : `Roll back ${plural(p.count, 'commit')}`}
            </button>
            <button type="button" className="btn btn-ghost" autoFocus onClick={onClose}>
              Cancel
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
