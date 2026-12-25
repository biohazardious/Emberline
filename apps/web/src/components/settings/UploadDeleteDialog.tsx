import type { Upload } from '@emberline/protocol';
import { useEffect, useRef } from 'react';
import { formatBytes } from '../../buildOutputs';
import { t } from '../../i18n';
import { isNeeded } from '../../uploadFilter';
import { Modal } from '../ui/Modal';

/** So many names of files that nothing needs are listed. Those still needed are all there. */
const LISTED = 8;

export const sizeOf = (uploads: readonly Upload[]) =>
  formatBytes(uploads.reduce((sum, x) => sum + x.sizeBytes, 0));

/** What still needs a file. */
const reasons = ({ neededBy, proposed }: Upload): string[] => [
  ...(neededBy.length > 0
    ? [t('{tasks} is not finished and still needs this file.', { tasks: neededBy.join(', ') })]
    : []),
  ...(proposed
    ? [t('Work that the assistant proposed, and that you have not started yet, needs this file.')]
    : []),
];

/** Says how many files go and which of them are still needed, before any is deleted. */
export function UploadDeleteDialog({
  files,
  about,
  onDelete,
  onClose,
}: {
  files: readonly Upload[];
  /** Why these files, when the person did not pick them one by one. */
  about?: string;
  onDelete: (files: readonly Upload[]) => void;
  onClose: () => void;
}) {
  const needed = files.filter(isNeeded);
  const free = files.filter((x) => !isNeeded(x));
  const one = files.length === 1 ? files[0]! : null;
  const some = needed.length > 0 && free.length > 0;
  // The dialog takes the focus only once it is open, so autoFocus would come too early.
  const primary = useRef<HTMLButtonElement>(null);
  useEffect(() => primary.current?.focus(), []);
  return (
    <Modal
      id="upload-delete"
      title={
        one
          ? t('Delete {name}?', { name: one.name })
          : t('Delete {count} files ({size})?', { count: files.length, size: sizeOf(files) })
      }
      onClose={onClose}
    >
      <div className="upload-delete">
        {about && <p>{about}</p>}
        {!one && needed.length > 0 && (
          <p className="upload-needed">
            {some
              ? t('Still needed: {count} of {total} files.', { count: needed.length, total: files.length })
              : t('All of these files are still needed.')}
          </p>
        )}
        {one ? (
          reasons(one).map((reason) => (
            <p key={reason} className="upload-needed">
              {reason}
            </p>
          ))
        ) : (
          <ul className="modal-list">
            {needed.map((file) => (
              <li key={file.url}>
                {file.name}
                <span className="upload-needed small">{reasons(file).join(' ')}</span>
              </li>
            ))}
            {free.slice(0, LISTED).map((file) => (
              <li key={file.url}>{file.name}</li>
            ))}
            {free.length > LISTED && <li>{t('and {count} more', { count: free.length - LISTED })}</li>}
          </ul>
        )}
        <p>
          {one
            ? t('It cannot be brought back. Its chat or task stays.')
            : t('They cannot be brought back. Their chats and tasks stay.')}
        </p>
        <div className="modal-actions">
          {some && (
            <button ref={primary} type="button" className="btn btn-primary" onClick={() => onDelete(free)}>
              {t('Keep what is needed, delete {count}', { count: free.length })}
            </button>
          )}
          <button
            ref={some ? undefined : primary}
            type="button"
            className="btn danger"
            onClick={() => onDelete(files)}
          >
            {one ? t('Delete') : t('Delete all {count}', { count: files.length })}
          </button>
          <button type="button" className="btn" onClick={onClose}>
            {t('Cancel')}
          </button>
        </div>
      </div>
    </Modal>
  );
}
