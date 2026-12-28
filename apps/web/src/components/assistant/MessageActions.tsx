import type { AssistantMessage } from '@emberline/protocol';
import { Undo2 } from 'lucide-react';
import { dateLocale, t } from '../../i18n';
import { CopyButton } from '../ui/CopyButton';

/** Under a message: when it was written, and what can be done with it. */
export function MessageActions({
  message,
  onGoBack,
}: {
  message: AssistantMessage;
  /** Missing where the chat cannot go back to this message. */
  onGoBack?: () => void;
}) {
  const at = new Date(message.createdAt);
  return (
    <div className="assistant-message-actions">
      <time dateTime={message.createdAt} title={at.toLocaleString(dateLocale)}>
        {at.toLocaleTimeString(dateLocale, { hour: '2-digit', minute: '2-digit' })}
      </time>
      {onGoBack && (
        <button
          type="button"
          className="icon-btn"
          aria-label={t('Go back to this message')}
          title={t('Go back to this message')}
          onClick={onGoBack}
        >
          <Undo2 className="icon" aria-hidden />
        </button>
      )}
      {/* The text of a report is a note for the model. */}
      {message.text && !message.report && <CopyButton text={message.text} label={t('Copy message')} />}
    </div>
  );
}
