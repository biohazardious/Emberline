import type { Run } from '@emberline/protocol';
import { useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { api, errorMessage } from '../../api';
import { liveKeys } from '../../hooks/liveData';
import { clockTime } from '../../runStatus';
import { useNow } from '../../time';
import { t } from '../../i18n';

const MINUTE = 60_000;

/** Nine in the morning, on this device's clock. */
function tomorrow(now: number): number {
  const at = new Date(now);
  at.setDate(at.getDate() + 1);
  return at.setHours(9, 0, 0, 0);
}

/** Lets a question rest and brings it back at a chosen time; until then it can still be answered. */
export function RemindLater({ run }: { run: Run }) {
  const client = useQueryClient();
  const now = useNow(30_000);
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const rests = run.status.reason === 'reminder';

  const send = async (at: number | null) => {
    setBusy(true);
    setError(undefined);
    try {
      const url = `/api/runs/${run.id}/reminder`;
      await (at === null ? api(url, 'DELETE') : api(url, 'PUT', { at: new Date(at).toISOString() }));
      await client.invalidateQueries({ queryKey: liveKeys.runs });
      setOpen(false);
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };
  const choice = (label: string, at: () => number) => (
    <button type="button" className="btn btn-sm" disabled={busy} onClick={() => void send(at())}>
      {label}
    </button>
  );

  return (
    <div className="ask-later">
      {rests && !open && run.status.until && (
        <span className="muted">
          {t('You will be reminded at {clockTime}.', { clockTime: clockTime(run.status.until, now) })}
        </span>
      )}
      {open ? (
        <div className="ask-row" role="group" aria-label={t('Remind me')}>
          {choice(t('In 15 minutes'), () => Date.now() + 15 * MINUTE)}
          {choice(t('In an hour'), () => Date.now() + 60 * MINUTE)}
          {choice(t('Tomorrow at 9:00'), () => tomorrow(Date.now()))}
          <button type="button" className="btn btn-sm btn-ghost" onClick={() => setOpen(false)}>
            {t('Cancel')}
          </button>
        </div>
      ) : (
        <>
          <button
            type="button"
            className="btn btn-sm btn-ghost"
            disabled={busy}
            onClick={() => setOpen(true)}
          >
            {rests ? t('Change the time') : t('Remind me later')}
          </button>
          {rests && (
            <button
              type="button"
              className="btn btn-sm btn-ghost"
              disabled={busy}
              onClick={() => void send(null)}
            >
              {t('Do not wait')}
            </button>
          )}
        </>
      )}
      {error && (
        <p className="form-error" role="alert">
          {error}
        </p>
      )}
    </div>
  );
}
