import type { Ticket } from '@emberline/protocol';
import { useState } from 'react';
import { api, errorMessage } from '../../api';
import { t } from '../../i18n';

/** Says that the issue of a task was edited after the import; the person decides which text counts. */
export function IssueChanged({ ticket, onChanged }: { ticket: Ticket; onChanged: (ticket: Ticket) => void }) {
  const [busy, setBusy] = useState<'take' | 'keep'>();
  const [error, setError] = useState<string>();
  if (!ticket.external?.changed || ticket.status === 'done') return null;
  const decide = async (take: boolean) => {
    if (
      take &&
      !window.confirm(
        t(
          'Replace title and description with those of the issue? What you changed in them here is lost, and an agent that is already working does not see the new text.',
        ),
      )
    )
      return;
    setBusy(take ? 'take' : 'keep');
    setError(undefined);
    try {
      onChanged(await api<Ticket>(`/api/tickets/${ticket.id}/issue-text`, 'POST', { take }));
    } catch (e) {
      setError(errorMessage(e));
    }
    setBusy(undefined);
  };
  return (
    <div className="notice-box">
      <p role="status">{t('The issue was edited after this task was made from it.')}</p>
      <div className="card-issue">
        <button type="button" className="btn btn-sm" disabled={!!busy} onClick={() => void decide(true)}>
          {busy === 'take' ? t('Reading…') : t('Take the new text')}
        </button>
        <button
          type="button"
          className="btn btn-sm btn-ghost"
          disabled={!!busy}
          onClick={() => void decide(false)}
        >
          {t('Keep this text')}
        </button>
      </div>
      {error && (
        <p className="form-error" role="alert">
          {error}
        </p>
      )}
    </div>
  );
}
