import {
  type Run,
  type TwoAgentsComparison,
  type TwoAgentsResult,
  withoutProjectSummary,
} from '@emberline/protocol';
import { useQueryClient } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { Link, useLocation } from 'wouter';
import { api, errorMessage } from '../../api';
import { formatAgentDisplayName } from '../../agentLabel';
import { liveKeys } from '../../hooks/liveData';
import { useApi } from '../../hooks/useApi';
import { t } from '../../i18n';
import { runsOn } from '../../localModels';
import { runPath, taskPath } from '../../projectPaths';
import { statusLine } from '../../runStatus';
import { useNow } from '../../time';
import { StatusMark, markOf } from '../RunStatus';
import { Disclosure } from '../ui/Disclosure';
import './two-results.css';

/** The task's two agents while no result is kept; empty for any other task. */
export const contendersOf = (runs: readonly Run[] | undefined, ticketId: string | null): Run[] =>
  (runs ?? []).filter((r) => ticketId !== null && r.ticketId === ticketId && r.contender && !r.handedOffTo);

const works = (run: Run) => run.state !== 'done' && run.state !== 'failed';

function Changes({ changes }: Pick<TwoAgentsResult, 'changes'>) {
  if (!changes) return null;
  if (changes.files === 0) return <span>{t('No changes')}</span>;
  return (
    <span>
      {changes.files === 1 ? t('1 file') : t('{n} files', { n: changes.files })}{' '}
      <span className="diff-added">+{changes.additions}</span>{' '}
      <span className="diff-deleted">−{changes.deletions}</span>
    </span>
  );
}

/** Two agents on one task: both results side by side, and the choice between them. */
export function TwoResults({
  ticketId,
  runs,
  current,
}: {
  ticketId: string;
  /** The two runs, as the page has them. */
  runs: Run[];
  /** The run whose page this is on. */
  current?: string;
}) {
  const client = useQueryClient();
  const [, navigate] = useLocation();
  const now = useNow(10_000);
  const { data, refresh } = useApi<TwoAgentsComparison>(`/api/tickets/${ticketId}/two-agents`, 10_000);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  // The runs are the live list; what each changed and said is read beside it.
  const details = new Map(data?.results.map((r) => [r.run.id, r]));
  const listed = runs.length > 0 ? runs : (data?.results ?? []).map((r) => r.run);
  const results = [...listed]
    .sort((x, y) => (x.contender ?? '').localeCompare(y.contender ?? ''))
    .map((run) => ({
      run,
      changes: details.get(run.id)?.changes ?? null,
      summary: details.get(run.id)?.summary ?? null,
      blockers: details.get(run.id)?.blockers ?? [],
      branch: details.get(run.id)?.branch ?? null,
    }));
  const branched = results.some((r) => r.branch);
  const version = results.map(({ run }) => `${run.id}:${run.stateChangedAt}`).join();
  useEffect(() => void refresh(), [version, refresh]);
  if (results.length === 0) return null;
  const sameAgent = results.every((r) => r.run.agent === results[0]!.run.agent);
  const name = (run: Run) =>
    branched
      ? run.contender === 'b'
        ? t('Branch')
        : t('Original')
      : sameAgent
        ? runsOn(run)
        : formatAgentDisplayName(run.agent);

  const keep = async (run: Run | null) => {
    const other = results.find((r) => r.run.id !== run?.id)?.run;
    const question = !run
      ? t(
          'Keep neither result? Both are removed for good, with their branches, and the task goes back to the Backlog.',
        )
      : works(run)
        ? t(
            'Keep {kept}? It goes on with the task. The work of {other} is removed for good, with its branch.',
            {
              kept: name(run),
              other: other ? name(other) : '',
            },
          )
        : t('Keep the result of {kept}? The work of {other} is removed for good, with its branch.', {
            kept: name(run),
            other: other ? name(other) : '',
          });
    if (!confirm(question)) return;
    setBusy(true);
    setError(undefined);
    try {
      await api(`/api/tickets/${ticketId}/two-agents/keep`, 'POST', { runId: run?.id ?? null });
      // From the page of a result that is gone, on to what there is now.
      if (current && run?.id !== current)
        navigate(run ? runPath(run.id) : taskPath(results[0]!.run.projectId, ticketId));
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
      await Promise.all([refresh(), client.invalidateQueries({ queryKey: liveKeys.runs })]);
    }
  };

  const open = results.some((r) => works(r.run));
  return (
    <section className="two-results" aria-label={t('Two agents on this task')}>
      <p className="two-results-head">
        {branched
          ? t('Two ways from the same point. Compare them and keep one.')
          : open
            ? t('Two agents work on this task. You can compare them once both are finished.')
            : t('Compare the two results and keep one. Only that one can be merged.')}
      </p>
      <ul>
        {results.map(({ run, changes, summary, blockers, branch }) => (
          <li key={run.id} aria-current={run.id === current ? 'true' : undefined}>
            <StatusMark kind={markOf(run.status)} />
            <div className="two-results-main">
              <strong>{name(run)}</strong>
              {branch?.prompt && <p className="two-results-way">{withoutProjectSummary(branch.prompt)}</p>}
              <p className="muted small">
                <span>{statusLine(run.status, now)}</span>
                <Changes changes={changes} />
              </p>
            </div>
            <div className="two-results-actions">
              {run.id === current ? (
                <span className="muted small">{t('Shown here')}</span>
              ) : (
                <Link
                  href={runPath(run.id, works(run) ? 'activity' : 'changes')}
                  className="btn btn-sm btn-ghost"
                >
                  {t('Open')}
                </Link>
              )}
              <button
                type="button"
                className={`btn btn-sm${open ? '' : ' btn-primary'}`}
                disabled={busy}
                aria-label={t('Keep {agent}', { agent: name(run) })}
                onClick={() => void keep(run)}
              >
                {t('Keep this one')}
              </button>
            </div>
            {(summary || blockers.length > 0) && (
              <div className="two-results-said">
                <Disclosure label={t('Its own summary')}>
                  {summary && <p>{summary}</p>}
                  {blockers.length > 0 && (
                    <p>{t('Blocked by: {blockers}', { blockers: blockers.join('; ') })}</p>
                  )}
                </Disclosure>
              </div>
            )}
          </li>
        ))}
      </ul>
      <button type="button" className="btn btn-sm btn-ghost" disabled={busy} onClick={() => void keep(null)}>
        {t('Keep neither')}
      </button>
      {error && (
        <p className="form-error" role="alert">
          {error}
        </p>
      )}
    </section>
  );
}
