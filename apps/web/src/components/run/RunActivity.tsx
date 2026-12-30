import {
  isLocalModel,
  type KnownTimeline,
  type Run,
  type RunDetail,
  type RunTimeline,
  type RunTimelineUpdate,
  type TimelineTurn,
  withUpdate,
} from '@emberline/protocol';
import { type UseQueryResult, useQuery } from '@tanstack/react-query';
import { TriangleAlert } from 'lucide-react';
import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'wouter';
import { formatAgentDisplayName } from '../../agentLabel';
import { api } from '../../api';
import { localUsage, switchedFrom } from '../../localModels';
import { runPath } from '../../projectPaths';
import { failedSteps, unreadableText } from '../../runTurns';
import { useNow } from '../../time';
import { ViewErrorBanner, ViewLoadingState } from '../ErrorBoundary';
import { LastScreen } from '../RunOutcome';
import { Disclosure } from '../ui/Disclosure';
import { AttemptChain } from './AttemptChain';
import { BranchDialog } from './BranchDialog';
import { RunEventTimeline } from './RunEventTimeline';
import { RunFiles } from './RunFiles';
import { FailedSteps, TurnCard } from './TurnCard';
import { t, tx } from '../../i18n';

/** How often Activity reads on while the agent works. */
const LIVE_MS = 2_500;
/** Closer to the end than this counts as reading along. */
const NEAR_END_PX = 80;

export function useRunTimeline(run: Run | undefined): UseQueryResult<RunTimeline> {
  const working = run?.status.kind === 'working';
  // While the agent works, only what is new comes from the server.
  const known = useRef<{ run: string; is: KnownTimeline }>(undefined);
  return useQuery({
    // A new state is a new look: what the agent said last is there at once.
    queryKey: ['run-timeline', run?.id, run?.stateChangedAt],
    queryFn: async () => {
      const { id } = run!;
      const before = known.current?.run === id ? known.current.is : undefined;
      const update = await api<RunTimelineUpdate>(
        `/api/runs/${id}/timeline?have=${encodeURIComponent(before?.version ?? '')}`,
      );
      const is = withUpdate(before, update);
      known.current = { run: id, is };
      return is.timeline;
    },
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
  const failed = useMemo(() => failedSteps(data?.turns ?? []), [data]);
  const [failedOnly, setFailedOnly] = useState(false);
  const [exactUsage, setExactUsage] = useState(false);
  // A step that ran again and is gone from the log takes the short list with it.
  const onlyFailed = failedOnly && failed.length > 0;
  const failures = failed.reduce((n, { steps }) => n + steps.length, 0);
  const working = run.status.kind === 'working';
  const switched = switchedFrom(run);

  // Reading along: new steps push the end down only while the reader is at the end.
  useLayoutEffect(() => {
    const el = scroller.current;
    if (el && following.current && !onlyFailed) el.scrollTop = el.scrollHeight;
  }, [data, onlyFailed]);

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
    <>
      {failures > 0 && (
        <button
          type="button"
          className="btn btn-sm run-failed-only"
          onClick={() => {
            // The short list is read from its top; the whole opens at its end, as always.
            following.current = true;
            if (scroller.current) scroller.current.scrollTop = 0;
            setFailedOnly(!onlyFailed);
          }}
        >
          <TriangleAlert className="icon" aria-hidden />
          {onlyFailed
            ? t('Show everything')
            : failures === 1
              ? t('Show the failed step')
              : t('Show the {count} failed steps', { count: failures })}
        </button>
      )}
      <div
        ref={scroller}
        className="run-activity"
        role="region"
        aria-label={t('Activity')}
        tabIndex={0}
        onScroll={(e) => {
          const el = e.currentTarget;
          if (!onlyFailed) following.current = el.scrollHeight - el.scrollTop - el.clientHeight < NEAR_END_PX;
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
              {onlyFailed && <FailedSteps failed={failed} />}
              {(onlyFailed ? [] : data.turns).map((turn, i) => (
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
          {usage && (
            <button
              type="button"
              className="run-usage muted"
              title={usage.exact}
              onClick={() => setExactUsage(!exactUsage)}
            >
              {exactUsage ? usage.exact : usage.short}
            </button>
          )}
          <RunFiles runId={run.id} refreshKey={run.stateChangedAt} />
          {closed && detail.data?.lastScreen && <LastScreen text={detail.data.lastScreen} />}
          {!timeline.isPending && (
            <Disclosure label={t('Event log')}>
              <RunEventTimeline run={run} />
            </Disclosure>
          )}
        </div>
      </div>
    </>
  );
}
