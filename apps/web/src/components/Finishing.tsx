import type { SchedulerState } from '@emberline/protocol';
import { useState } from 'react';
import { api, errorMessage } from '../api';
import { useScheduler } from '../hooks/liveData';
import { t } from '../i18n';
import { toastError } from '../toast';

export function useFinishing() {
  const { scheduler, setScheduler } = useScheduler();
  const [busy, setBusy] = useState(false);
  const set = async (finishing: boolean) => {
    setBusy(true);
    try {
      setScheduler(await api<SchedulerState>('/api/scheduler', 'PATCH', { finishing }));
    } catch (e) {
      toastError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };
  return { scheduler, busy, set };
}

/** Lets the agents finish what they do and starts nothing new, for an update or a restart of the server. */
export function FinishButton() {
  const { scheduler, busy, set } = useFinishing();
  if (!scheduler || scheduler.finishing) return null;
  return (
    <button
      type="button"
      className="btn btn-sm"
      disabled={busy}
      title={t(
        'The agents finish what they do and nothing new starts. You get a notification when the last one is done.',
      )}
      onClick={() => void set(true)}
    >
      {t('Finish this, then stop')}
    </button>
  );
}

const workingText = (working: number): string =>
  working === 1
    ? t('Nothing new starts. One task still runs, and you get a notification when it is done.')
    : t('Nothing new starts. {working} tasks still run, and you get a notification when they are done.', {
        working,
      });

const askingText = (asking: number): string =>
  asking === 1
    ? t('One agent waits for your answer; a restart ends its session.')
    : t('{asking} agents wait for your answer; a restart ends their sessions.', { asking });

/** On every page while nothing new starts, so that nobody forgets it. */
export function FinishingBanner({ finishing }: { finishing: NonNullable<SchedulerState['finishing']> }) {
  const { busy, set } = useFinishing();
  const { working, asking } = finishing;
  return (
    <div className="banner banner-info" role="status">
      <span>
        {working > 0
          ? workingText(working)
          : t(
              'Nothing runs and nothing new starts. You can update or restart the server now; after that, tasks start again by themselves.',
            )}{' '}
        {asking > 0 && askingText(asking)}
      </span>
      <button type="button" className="btn btn-sm" disabled={busy} onClick={() => void set(false)}>
        {t('Start tasks again')}
      </button>
    </div>
  );
}
