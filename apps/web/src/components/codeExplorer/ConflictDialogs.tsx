import { useEffect, useRef } from 'react';
import { fileName } from '../../fileSelection';
import { t } from '../../i18n';
import { Modal } from '../ui/Modal';
import { PathList } from './FileDialogs';

/** Asks what to do with a text made from a version of the file that is not there any more. */
export function OutdatedDialog({
  path,
  gone,
  onOverwrite,
  onLoad,
  onCancel,
}: {
  path: string;
  /** The file was deleted: there is no newer version to look at. */
  gone: boolean;
  onOverwrite: () => void;
  onLoad: () => void;
  onCancel: () => void;
}) {
  const cancel = useRef<HTMLButtonElement>(null);
  useEffect(() => cancel.current?.focus(), []);
  const name = fileName(path);
  return (
    <Modal
      id="outdated-dialog"
      title={
        gone
          ? t('{name} was deleted since you opened it', { name })
          : t('{name} was changed since you opened it', { name })
      }
      onClose={onCancel}
    >
      <p>
        {gone
          ? t('An agent or another page deleted it. Your text is not saved yet.')
          : t(
              'An agent or another page saved it. Your text is not saved yet, and only one of the two can stay.',
            )}
      </p>
      <div className="modal-actions">
        <button ref={cancel} type="button" className="btn btn-primary" onClick={onCancel}>
          {t('Go on editing')}
        </button>
        <button type="button" className="btn danger" onClick={onOverwrite}>
          {gone ? t('Save it again') : t('Replace it with mine')}
        </button>
        {!gone && (
          <button type="button" className="btn danger" onClick={onLoad}>
            {t('Drop mine and show the new one')}
          </button>
        )}
      </div>
    </Modal>
  );
}

/** Asks what to do with files to upload whose names are taken. */
export function UploadDialog({
  taken,
  unsaved,
  agentWorking,
  busy,
  onUpload,
  onCancel,
}: {
  taken: readonly string[];
  /** Those of them that are open with changes that were not saved. */
  unsaved: readonly string[];
  agentWorking: boolean;
  busy: boolean;
  onUpload: (onConflict: 'replace' | 'keep_both') => void;
  onCancel: () => void;
}) {
  const primary = useRef<HTMLButtonElement>(null);
  useEffect(() => primary.current?.focus(), []);
  return (
    <Modal
      id="upload-dialog"
      title={
        taken.length === 1
          ? t('{name} is already there', { name: fileName(taken[0]!) })
          : t('{count} names are already there', { count: taken.length })
      }
      onClose={onCancel}
    >
      {taken.length > 1 && <PathList paths={taken} />}
      <p>{t('Nothing was uploaded yet. What you replace cannot be brought back here.')}</p>
      {unsaved.length > 0 && (
        <p className="code-file-warning">
          {t('Unsaved changes are lost if you replace: {list}', { list: unsaved.map(fileName).join(', ') })}
        </p>
      )}
      {agentWorking && (
        <p className="code-file-warning">{t('An agent is working in these files right now.')}</p>
      )}
      <div className="modal-actions">
        <button
          ref={primary}
          type="button"
          className="btn btn-primary"
          disabled={busy}
          onClick={() => onUpload('keep_both')}
        >
          {t('Keep both')}
        </button>
        <button type="button" className="btn danger" disabled={busy} onClick={() => onUpload('replace')}>
          {t('Replace')}
        </button>
        <button type="button" className="btn" onClick={onCancel}>
          {t('Cancel')}
        </button>
      </div>
    </Modal>
  );
}
