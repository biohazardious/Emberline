import {
  isLocalModel,
  type Run,
  type RunDetail,
  type RunTimeline,
  type TimelineTurn,
} from '@emberline/protocol';
import { type UseQueryResult, useQuery } from '@tanstack/react-query';
import { useLayoutEffect, useRef, useState } from 'react';
import { Link } from 'wouter';
import { formatAgentDisplayName } from '../../agentLabel';
import { api } from '../../api';
import { localUsage, switchedFrom } from '../../localModels';
import { runPath } from '../../projectPaths';
import { unreadableText } from '../../runTurns';
import { useNow } from '../../time';
import { ViewErrorBanner, ViewLoadingState } from '../ErrorBoundary';
import { LastScreen } from '../RunOutcome';
import { Disclosure } from '../ui/Disclosure';
import { AttemptChain } from './AttemptChain';
import { BranchDialog } from './BranchDialog';
import { RunEventTimeline } from './RunEventTimeline';
import { RunFiles } from './RunFiles';
import { TurnCard } from './TurnCard';
import { t, tx } from '../../i18n';

/** How often Activity reads on while the agent works. */
const LIVE_MS = 2_500;
/** Closer to the end than this counts as reading along. */
const NEAR_END_PX = 80;

export function useRunTimeline(run: Run | undefined): UseQueryResult<RunTimeline> {
  const working = run?.status.kind === 'working';
  return useQuery({
    // A new state is a new look: what the agent said last is there at once.
    queryKey: ['run-timeline', run?.id, run?.stateChangedAt],
    queryFn: () => api<RunTimeline>(`/api/runs/${run!.id}/timeline`),
    enabled: run !== undefined,
    placeholderData: (before, query) => (query?.queryKey[1] === run?.id ? before : undefined),
    refetchInterval: working ? LIVE_MS : false,
  });
}

/** Says that the agent's log could not be read, wherever the run is open. */
export function LogNotice({ run, timeline }: { run: Run; timeline: RunTimeline | undefined }) {
  if (!timeline?.logUnreadable) return null;
  return (
    <p className="run-notice" role="status">
      {unreadableText(formatAgentDisplayName(run.agent), timeline.logUnreadable, Boolean(run.terminalId))}
    </p>
  );
}

/** The run as a conversation: each message, what the agent did, and what it answered. */
export function RunActivity({ run, timeline }: { run: Run; timeline: UseQueryResult<RunTimeline> }) {
  const now = useNow(1_000);
  const scroller = useRef<HTMLDivElement>(null);
  const following = useRef(true);
  const [branching, setBranching] = useState<TimelineTurn>();
  const { data } = timeline;
  const working = run.status.kind === 'working';
  const switched = switchedFrom(run);

  // Reading along: new steps push the end down only while the reader is at the end.
  useLayoutEffect(() => {
    const el = scroller.current;
    if (el && following.current) el.scrollTop = el.scrollHeight;
  }, [data]);

  // A pause at the token limit closes the session too.
  const closed = !run.terminalId && (Boolean(run.endedAt) || run.status.reason === 'token_limit');
  const detail = useQuery({
    queryKey: ['run-last-screen', run.id, run.stateChangedAt],
    queryFn: () => api<RunDetail>(`/api/runs/${run.id}`),
    enabled: closed || isLocalModel(run.model),
  });
  // A live update brings the run without its token counts; the run by itself always has them.
  const usage = localUsage({ model: run.model, telemetry: detail.data?.telemetry ?? run.telemetry });

  return (
    <div
      ref={scroller}
      className="run-activity"
      role="region"
      aria-label={t('Activity')}
      tabIndex={0}
      onScroll={(e) => {
        const el = e.currentTarget;
        following.current = el.scrollHeight - el.scrollTop - el.clientHeight < NEAR_END_PX;
      }}
    >
      <div className="run-turns">
        {timeline.error && !data && (
          <ViewErrorBanner
            compact
            label={t('Could not load the activity')}
            error={timeline.error}
            onRetry={async () => void (await timeline.refetch())}
          />
        )}
        <AttemptChain run={run} />
        {switched && <p className="muted">{switched}</p>}
        {timeline.isPending && <ViewLoadingState label={t('Loading the activity…')} />}
        {data && (
          <>
            {data.turnsOmitted > 0 && (
              <p className="muted">
                {t('{turnsOmitted} earlier messages are not shown.', { turnsOmitted: data.turnsOmitted })}
                {run.terminalId && (
                  <>
                    {' '}
                    {tx('<link>Open the terminal</link> for all of it.', {
                      link: <Link href={runPath(run.id, 'terminal')} />,
                    })}
                  </>
                )}
              </p>
            )}
            {data.turns.map((turn, i) => (
              <TurnCard
                key={turn.id}
                runId={run.id}
                turn={turn}
                active={working && i === data.turns.length - 1 && !turn.endedAt}
                now={now}
                {...(turn.point !== null ? { onBranch: () => setBranching(turn) } : {})}
              />
            ))}
            {branching && (
              <BranchDialog
                run={run}
                turn={branching}
                kind={data.branch}
                onClose={() => setBranching(undefined)}
              />
            )}
            {data.turns.length === 0 && (
              <p className="muted">
                {run.status.reason === 'first_message'
                  ? t('The agent waits for your first message.')
                  : run.endedAt
                    ? t('The agent did nothing in this run.')
                    : t('Nothing yet.')}
              </p>
            )}
          </>
        )}
        {usage && <p className="muted">{usage}</p>}
        <RunFiles runId={run.id} refreshKey={run.stateChangedAt} />
        {closed && detail.data?.lastScreen && <LastScreen text={detail.data.lastScreen} />}
        {!timeline.isPending && (
          <Disclosure label={t('Event log')}>
            <RunEventTimeline run={run} />
          </Disclosure>
        )}
      </div>
    </div>
  );
}
