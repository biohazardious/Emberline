import type { Run, RunDiffSummary, RunMergeCheck, RunTimeline } from '@emberline/protocol';
import { useQuery } from '@tanstack/react-query';
import { Check, X } from 'lucide-react';
import { Link } from 'wouter';
import { api } from '../../api';
import { runsOn } from '../../localModels';
import { runPath } from '../../projectPaths';
import { duration } from '../../runTurns';
import { useNow } from '../../time';
import { personaMeta } from '../PersonaBadge';
import { CHECK_NAMES, CHECK_WORDS } from '../review/CheckSummary';
import './run-facts.css';
import { t } from '../../i18n';

/** The files named here; the Changes view has them all. */
const FILES_SHOWN = 12;

/** Whether a run may be merged, and what its checks said; the Changes view asks the same. */
const mergeCheckQuery = (run: Run) => ({
  queryKey: ['merge-check', run.id, run.stateChangedAt, run.status.reason] as const,
  queryFn: () => api<RunMergeCheck>(`/api/runs/${run.id}/merge-check`),
});

/** How long the agent was at it, its waits for a person left out; 0 while that is not known in full. */
function workedFor(timeline: RunTimeline | undefined, now: number): number {
  if (!timeline || timeline.turnsOmitted > 0) return 0;
  return timeline.turns.reduce(
    (ms, { startedAt, endedAt }) =>
      startedAt ? ms + Math.max(0, (endedAt ? Date.parse(endedAt) : now) - Date.parse(startedAt)) : ms,
    0,
  );
}

/** Beside the conversation: what the run changed, how its checks went and what it ran on. */
export function RunFacts({
  run,
  diff,
  timeline,
}: {
  run: Run;
  diff: RunDiffSummary | undefined;
  timeline: RunTimeline | undefined;
}) {
  const now = useNow(10_000);
  const files = diff?.isGitRepo ? diff.files : [];
  // Checks run once a turn is over; before that there is nothing to ask for.
  const over = run.status.kind === 'ready' || run.status.kind === 'done';
  const check = useQuery({ ...mergeCheckQuery(run), enabled: over && files.length > 0, retry: false });
  const checks = (check.data?.checks ?? []).filter((c) => c.state === 'passed' || c.state === 'failed');
  const worked = workedFor(timeline, now);
  const persona = personaMeta(run.persona);
  return (
    <aside className="run-facts" aria-label={t('Facts about this run')}>
      {files.length > 0 && (
        <section aria-labelledby="run-facts-files">
          <h2 id="run-facts-files">
            {t('Changes')}{' '}
            <span className="muted">
              {files.length === 1 ? t('1 file') : t('{count} files', { count: files.length })}
            </span>
          </h2>
          <ul>
            {files.slice(0, FILES_SHOWN).map((file) => {
              const cut = file.path.lastIndexOf('/') + 1;
              return (
                <li key={file.path}>
                  <Link href={`${runPath(run.id, 'changes')}&file=${encodeURIComponent(file.path)}`}>
                    <span className="run-facts-file">
                      <span>{file.path.slice(cut)}</span>
                      {cut > 0 && <small>{file.path.slice(0, cut - 1)}</small>}
                    </span>
                    <span className="diff-added">+{file.additions}</span>
                    <span className="diff-deleted">−{file.deletions}</span>
                  </Link>
                </li>
              );
            })}
          </ul>
          {files.length > FILES_SHOWN && (
            <Link href={runPath(run.id, 'changes')} className="run-facts-more">
              {t('Show all {count}', { count: files.length })}
            </Link>
          )}
        </section>
      )}
      {checks.length > 0 && (
        <section aria-labelledby="run-facts-checks">
          <h2 id="run-facts-checks">{t('Checks')}</h2>
          <ul>
            {checks.map((c) => {
              const Mark = c.state === 'passed' ? Check : X;
              return (
                <li key={c.id} className="run-facts-check" data-state={c.state}>
                  <Mark className="icon" aria-hidden />
                  <span>{CHECK_NAMES[c.id]}</span>
                  <span className="muted">{CHECK_WORDS[c.state]}</span>
                </li>
              );
            })}
          </ul>
        </section>
      )}
      <section aria-labelledby="run-facts-run">
        <h2 id="run-facts-run">{t('Details')}</h2>
        <dl>
          <dt>{t('Persona')}</dt>
          <dd>
            {persona.label}
            {persona.hint && <span className="muted small run-facts-hint">{persona.hint}</span>}
          </dd>
          <dt>{t('Agent')}</dt>
          <dd>{runsOn(run)}</dd>
          {worked > 0 && (
            <>
              <dt>{t('Worked')}</dt>
              <dd>{duration(worked)}</dd>
            </>
          )}
          {run.branch && (
            <>
              <dt>{t('Branch')}</dt>
              <dd className="mono">{run.branch}</dd>
            </>
          )}
        </dl>
      </section>
    </aside>
  );
}
