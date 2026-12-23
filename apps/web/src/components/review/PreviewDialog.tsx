import type { RunPreviewStatus } from '@emberline/protocol';
import { type FormEvent, useState } from 'react';
import { api, errorMessage } from '../../api';
import { startsToo } from '../../containerPreview';
import { Modal } from '../ui/Modal';
import { t } from '../../i18n';

/** Starts a server for the run's own working copy, so its result can be opened before the merge. */
export function PreviewDialog({
  runId,
  status,
  onDone,
  onClose,
}: {
  runId: string;
  status: RunPreviewStatus | null;
  onDone: (status: RunPreviewStatus) => void;
  onClose: () => void;
}) {
  const [command, setCommand] = useState(status?.command || status?.detectedCommand || 'npm run dev');
  const [port, setPort] = useState('');
  const [together, setTogether] = useState(true);
  const others = startsToo(status);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();

  const start = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(undefined);
    try {
      onDone(
        await api<RunPreviewStatus>(`/api/runs/${runId}/preview/start`, 'POST', {
          command: command.trim() || undefined,
          port: port ? Number(port) : undefined,
          alone: others.length > 0 && !together ? true : undefined,
        }),
      );
    } catch (err) {
      setError(errorMessage(err));
      setBusy(false);
    }
  };

  return (
    <Modal id="preview-dialog" title={t('Start a preview')} onClose={onClose}>
      <form className="changes-form" onSubmit={(e) => void start(e)}>
        <label className="modal-field">
          {t('Command')}
          <input
            className="input mono"
            value={command}
            autoFocus
            onChange={(e) => setCommand(e.target.value)}
          />
        </label>
        <label className="modal-field">
          {t('Port (chosen for you when empty)')}
          <input
            className="input"
            type="number"
            min={1}
            max={65535}
            value={port}
            onChange={(e) => setPort(e.target.value)}
          />
        </label>
        {others.length > 0 && (
          <label className="preview-together">
            <input type="checkbox" checked={together} onChange={(e) => setTogether(e.target.checked)} />
            <span>
              {t('Also start the projects it uses, from main: {names}', {
                names: others.map((p) => p.name).join(', '),
              })}
            </span>
          </label>
        )}
        {error && (
          <p className="form-error" role="alert">
            {error}
          </p>
        )}
        <div className="modal-actions">
          <button type="submit" className="btn btn-primary" disabled={busy}>
            {busy ? t('Starting…') : t('Start preview')}
          </button>
        </div>
      </form>
    </Modal>
  );
}
