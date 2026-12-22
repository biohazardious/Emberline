import type { Run, RunForgeStatus } from '@emberline/protocol';
import { type FormEvent, useState } from 'react';
import { api, errorMessage } from '../../api';
import { Modal } from '../ui/Modal';

/** Pushes the run's branch and opens a pull request (a merge request on GitLab) for it. */
export function PullRequestDialog({
  run,
  forge,
  onDone,
  onClose,
}: {
  run: Pick<Run, 'id' | 'branch' | 'title'>;
  forge: RunForgeStatus | null;
  onDone: (status: RunForgeStatus) => void;
  onClose: () => void;
}) {
  const what = pullRequestWord(forge);
  const [title, setTitle] = useState(run.title ?? `Changes on ${run.branch ?? 'branch'}`);
  const [body, setBody] = useState('');
  const [draft, setDraft] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();

  const create = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(undefined);
    try {
      onDone(
        await api<RunForgeStatus>(`/api/runs/${run.id}/forge/pr`, 'POST', {
          title: title.trim() || undefined,
          body: body.trim() || undefined,
          draft,
          pushFirst: true,
        }),
      );
    } catch (err) {
      setError(errorMessage(err));
      setBusy(false);
    }
  };

  return (
    <Modal id="pr-dialog" title={`Create a ${what}`} onClose={onClose}>
      <form className="changes-form" onSubmit={(e) => void create(e)}>
        <p className="muted">
          This pushes <code>{run.branch}</code> to the project&apos;s remote first.
        </p>
        <label className="modal-field">
          Title
          <input className="input" value={title} autoFocus onChange={(e) => setTitle(e.target.value)} />
        </label>
        <label className="modal-field">
          Description
          <textarea className="input" rows={5} value={body} onChange={(e) => setBody(e.target.value)} />
        </label>
        <label className="changes-check">
          <input type="checkbox" checked={draft} onChange={(e) => setDraft(e.target.checked)} />
          Open it as a draft
        </label>
        {error && (
          <p className="form-error" role="alert">
            {error}
          </p>
        )}
        <div className="modal-actions">
          <button type="submit" className="btn btn-primary" disabled={busy || !title.trim()}>
            {busy ? 'Creating…' : `Create ${what}`}
          </button>
        </div>
      </form>
    </Modal>
  );
}

export const pullRequestWord = (forge: Pick<RunForgeStatus, 'provider'> | null): string =>
  forge?.provider === 'gitlab' ? 'merge request' : 'pull request';
