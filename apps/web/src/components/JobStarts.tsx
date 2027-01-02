import type { ScheduledJob, ScheduledJobStart } from '@emberline/protocol';
import { Link } from 'wouter';
import { errorMessage } from '../api';
import { useApi } from '../hooks/useApi';
import { t, tServer } from '../i18n';
import { runPath } from '../projectPaths';
import { clockTime, statusName } from '../runStatus';
import { markOf, StatusMark } from './RunStatus';
import { Disclosure } from './ui/Disclosure';
import './JobStarts.css';

function what({ outcome, reason, run }: ScheduledJobStart): string {
  if (outcome === 'skipped') return t('Skipped: the run before it was still going');
  if (outcome === 'failed') return t('Could not start: {reason}', { reason: tServer(reason ?? '') });
  return run ? statusName(run.status) : t('Started; its run has been cleaned up since');
}

function Starts({ jobId }: { jobId: string }) {
  const starts = useApi<ScheduledJobStart[]>(`/api/cron/${jobId}/starts`, 30_000);
  if (!starts.data)
    return starts.error ? (
      <p className="form-error" role="alert">
        {errorMessage(starts.error)}
      </p>
    ) : (
      <p className="muted small">{t('Loading…')}</p>
    );
  if (starts.data.length === 0) return <p className="muted small">{t('It has not run yet.')}</p>;
  return (
    <ul className="job-starts">
      {starts.data.map((start) => (
        <li key={start.id}>
          <StatusMark
            kind={start.run ? markOf(start.run.status) : start.outcome === 'failed' ? 'needs_you' : 'ended'}
          />
          <time dateTime={start.at}>{clockTime(start.at)}</time>
          {start.run ? (
            <Link href={runPath(start.run.id)}>{what(start)}</Link>
          ) : (
            <span className="muted">{what(start)}</span>
          )}
        </li>
      ))}
    </ul>
  );
}

/** How the last starts of a schedule went. They are read once somebody opens them. */
export function JobStarts({ job }: { job: Pick<ScheduledJob, 'id'> }) {
  return (
    <Disclosure className="job-starts-box" label={t('Last runs')}>
      <Starts jobId={job.id} />
    </Disclosure>
  );
}
