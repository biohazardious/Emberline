import type { NextMessage, Run } from '@emberline/protocol';
import { useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';
import { api, errorMessage } from '../../api';
import { liveKeys } from '../../hooks/liveData';
import { t, tServer } from '../../i18n';

/** What was written for the agent's next turn: it can be changed or taken back until the agent gets it. */
export function NextMessageCard({
  run,
  message,
  prepared,
}: {
  run: Run;
  message: NextMessage;
  /** Added to the message by a button elsewhere; only while there is no box to write in. */
  prepared?: { text: string };
}) {
  const client = useQueryClient();
  const [draft, setDraft] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const boxRef = useRef<HTMLTextAreaElement>(null);
  const editing = draft !== null;
  const url = `/api/runs/${run.id}/next-message`;
  // An agent that works through one prompt and exits cannot be reached before it has finished.
  const canSend = !run.cancelled && !(run.oneShot && run.status.kind === 'working');

  useEffect(() => {
    if (editing) boxRef.current?.focus();
  }, [editing]);

  const added = useRef(prepared);
  useEffect(() => {
    if (!prepared || added.current === prepared) return;
    added.current = prepared;
    setDraft((before) => `${(before ?? message.text).trimEnd()}\n\n${prepared.text}`);
  }, [prepared, message.text]);

  const act = async (request: () => Promise<unknown>) => {
    setBusy(true);
    setError(undefined);
    try {
      await request();
      setDraft(null);
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
      void client.invalidateQueries({ queryKey: liveKeys.runs });
    }
  };
  const save = () => {
    const text = draft?.trim();
    if (text && !busy) void act(() => api(url, 'PUT', { text, replaces: message.id }));
  };

  return (
    <section className="next-message" aria-label={t('Next message')}>
      <p className="next-message-head">
        <strong>{t('Next message')}</strong>
        <span className="muted">
          {message.error && message.handedOverAfter !== undefined
            ? t('Maybe sent')
            : message.error || run.cancelled
              ? t('Not sent')
              : t('The agent gets it when it has finished this turn')}
        </span>
      </p>
      {editing ? (
        <textarea
          ref={boxRef}
          className="input"
          rows={2}
          maxLength={20_000}
          aria-label={t('Next message')}
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
              e.preventDefault();
              save();
            }
          }}
        />
      ) : (
        <p className="next-message-text">{message.text}</p>
      )}
      {(error || message.error) && (
        <p className="form-error" role="alert">
          {error ?? tServer(message.error!)}
        </p>
      )}
      <div className="ask-row">
        {editing ? (
          <>
            <button type="button" className="btn btn-sm" disabled={busy || !draft.trim()} onClick={save}>
              {t('Save')}
            </button>
            <button type="button" className="btn btn-sm" disabled={busy} onClick={() => setDraft(null)}>
              {t('Cancel')}
            </button>
          </>
        ) : (
          <>
            {canSend && (
              <button
                type="button"
                className="btn btn-sm"
                disabled={busy}
                onClick={() => void act(() => api(`${url}/send`, 'POST', { id: message.id }))}
              >
                {t('Send now')}
              </button>
            )}
            {!run.cancelled && (
              <button
                type="button"
                className="btn btn-sm"
                disabled={busy}
                onClick={() => setDraft(message.text)}
              >
                {t('Edit')}
              </button>
            )}
            <button
              type="button"
              className="btn btn-sm"
              disabled={busy}
              onClick={() => void act(() => api(`${url}?id=${encodeURIComponent(message.id)}`, 'DELETE'))}
            >
              {t('Remove')}
            </button>
          </>
        )}
      </div>
    </section>
  );
}
