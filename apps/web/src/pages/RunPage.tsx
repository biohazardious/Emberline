import type { Run, RunDetail } from '@emberline/protocol';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Globe, Square } from 'lucide-react';
import { lazy, Suspense, useEffect, useRef, useState } from 'react';
import { Link, useLocation } from 'wouter';
import { formatAgentDisplayName } from '../agentLabel';
import { api, ApiRequestError, errorMessage } from '../api';
import { inboxHeading } from '../attention';
import { ErrorBoundary, ViewErrorBanner, ViewLoadingState } from '../components/ErrorBoundary';
import { LogNotice, RunActivity, useRunTimeline } from '../components/run/RunActivity';
import { branchDiffQuery } from '../components/run/RunChanges';
import { RunDock } from '../components/run/RunDock';
import { useRunMerge } from '../components/run/useRunMerge';
import { useRunCleanup } from '../components/run/useRunCleanup';
import { StatusLabel, StatusMark } from '../components/RunStatus';
import { MoreMenu, type MoreMenuItem } from '../components/ui/MoreMenu';
import { PageFrame } from '../components/ui/PageFrame';
import { HANDOFF_STATES } from '../handoffCandidates';
import { askLabel } from '../homeGroups';
import { clearPresenceRun, setPresenceRun } from '../hooks/eventHub';
import { liveKeys, useProjectTicket, useRuns } from '../hooks/liveData';
import { useQueryParam } from '../hooks/navigation';
import { projectPath, RUN_VIEWS, runPath, type RunView, taskPath } from '../projectPaths';
import { statusLine } from '../runStatus';
import { useNow } from '../time';
import '../components/run/run-page.css';

const TerminalView = lazy(() =>
  import('../components/TerminalView').then((m) => ({ default: m.TerminalView })),
);
const RunChanges = lazy(() =>
  import('../components/run/RunChanges').then((m) => ({ default: m.RunChanges })),
);

const VIEW_LABELS: Record<RunView, string> = {
  activity: 'Activity',
  changes: 'Changes',
  terminal: 'Terminal',
};

/** A run's one page: what it said and did, what it changed, and its terminal. */
export function RunPage({
  id,
  projectName,
}: {
  id: string;
  projectName: (projectId: string) => string | undefined;
}) {
  const { runs, error, refresh } = useRuns();
  const listed = runs?.find((r) => r.id === id);
  // One that has only just started is not in the list yet.
  const single = useQuery({
    queryKey: ['run', id],
    queryFn: () => api<RunDetail>(`/api/runs/${id}`),
    enabled: runs !== undefined && !listed,
    retry: false,
  });
  const run = listed ?? single.data;
  if (run) return <RunView key={run.id} run={run} projectName={projectName(run.projectId)} />;
  if (error !== undefined && !runs)
    return <ViewErrorBanner label="Could not load the run" error={error} onRetry={refresh} />;
  if (!runs || single.isPending) return <ViewLoadingState label="Loading the run…" />;
  return (
    <div className="empty">
      <p>
        {single.error instanceof ApiRequestError && single.error.status !== 404
          ? errorMessage(single.error)
          : 'This run does not exist any more.'}
      </p>
      <Link href="/">Go to Home</Link>
    </div>
  );
}

function RunView({ run, projectName }: { run: Run; projectName: string | undefined }) {
  const client = useQueryClient();
  const [, navigate] = useLocation();
  const now = useNow(10_000);
  const [viewParam] = useQueryParam('view');
  const ticket = useProjectTicket(run);
  const { runs } = useRuns();
  // A task's message goes to its newest run.
  const onTask =
    ticket !== undefined &&
    !runs?.some((r) => r.ticketId === ticket.id && Date.parse(r.createdAt) > Date.parse(run.createdAt));
  const timeline = useRunTimeline(run);
  const cleanup = useRunCleanup(run, () => navigate('/'));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const [handoff, setHandoff] = useState(false);
  const [prepared, setPrepared] = useState<{ text: string }>();
  const merge = useRunMerge(run, (text) => {
    setPrepared({ text });
    navigate(runPath(run.id, 'activity'));
  });
  const pinRef = useRef<HTMLDivElement>(null);

  // Where the agent's log can't be read, the terminal is what shows the most.
  const fallback: RunView = timeline.data?.logUnreadable && run.terminalId ? 'terminal' : 'activity';
  const view = RUN_VIEWS.find((v) => v === viewParam) ?? fallback;

  useEffect(() => {
    setPresenceRun(run.id, 'run');
    return () => clearPresenceRun(run.id, 'run');
  }, [run.id]);
  useEffect(() => setHandoff(false), [run.state]);

  const diff = useQuery({ ...branchDiffQuery(run.id), enabled: Boolean(run.worktreePath), retry: false });
  const refetchDiff = diff.refetch;
  const seenState = useRef(run.stateChangedAt);
  useEffect(() => {
    if (seenState.current === run.stateChangedAt) return;
    seenState.current = run.stateChangedAt;
    if (run.worktreePath) void refetchDiff();
  }, [run.stateChangedAt, run.worktreePath, refetchDiff]);
  const changed = diff.data?.files.length ?? 0;

  const stop = async () => {
    setBusy(true);
    setError(undefined);
    try {
      await api(`/api/runs/${run.id}/stop`, 'POST', {});
      await client.invalidateQueries({ queryKey: liveKeys.runs });
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  const focusPin = () => {
    if (view === 'changes') navigate(runPath(run.id, 'activity'));
    // After the dock is there again.
    setTimeout(() => {
      const pin = pinRef.current;
      const first = pin?.querySelector<HTMLElement>('button:not(:disabled), textarea, a[href]');
      (first ?? pin)?.focus();
      pin?.scrollIntoView({ block: 'nearest' });
    });
  };

  const { kind } = run.status;
  // A turn that finished has nothing to stop; its session may still be up for a follow-up.
  const stoppable = !run.endedAt && kind !== 'ready' && kind !== 'done';
  const more: MoreMenuItem[] = [
    ...(kind === 'ready' && changed > 0
      ? [
          {
            id: 'dismiss',
            label: 'Close without merging',
            disabled: merge.busy,
            onSelect: () => void merge.discard(),
          },
        ]
      : []),
    ...(HANDOFF_STATES.has(run.state) && !run.handedOffTo && !run.cancelled && kind !== 'waiting'
      ? [{ id: 'handoff', label: 'Hand off to another agent', onSelect: () => setHandoff(true) }]
      : []),
    ...(ticket
      ? [
          {
            id: 'task',
            label: `Edit task ${ticket.key}`,
            onSelect: () => navigate(taskPath(run.projectId, ticket.id)),
          },
        ]
      : []),
    {
      id: 'browser',
      label: 'Open browser',
      icon: <Globe className="icon" aria-hidden />,
      onSelect: () => navigate(projectPath(run.projectId, 'code', { view: 'browser' })),
    },
    ...(stoppable
      ? [
          {
            id: 'stop',
            label: run.state === 'queued' ? 'Cancel run' : 'Stop run',
            icon: <Square className="icon" aria-hidden />,
            danger: true,
            disabled: busy,
            onSelect: () => void stop(),
          },
        ]
      : []),
    ...cleanup.items,
  ];

  const primary =
    kind === 'needs_you' ? (
      <button type="button" className="btn btn-sm btn-primary" onClick={focusPin}>
        {askLabel(run)}
      </button>
    ) : kind !== 'ready' ? null : changed > 0 ? (
      view === 'changes' ? (
        <button
          type="button"
          className="btn btn-sm btn-primary"
          disabled={merge.busy}
          onClick={() => void merge.merge()}
        >
          {merge.busy ? 'Merging…' : 'Merge'}
        </button>
      ) : (
        <Link href={runPath(run.id, 'changes')} className="btn btn-sm btn-primary">
          Review
        </Link>
      )
    ) : (
      !diff.isLoading && (
        <button
          type="button"
          className="btn btn-sm btn-primary"
          disabled={merge.busy}
          onClick={() => void merge.discard()}
        >
          Mark done
        </button>
      )
    );

  const { title } = inboxHeading(run, new Map(ticket ? [[ticket.id, ticket]] : []));
  return (
    <div className="run-page" data-view={view}>
      <PageFrame
        title={title}
        context={
          <span className="run-meta">
            {run.status.reason === 'running' ? (
              <StatusMark kind="working" />
            ) : (
              <StatusLabel status={run.status} />
            )}
            <span>{statusLine(run.status, now)}</span>
            <span>
              {formatAgentDisplayName(run.agent)}
              {run.model && run.model !== 'auto' ? `, ${run.model}` : ''}
            </span>
            {ticket && <Link href={taskPath(run.projectId, ticket.id)}>{ticket.key}</Link>}
            {projectName && <Link href={projectPath(run.projectId)}>{projectName}</Link>}
          </span>
        }
        actions={
          <>
            {primary}
            <MoreMenu items={more} ariaLabel="More actions for this run" />
          </>
        }
        views={RUN_VIEWS.map((v) => ({
          id: v,
          label: v === 'changes' && changed > 0 ? `Changes (${changed})` : VIEW_LABELS[v],
          href: runPath(run.id, v),
        }))}
        activeView={view}
      >
        {error && (
          <p className="form-error" role="alert">
            {error}
          </p>
        )}
        {cleanup.notice}
        {merge.notice}
        {view !== 'changes' && <LogNotice run={run} timeline={timeline.data} />}
        <ErrorBoundary resetKey={`${run.id}:${view}`} compact>
          {view === 'activity' && <RunActivity run={run} timeline={timeline} />}
          {view === 'changes' && (
            <Suspense fallback={<ViewLoadingState label="Loading the changes…" />}>
              <RunChanges run={run} />
            </Suspense>
          )}
          {view === 'terminal' &&
            (run.terminalId ? (
              <Suspense fallback={<div className="term-shell" aria-busy="true" />}>
                <TerminalView key={run.terminalId} terminalId={run.terminalId} watch autoFocus={false} />
              </Suspense>
            ) : (
              <p className="muted run-activity">
                {run.endedAt
                  ? 'The terminal of this run is closed. Its last screen is in Activity.'
                  : run.state === 'queued'
                    ? 'The terminal opens when the run starts.'
                    : 'This agent works without a terminal.'}
              </p>
            ))}
        </ErrorBoundary>
        {view !== 'changes' && (
          <RunDock run={run} onTask={onTask} pinRef={pinRef} handoff={handoff} prepared={prepared} />
        )}
      </PageFrame>
    </div>
  );
}
