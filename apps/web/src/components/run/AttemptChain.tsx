import type { Run } from '@emberline/protocol';
import { Link } from 'wouter';
import { formatAgentDisplayName } from '../../agentLabel';
import { useRuns } from '../../hooks/liveData';
import { runPath } from '../../projectPaths';
import { StatusLabel } from '../RunStatus';

/** One run as a link: who worked and how it stands. */
export function RunLink({ run }: { run: Run }) {
  return (
    <>
      <Link href={runPath(run.id)}>
        {formatAgentDisplayName(run.agent)}
        {run.model && run.model !== 'auto' ? `, ${run.model}` : ''}
      </Link>{' '}
      <StatusLabel status={run.status} />
    </>
  );
}

/** The runs that came before `run` in its handoff chain, oldest first: the same attempt on other agents. */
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
      <span>Earlier on this attempt</span>
      <ol>
        {chain.map(({ id, run: earlier }) => (
          <li key={id}>
            {earlier ? <RunLink run={earlier} /> : <Link href={runPath(id)}>{id.slice(0, 8)}</Link>}
          </li>
        ))}
      </ol>
    </div>
  );
}
