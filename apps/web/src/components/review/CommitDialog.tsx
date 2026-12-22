import type { GitCommitResponse, Run, RunDiffSummary } from '@emberline/protocol';
import { useQuery } from '@tanstack/react-query';
import { type FormEvent, useState } from 'react';
import { api, errorMessage } from '../../api';
import { branchDiffQuery } from '../run/branchDiff';
import { Modal } from '../ui/Modal';
import { t } from '../../i18n';

/** Commits the run's uncommitted work: all of it, or the files a person picks. */
export function CommitDialog({
  run,
  onDone,
  onClose,
}: {
  run: Pick<Run, 'id' | 'branch'>;
  onDone: (notice: string) => void;
  onClose: () => void;
}) {
  const diff = useQuery({ ...branchDiffQuery(run.id), refetchOnMount: 'always' });
  const files = (diff.data?.files ?? []).filter((f) => f.staged || f.unstaged);
  const [left, setLeft] = useState<ReadonlySet<string>>(new Set());
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const picked = files.filter((f) => !left.has(f.path));

  const commit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(undefined);
    try {
      const all = picked.length === files.length;
      if (!all) {
        const stage = (body: object) => api<RunDiffSummary>(`/api/runs/${run.id}/git/stage`, 'POST', body);
        await stage({ all: true, unstage: true });
        await stage({ paths: picked.map((f) => f.path) });
      }
      const res = await api<GitCommitResponse>(`/api/runs/${run.id}/git/commit`, 'POST', {
        message: message.trim(),
        stageAll: all,
      });
      onDone(t('Committed {sha} on {branch}.', { sha: res.sha, branch: res.branch ?? t('the branch') }));
    } catch (err) {
      setError(errorMessage(err));
      setBusy(false);
    }
  };

  return (
    <Modal
      id="commit-dialog"
      title={t('Commit on {branch}', { branch: run.branch ?? t('the branch') })}
      onClose={onClose}
    >
      {diff.data && files.length === 0 ? (
        <p>{t('Everything on this branch is committed.')}</p>
      ) : (
        <form className="changes-form" onSubmit={(e) => void commit(e)}>
          <label className="modal-field">
            {t('Message')}
            <input
              className="input"
              value={message}
              autoFocus
              maxLength={4000}
              onChange={(e) => setMessage(e.target.value)}
            />
          </label>
          <fieldset className="changes-pick">
            <legend>
              {t('Files ({count} of {count2})', { count: picked.length, count2: files.length })}
            </legend>
            {files.map((f) => (
              <label key={f.path}>
                <input
                  type="checkbox"
                  checked={!left.has(f.path)}
                  onChange={(e) => {
                    const next = new Set(left);
                    if (e.target.checked) next.delete(f.path);
                    else next.add(f.path);
                    setLeft(next);
                  }}
                />
                <code>{f.path}</code>
              </label>
            ))}
          </fieldset>
          {error && (
            <p className="form-error" role="alert">
              {error}
            </p>
          )}
          <div className="modal-actions">
            <button
              type="submit"
              className="btn btn-primary"
              disabled={busy || !message.trim() || picked.length === 0}
            >
              {busy ? t('Committing…') : t('Commit')}
            </button>
          </div>
        </form>
      )}
    </Modal>
  );
}
