import type { Run } from '@emberline/protocol';
import { ChevronLeft, ChevronRight, X } from 'lucide-react';
import { useEffect, useMemo, useRef, useSyncExternalStore } from 'react';
import { Link, useLocation } from 'wouter';
import { t } from '../../i18n';
import { inDialog } from '../../newTask';
import {
  currentQueue,
  onQueue,
  placeInQueue,
  type QueuePlace,
  setQueue,
  waitingPath,
} from '../../waitingQueue';

/** Long enough to see that the answer arrived. */
const ONWARD_MS = 1_200;

/** The place of an open run among those the person goes through; null when they do not. */
export function useQueuePlace(run: Run, runs: readonly Run[] | undefined): QueuePlace | null {
  const queue = useSyncExternalStore(onQueue, currentQueue);
  return useMemo(() => (queue && runs ? placeInQueue(queue, runs, run.id) : null), [queue, runs, run.id]);
}

/** Something half written or half decided is not left behind. */
const stillBusy = (): boolean =>
  inDialog() ||
  [...document.querySelectorAll<HTMLTextAreaElement>('.run-page textarea')].some(
    (field) => !field.closest('.monaco-editor') && field.value.trim() !== '',
  );

/** Over the page of a run: which of the waiting ones it is, and the way to the others. */
export function QueueStrip({ place }: { place: QueuePlace }) {
  const [, navigate] = useLocation();
  const { order, position, total, previous, next, onward } = place;
  // Back leads to Home, not through every run that was looked at.
  const go = (run: Run) => navigate(waitingPath(run), { replace: true });

  useEffect(() => {
    const queue = currentQueue();
    if (queue && queue.order.length !== order.length) setQueue({ ...queue, order });
  }, [order]);

  const answered = position === null;
  // One that did not wait when it was opened was opened to be read.
  const waited = useRef(!answered);
  if (!answered) waited.current = true;
  const target = useRef(onward);
  target.current = onward;
  useEffect(() => {
    if (!answered || !waited.current) return;
    const timer = setInterval(() => {
      if (target.current && !stillBusy()) navigate(waitingPath(target.current), { replace: true });
    }, ONWARD_MS);
    return () => clearInterval(timer);
  }, [answered, navigate]);

  return (
    <nav className="queue-strip" aria-label={t('What waits for you')}>
      <strong className="queue-place" role="status">
        {!answered
          ? t('{position} of {total} waiting for you', { position, total })
          : total === 0
            ? t('Nothing needs you right now.')
            : total === 1
              ? t('One more run waits for you.')
              : t('{count} more runs wait for you.', { count: total })}
      </strong>
      {total === 0 ? (
        <Link href="/" className="btn btn-sm">
          {t('Go to Home')}
        </Link>
      ) : (
        <>
          <button
            type="button"
            className="btn btn-sm queue-previous"
            aria-label={t('Previous one')}
            disabled={!previous}
            onClick={() => previous && go(previous)}
          >
            <ChevronLeft className="icon" aria-hidden />{' '}
            <span className="queue-word">{t('Previous one')}</span>
          </button>
          <button
            type="button"
            className="btn btn-sm"
            aria-label={t('Next one')}
            disabled={answered ? !onward : !next}
            onClick={() => {
              const to = answered ? onward : next;
              if (to) go(to);
            }}
          >
            <span className="queue-word">{t('Next one')}</span> <ChevronRight className="icon" aria-hidden />
          </button>
        </>
      )}
      <button
        type="button"
        className="icon-btn"
        aria-label={t('Stop going through them')}
        onClick={() => setQueue(null)}
      >
        <X className="icon" aria-hidden />
      </button>
    </nav>
  );
}
