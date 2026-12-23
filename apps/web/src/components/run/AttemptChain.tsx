import type { Run } from '@emberline/protocol';
import { Link } from 'wouter';
import { useRuns } from '../../hooks/liveData';
import { runsOn } from '../../localModels';
import { runPath } from '../../projectPaths';
import { StatusLabel } from '../RunStatus';
import { t } from '../../i18n';
import { statusLine } from '../../runStatus';

/** One run as a link: who worked and how it stands. */
export function RunLink({ run }: { run: Run }) {
  return (
    <>
      <Link href={runPath(run.id)}>{runsOn(run)}</Link> <StatusLabel status={run.status} />
    </>
  );
}

/**
 * The runs that came before `run` in its handoff chain, oldest first: the same attempt on other agents.
 * They say why they ended, not "Done": the one that failed at the task is done with it too.
 */
export function AttemptChain({ run }: { run: Run }) {
  const { runs } = useRuns();
  const chain: { id: string; run?: Run }[] = [];
  const seen = new Set([run.id]);
  for (let id = run.predecessorRunId; id && !seen.has(id);) {
    seen.add(id);
    const found = runs?.find((r) => r.id === id);
    chain.unshift({ id, run: found });
    id = found?.predecessorRunId ?? null;
  }
  if (chain.length === 0) return null;
  return (
    <div className="attempt-chain muted">
      <span>{t('Earlier on this attempt')}</span>
      <ol>
        {chain.map(({ id, run: earlier }) => (
          <li key={id}>
            {earlier ? (
              <>
                <Link href={runPath(id)}>{runsOn(earlier)}</Link> {statusLine(earlier.status)}
              </>
            ) : (
              <Link href={runPath(id)}>{id.slice(0, 8)}</Link>
            )}
          </li>
        ))}
      </ol>
    </div>
  );
}
