import type { PermissionMode, ReviewComment } from '@emberline/protocol';
import { useState } from 'react';
import { ApiRequestError, errorMessage } from '../../api';
import { requestSummary } from '../../reviewComments';
import { loadNoteDraft, saveNoteDraft } from '../../reviewDrafts';
import { Modal } from '../ui/Modal';
import { t } from '../../i18n';

type Target = 'same' | 'new';

interface Props {
  runId: string;
  /** The comments this send would carry (open plus addressed). */
  comments: ReviewComment[];
  /** Where it can send (`new` only for a ticket run). */
  targets: Target[];
  /** Resolves when the send worked; a rejection keeps the dialog open with the message. */
  onSend: (note: string, target: Target, permissionMode?: PermissionMode) => Promise<void>;
  onClose: () => void;
}

export function RequestChangesDialog({ runId, comments, targets, onSend, onClose }: Props) {
  const [note, setNote] = useState(() => loadNoteDraft(runId));
  const [target, setTarget] = useState<Target>('same');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [canStartNew, setCanStartNew] = useState(false);
  // The agent cannot ask for approvals in this run's mode: a new run can start in Autonomous mode, if the person chooses it.
  const [needsAutonomous, setNeedsAutonomous] = useState(false);

  const send = async (chosen: Target, permissionMode?: PermissionMode) => {
    setBusy(true);
    setError(null);
    try {
      await onSend(note.trim(), chosen, permissionMode);
    } catch (e) {
      setError(errorMessage(e));
      setCanStartNew(chosen === 'same' && e instanceof ApiRequestError && e.data.canStartNew === true);
      setNeedsAutonomous(
        e instanceof ApiRequestError &&
          !permissionMode &&
          (e.data.needsAutonomous === true || (chosen === 'new' && e.code === 'headless_needs_auto')),
      );
      setBusy(false);
    }
  };

  return (
    <Modal id="request-dialog" title={t('Request changes')} onClose={onClose}>
      <form
        className="changes-form"
        onSubmit={(e) => {
          e.preventDefault();
          void send(target);
        }}
      >
        {comments.length > 0 && <p data-testid="request-summary">{requestSummary(comments)}</p>}
        <label className="modal-field">
          {comments.length > 0 ? t('Note for the agent (optional)') : t('What should change?')}
          <textarea
            className="input"
            rows={4}
            maxLength={20_000}
            value={note}
            autoFocus
            onChange={(e) => {
              setNote(e.target.value);
              saveNoteDraft(runId, e.target.value);
            }}
          />
        </label>
        {targets.includes('new') && (
          <fieldset className="changes-targets">
            <legend>{t('Who does it')}</legend>
            <label>
              <input
                type="radio"
                name="target"
                checked={target === 'same'}
                onChange={() => setTarget('same')}
              />
              {t('This run goes on')}
            </label>
            <label>
              <input
                type="radio"
                name="target"
                checked={target === 'new'}
                onChange={() => setTarget('new')}
              />
              {t('A new run starts over from main')}
            </label>
            {target === 'new' && (
              <p className="muted">{t("The new run gets your comments, but not this run's changes.")}</p>
            )}
          </fieldset>
        )}
        {error && (
          <div className="form-error" role="alert">
            <p>{error}</p>
            {needsAutonomous ? (
              <button
                type="button"
                className="btn btn-sm"
                disabled={busy}
                onClick={() => void send('new', 'auto')}
              >
                {t('Start a new run in Autonomous mode')}
              </button>
            ) : (
              canStartNew && (
                <button type="button" className="btn btn-sm" disabled={busy} onClick={() => void send('new')}>
                  {t('Start a new run instead')}
                </button>
              )
            )}
          </div>
        )}
        <div className="modal-actions">
          <button
            type="submit"
            className="btn btn-primary"
            disabled={busy || (comments.length === 0 && !note.trim())}
          >
            {busy ? t('Sending…') : t('Send to the agent')}
          </button>
        </div>
      </form>
    </Modal>
  );
}
