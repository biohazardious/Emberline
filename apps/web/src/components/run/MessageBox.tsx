import type { Run } from '@emberline/protocol';
import { useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';
import { clearDraft, loadDraft, saveDraft } from '../../answer';
import { api, errorMessage } from '../../api';
import { liveKeys } from '../../hooks/liveData';
import { MoreMenu } from '../ui/MoreMenu';
import { STAGE_TEMPLATES } from './runEvents';
import { t } from '../../i18n';

/** Whether the run takes a message: its agent is up, or its session can be continued. */
export const takesMessage = (run: Run): boolean =>
  (!run.endedAt && !run.oneShot && run.state !== 'queued' && run.state !== 'starting') || run.resumable;

/** Its agent takes a message once it has finished; until then one can be written, but not sent. */
export const takesMessageLater = (run: Run): boolean => Boolean(run.oneShot) && run.status.kind === 'working';

function placeholder(run: Run): string {
  if (takesMessageLater(run)) return t('Write a message now and send it when the agent has finished');
  if (run.status.reason === 'first_message') return t('Write the first message');
  if (run.status.kind === 'working') return t('Send a message; the agent reads it after this step');
  if (run.status.kind === 'done') return t('Continue this task');
  return t('Ask for a change or a follow-up');
}

/** A message to the agent at any time. What is typed is kept as a draft until it is sent. */
export function MessageBox({
  run,
  onTask,
  prepared,
}: {
  run: Run;
  /** The run is its task's current one. */
  onTask: boolean;
  /** A message a button prepared; a new object adds it to the box. */
  prepared?: { text: string };
}) {
  const client = useQueryClient();
  const [text, setTextState] = useState(() => loadDraft(run.id));
  const boxRef = useRef<HTMLTextAreaElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const later = takesMessageLater(run);
  // A session that ended can also just go on, without a word.
  const canContinue = Boolean(run.endedAt) && run.resumable && run.status.kind !== 'ready';
  const setText = (value: string) => {
    setTextState(value);
    saveDraft(run.id, value);
  };

  const addText = (more: string) => setText(text.trim() ? `${text.trimEnd()}\n\n${more}` : more);
  const add = useRef(addText);
  add.current = addText;
  useEffect(() => {
    if (!prepared) return;
    add.current(prepared.text);
    boxRef.current?.focus();
  }, [prepared]);

  const send = async () => {
    const message = text.trim();
    if (busy || later || (!message && !canContinue)) return;
    setBusy(true);
    setError(undefined);
    try {
      if (!message) await api(`/api/runs/${run.id}/resume`, 'POST', {});
      // Through its task, so a task that was in review or done is in progress again.
      else if (onTask) await api(`/api/tickets/${run.ticketId}/prompt`, 'POST', { text: message });
      else await api(`/api/runs/${run.id}/prompt`, 'POST', { text: message });
      setTextState('');
      clearDraft(run.id);
      void client.invalidateQueries({ queryKey: liveKeys.runs });
      void client.invalidateQueries({ queryKey: ['run-timeline', run.id] });
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        void send();
      }}
    >
      <div className="ask-form">
        <textarea
          id="run-message"
          ref={boxRef}
          className="input"
          rows={1}
          maxLength={20_000}
          aria-label={t('Message to the agent')}
          placeholder={placeholder(run)}
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
              e.preventDefault();
              void send();
            }
          }}
        />
        <button
          type="submit"
          className="btn btn-sm"
          disabled={busy || later || (!text.trim() && !canContinue)}
        >
          {busy ? t('Sending…') : text.trim() || !canContinue ? t('Send') : t('Continue')}
        </button>
        <MoreMenu
          label={t('Prepared')}
          ariaLabel={t('Prepared messages')}
          items={STAGE_TEMPLATES.map((t) => ({
            id: t.id,
            label: t.label,
            description: t.hint,
            onSelect: () => addText(t.prompt),
          }))}
        />
      </div>
      {error && (
        <p className="form-error" role="alert">
          {error}
        </p>
      )}
    </form>
  );
}
