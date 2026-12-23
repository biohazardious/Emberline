import {
  AWAY_OUTCOMES,
  type Away,
  type AwayRemovedRun,
  type AwayOutcome,
  awayOutcome,
  type AwayState,
  type Run,
} from '@emberline/protocol';
import { useState } from 'react';
import { api, errorMessage } from '../../api';
import { useApi } from '../../hooks/useApi';
import { clockTime } from '../../runStatus';
import { toastError } from '../../toast';
import { t } from '../../i18n';

/** How many runs had this outcome, in words. */
const LABELS: Readonly<Record<AwayOutcome, (n: number) => string>> = {
  merged: (n) => t('{n} merged', { n }),
  failed: (n) => t('{n} failed', { n }),
  needs_you: (n) => (n === 1 ? t('{n} needs you', { n }) : t('{n} need you', { n })),
  ready: (n) => t('{n} ready to review', { n }),
};

/** The last absence and what is left to tell of it; undefined when that is nothing. */
export function useAwayNews(runs: readonly Run[] | undefined) {
  const { data, setData } = useApi<AwayState>('/api/away', false);
  const away = data?.away;
  if (!away) return undefined;
  const news = new Map<string, AwayOutcome>();
  for (const run of runs ?? []) {
    const outcome = awayOutcome(run, away);
    if (outcome) news.set(run.id, outcome);
  }
  // Still listed until its removal arrives here too: counted once, as listed.
  const gone = (data.removed ?? []).filter((run) => !news.has(run.id));
  return news.size + gone.length > 0 ? { away, news, gone, onDismissed: setData } : undefined;
}

/**
 * What merged, failed or came to wait for you since your last visit, in one line. The runs themselves
 * stay in their groups below; one button leaves only these there.
 */
export function AwaySummary({
  away,
  news,
  gone,
  now,
  only,
  onOnly,
  onDismissed,
}: {
  away: Away;
  news: ReadonlyMap<string, AwayOutcome>;
  /** News whose runs were cleaned up since: counted, but not in the list. */
  gone: readonly AwayRemovedRun[];
  now: number;
  /** Whether Home shows only these runs. */
  only: boolean;
  onOnly: (only: boolean) => void;
  onDismissed: (state: AwayState) => void;
}) {
  const [busy, setBusy] = useState(false);
  const outcomes = [...news.values(), ...gone.map((run) => run.outcome)];
  const dismiss = async () => {
    setBusy(true);
    try {
      onDismissed(await api<AwayState>('/api/away/dismiss', 'POST'));
      onOnly(false);
    } catch (e) {
      toastError(errorMessage(e));
      setBusy(false);
    }
  };
  return (
    <section className="home-away" aria-labelledby="home-away">
      <div>
        <h2 id="home-away">{t('While you were away')}</h2>
        <ul>
          {AWAY_OUTCOMES.map((outcome) => {
            const n = outcomes.filter((o) => o === outcome).length;
            return n > 0 && <li key={outcome}>{LABELS[outcome](n)}</li>;
          })}
          {gone.length > 0 && <li className="muted">{t('{n} no longer listed', { n: gone.length })}</li>}
          <li className="muted">{t('Since {time}', { time: clockTime(away.from, now) })}</li>
        </ul>
      </div>
      <div className="actions">
        {(news.size > 0 || only) && (
          <button type="button" className="btn btn-sm" onClick={() => onOnly(!only)}>
            {only ? t('Show all runs') : t('Show these')}
          </button>
        )}
        <button type="button" className="btn btn-sm btn-ghost" disabled={busy} onClick={() => void dismiss()}>
          {t('Got it')}
        </button>
      </div>
    </section>
  );
}
