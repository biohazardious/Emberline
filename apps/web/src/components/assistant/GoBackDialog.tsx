import { type AssistantMessage, staysInChat } from '@emberline/protocol';
import { useState } from 'react';
import { Link } from 'wouter';
import { errorMessage } from '../../api';
import { t } from '../../i18n';
import { taskPath } from '../../projectPaths';
import { Modal } from '../ui/Modal';

/** Says what leaves the chat and what stays done, before the person goes back to one of their messages. */
export function GoBackDialog({
  message,
  messages,
  onGoBack,
  onClose,
}: {
  message: AssistantMessage;
  messages: readonly AssistantMessage[];
  onGoBack: () => Promise<void>;
  onClose: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const after = messages.filter((m) => m.id >= message.id);
  const count = after.filter((m) => !staysInChat(m)).length;
  const started = after.filter((m) => staysInChat(m) && !m.report);
  const tickets = [...new Map(started.flatMap((m) => m.tickets).map((x) => [x.id, x])).values()];
  const other = started.some((m) => ['settings', 'actions', 'deploy'].includes(m.proposal?.kind ?? ''));

  return (
    <Modal id="assistant-go-back" title={t('Go back to this message?')} onClose={onClose}>
      <p>
        {count === 1
          ? t('It leaves the chat.')
          : t('It leaves the chat with the talk after it, {count} messages in all.', { count })}{' '}
        {message.files.some((file) => !file.gone)
          ? t('Its text and its files go back into the message box, to change and send again.')
          : t('Its text goes back into the message box, to change and send again.')}
      </p>
      {started.length > 0 && (
        <div className="banner banner-warn assistant-stays">
          <p>{t('What was started since then is not undone, and its card stays in the chat.')}</p>
          {tickets.length > 0 && (
            <ul className="modal-list" aria-label={t('Tasks')}>
              {tickets.map(({ id, projectId, key, title, status }) => (
                <li key={id}>
                  <Link href={taskPath(projectId, id)} onClick={onClose}>
                    {key} {title}
                  </Link>
                  {status === 'done' && (
                    <>
                      {' · '}
                      <Link href={`/projects/${encodeURIComponent(projectId)}/git`} onClick={onClose}>
                        {t('Undo its merge in Git')}
                      </Link>
                    </>
                  )}
                </li>
              ))}
            </ul>
          )}
          {other && <p>{t('Settings it changed and steps it did stay as they are now.')}</p>}
        </div>
      )}
      {error && (
        <p className="form-error" role="alert">
          {error}
        </p>
      )}
      <div className="modal-actions">
        <button
          type="button"
          className="btn btn-primary"
          disabled={busy}
          onClick={() => {
            setBusy(true);
            setError(undefined);
            onGoBack()
              .then(onClose)
              .catch((e: unknown) => {
                setError(errorMessage(e));
                setBusy(false);
              });
          }}
        >
          {busy ? t('Working…') : t('Go back')}
        </button>
        <button type="button" className="btn btn-ghost" onClick={onClose}>
          {t('Cancel')}
        </button>
      </div>
    </Modal>
  );
}
