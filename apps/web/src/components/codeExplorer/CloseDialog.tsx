import { useEffect, useRef, useState } from 'react';
import { errorMessage } from '../../api';
import { fileName } from '../../fileSelection';
import { t } from '../../i18n';
import { Modal } from '../ui/Modal';
import { PathList } from './FileDialogs';

/** Asks what becomes of unsaved changes before their files are closed. */
export function CloseDialog({
  paths,
  onSave,
  onLeave,
  onCancel,
}: {
  /** The files with unsaved changes. */
  paths: readonly string[];
  /** Rejects when one could not be saved: then all stay open. */
  onSave: () => Promise<void>;
  /** Closes the files, whatever was saved. */
  onLeave: () => void;
  onCancel: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const primary = useRef<HTMLButtonElement>(null);
  useEffect(() => primary.current?.focus(), []);

  const save = async () => {
    setBusy(true);
    setError(null);
    try {
      await onSave();
      onLeave();
    } catch (err) {
      setError(errorMessage(err));
      setBusy(false);
    }
  };

  return (
    <Modal
      id="close-dialog"
      title={
        paths.length === 1
          ? t('Save changes to {name}?', { name: fileName(paths[0]!) })
          : t('Save changes to {count} files?', { count: paths.length })
      }
      onClose={onCancel}
    >
      {paths.length > 1 && <PathList paths={paths} />}
      {error && (
        <p className="code-file-error" role="alert">
          {error}
        </p>
      )}
      <div className="modal-actions">
        <button
          ref={primary}
          type="button"
          className="btn btn-primary"
          disabled={busy}
          onClick={() => void save()}
        >
          {t('Save and close')}
        </button>
        <button type="button" className="btn danger" disabled={busy} onClick={onLeave}>
          {t('Close without saving')}
        </button>
        <button type="button" className="btn" onClick={onCancel}>
          {t('Cancel')}
        </button>
      </div>
    </Modal>
  );
}
