import type { MergeUndoAction, Run, RunStatusReason } from '@emberline/protocol';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Globe, Square } from 'lucide-react';
import { lazy, Suspense, useEffect, useRef, useState } from 'react';
import { Link, useLocation } from 'wouter';
import { api, ApiRequestError, errorMessage } from '../api';
import { inboxHeading } from '../attention';
import { ErrorBoundary, PageLoading, ViewErrorBanner, ViewLoadingState } from '../components/ErrorBoundary';
import { MergeUndoDialog, mergeUndoLabel } from '../components/git/MergeUndoDialog';
import { LogNotice, RunActivity, useRunTimeline } from '../components/run/RunActivity';
import { branchDiffQuery } from '../components/run/branchDiff';
import { RunBrowserPanel } from '../components/run/RunBrowserPanel';
import { personaMeta } from '../components/PersonaBadge';
import { QueueStrip, useQueuePlace } from '../components/run/QueueStrip';
import { RunFacts } from '../components/run/RunFacts';
import { RunLabels } from '../components/run/RunLabels';
import { RunDock } from '../components/run/RunDock';
import { contendersOf, TwoResults } from '../components/run/TwoResults';
import { useRunMerge } from '../components/run/useRunMerge';
import { useRunCleanup } from '../components/run/useRunCleanup';
import { StatusLabel, StatusMark, markOf } from '../components/RunStatus';
import { ColumnResizer } from '../components/ui/ColumnResizer';
import { MoreMenu, type MoreMenuItem } from '../components/ui/MoreMenu';
import { PageFrame } from '../components/ui/PageFrame';
import { HANDOFF_STATES } from '../handoffCandidates';
import { askLabel, pausedAtLimit } from '../homeGroups';
import { waitingPath, waitingRuns } from '../waitingQueue';
import { NARROW, useMediaQuery } from '../hooks/mediaQuery';
import { clearPresenceRun, setPresenceRun } from '../hooks/eventHub';
import { liveKeys, runQuery, useProjectTicket, useRuns } from '../hooks/liveData';
import { useQueryParam } from '../hooks/navigation';
import { runsOn } from '../localModels';
import { projectPath, RUN_VIEWS, runPath, type RunView, taskPath } from '../projectPaths';
import { useRunBrowser } from '../runBrowser';
import { statusLine } from '../runStatus';
import { useNow } from '../time';
import '../components/run/run-page.css';
import { t } from '../i18n';

const TerminalView = lazy(() =>
  import('../components/TerminalView').then((m) => ({ default: m.TerminalView })),
);
const ChangesView = lazy(() =>
  import('../components/review/ChangesView').then((m) => ({ default: m.ChangesView })),
);

const VIEW_LABELS: Record<RunView, string> = {
  activity: t('Activity'),
  changes: t('Changes'),
  terminal: t('Terminal'),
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
    ...runQuery(id),
    enabled: runs !== undefined && !listed,
  });
  const run = listed ?? single.data;
  if (run) return <RunView key={run.id} run={run} projectName={projectName(run.projectId)} />;
  if (error !== undefined && !runs)
    return (
      <div className="run-page-error">
        <ViewErrorBanner label={t('Could not load the run')} error={error} onRetry={refresh} />
      </div>
    );
  if (!runs || single.isPending) return <ViewLoadingState label={t('Loading the run…')} />;
  if (single.error && !(single.error instanceof ApiRequestError && single.error.status === 404))
    return (
      <div className="run-page-error">
        <ViewErrorBanner
          label={t('Could not load the run')}
          error={single.error}
          onRetry={async () => {
            await single.refetch();
          }}
        />
      </div>
    );
  return (
    <div className="empty">
      <p>{t('This run does not exist any more.')}</p>
      <Link href="/">{t('Go to Home')}</Link>
    </div>
  );
}

/** What a run's own menu offers for its merge; the dialog asks core what is possible now. */
const UNDO_FOR: Partial<Record<RunStatusReason, MergeUndoAction>> = {
  merged: 'undo',
  merged_automatically: 'undo',
  undone: 'restore',
};

/** Where the facts have room beside the conversation. */
const FACTS_FIT = '(min-width: 1180px)';

/** Once this run has its answer or its merge: the way to the next one that waits for a person. */
function NextWaiting({ run, runs }: { run: Run; runs: readonly Run[] | undefined }) {
  const waits = run.status.kind === 'needs_you' || run.status.kind === 'ready';
  const waited = useRef(waits);
  if (waits) waited.current = true;
  if (waits || !waited.current) return null;
  const others = waitingRuns(runs ?? []).filter((r) => r.id !== run.id);
  const next = others[0];
  if (!next) return null;
  return (
    <p className="run-next" role="status">
      <span>
        {others.length === 1
          ? t('One more run waits for you.')
          : t('{count} more runs wait for you.', { count: others.length })}
      </span>
      <Link href={waitingPath(next)} className="btn btn-sm">
        {t('Open the next one')}
      </Link>
    </p>
  );
}

function RunView({ run, projectName }: { run: Run; projectName: string | undefined }) {
  const client = useQueryClient();
  const [, navigate] = useLocation();
  const now = useNow(10_000);
  const [viewParam] = useQueryParam('view');
  const ticket = useProjectTicket(run);
  const { runs } = useRuns();
  const place = useQueuePlace(run, runs);
  // A task's message goes to its newest run.
  const onTask =
    ticket !== undefined &&
    !run.contender &&
    !runs?.some((r) => r.ticketId === ticket.id && Date.parse(r.createdAt) > Date.parse(run.createdAt));
  const timeline = useRunTimeline(run);
  const cleanup = useRunCleanup(run, () => navigate('/'));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const [handoff, setHandoff] = useState(false);
  const [undoOpen, setUndoOpen] = useState(false);
  const [aboutPersona, setAboutPersona] = useState(false);
  const [prepared, setPrepared] = useState<{ text: string }>();
  const merge = useRunMerge(run, (text) => {
    setPrepared({ text });
    navigate(runPath(run.id, 'activity'));
  });
  const pinRef = useRef<HTMLDivElement>(null);

  // Where the agent's log can't be read, the terminal is what shows the most.
  const fallback: RunView = timeline.data?.logUnreadable && run.terminalId ? 'terminal' : 'activity';
  const view = RUN_VIEWS.find((v) => v === viewParam) ?? fallback;
  const browser = useRunBrowser(run, view === 'activity').data;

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
    const pin = pinRef.current;
    const first = pin?.querySelector<HTMLElement>('button:not(:disabled), textarea, a[href]');
    (first ?? pin)?.focus();
    pin?.scrollIntoView({ block: 'nearest' });
  };

  const { kind } = run.status;
  // A turn that finished has nothing to stop; its session may still be up for a follow-up.
  const stoppable = !run.endedAt && kind !== 'ready' && kind !== 'done';
  const undo = UNDO_FOR[run.status.reason];
  const more: MoreMenuItem[] = [
    ...(kind === 'ready' && changed > 0 && !run.contender
      ? [
          {
            id: 'dismiss',
            label: t('Close without merging'),
            disabled: merge.busy,
            onSelect: () => void merge.discard(),
          },
        ]
      : []),
    ...(undo ? [{ id: 'undo-merge', label: mergeUndoLabel(undo), onSelect: () => setUndoOpen(true) }] : []),
    ...(HANDOFF_STATES.has(run.state) && !run.handedOffTo && !run.cancelled && kind !== 'waiting'
      ? [{ id: 'handoff', label: t('Hand off to another agent'), onSelect: () => setHandoff(true) }]
      : []),
    ...(ticket
      ? [
          {
            id: 'task',
            label: t('Edit task {key}', { key: ticket.key }),
            onSelect: () => navigate(taskPath(run.projectId, ticket.id)),
          },
        ]
      : []),
    {
      id: 'browser',
      label: t('See the app in the browser'),
      icon: <Globe className="icon" aria-hidden />,
      onSelect: () => navigate(projectPath(run.projectId, 'code', { view: 'browser', target: run.id })),
    },
    ...(stoppable
      ? [
          {
            id: 'stop',
            label: run.state === 'queued' ? t('Cancel run') : t('Stop run'),
            icon: <Square className="icon" aria-hidden />,
            danger: true,
            disabled: busy,
            onSelect: () => void stop(),
          },
        ]
      : []),
    ...cleanup.items,
  ];

  // The changes have their own answer to what comes next.
  const primary =
    view === 'changes' ? null : kind === 'needs_you' ? (
      <button type="button" className="btn btn-sm btn-primary" onClick={focusPin}>
        {askLabel(run)}
      </button>
    ) : kind !== 'ready' ? null : changed > 0 ? (
      <Link href={runPath(run.id, 'changes')} className="btn btn-sm btn-primary">
        {t('Review')}
      </Link>
    ) : (
      !diff.isLoading &&
      !run.contender && (
        <button
          type="button"
          className="btn btn-sm btn-primary"
          disabled={merge.busy}
          onClick={() => void merge.discard()}
        >
          {t('Mark done')}
        </button>
      )
    );

  const panel = view === 'activity' && browser?.shown ? browser : undefined;
  const facts = useMediaQuery(FACTS_FIT) && view === 'activity' && !panel;
  const narrow = useMediaQuery(NARROW);
  const persona = personaMeta(run.persona);
  const taskLink = ticket && <Link href={taskPath(run.projectId, ticket.id)}>{ticket.key}</Link>;
  const { title } = inboxHeading(run, new Map(ticket ? [[ticket.id, ticket]] : []));
  return (
    <div className="run-page" data-view={view}>
      {place && <QueueStrip place={place} />}
      <PageFrame
        title={title}
        details={
          <span className="run-meta">
            {run.status.reason === 'running' || run.status.kind === 'done' ? (
              // The line beside it says the rest.
              <StatusMark kind={markOf(run.status)} />
            ) : (
              <StatusLabel status={run.status} />
            )}
            <span>{statusLine(run.status, now)}</span>
            {narrow && taskLink}
            {persona.hint && !facts ? (
              <button
                type="button"
                className="link-btn"
                aria-expanded={aboutPersona}
                onClick={() => setAboutPersona((open) => !open)}
              >
                {persona.label}
              </button>
            ) : (
              <span>{persona.label}</span>
            )}
            <span>{runsOn(run)}</span>
            {!narrow && taskLink}
            {/* On a phone the project's own pages stand above. */}
            {!narrow && projectName && <Link href={projectPath(run.projectId)}>{projectName}</Link>}
            {ticket && <RunLabels ticket={ticket} />}
          </span>
        }
        actions={
          <>
            {primary}
            <MoreMenu items={more} ariaLabel={t('More actions for this run')} compact={narrow} />
          </>
        }
        views={RUN_VIEWS.map((v) => ({
          id: v,
          label: v === 'changes' && changed > 0 ? t('Changes ({changed})', { changed }) : VIEW_LABELS[v],
          href: runPath(run.id, v),
        }))}
        activeView={view}
      >
        {error && (
          <p className="form-error" role="alert">
            {error}
          </p>
        )}
        {aboutPersona && !facts && (
          <p className="muted small">
            {persona.label}: {persona.hint}
          </p>
        )}
        {undoOpen && (
          <MergeUndoDialog runId={run.id} projectId={run.projectId} onClose={() => setUndoOpen(false)} />
        )}
        {cleanup.notice}
        {merge.notice}
        {!place && <NextWaiting run={run} runs={runs} />}
        {run.contender && run.ticketId && (
          <TwoResults ticketId={run.ticketId} runs={contendersOf(runs, run.ticketId)} current={run.id} />
        )}
        {view !== 'changes' && <LogNotice run={run} timeline={timeline.data} />}
        <div className="run-layout" data-browser={panel !== undefined}>
          {panel && <RunBrowserPanel run={run} browser={panel} />}
          {panel && (
            <ColumnResizer
              id="run-browser"
              label={t('Width of the browser')}
              initial={560}
              min={320}
              side="right"
            />
          )}
          <div className="run-main">
            <ErrorBoundary resetKey={`${run.id}:${view}`} compact>
              {view === 'activity' && <RunActivity run={run} timeline={timeline} />}
              {view === 'changes' && (
                <Suspense fallback={<ViewLoadingState label={t('Loading the changes…')} />}>
                  <ChangesView run={run} merge={merge} />
                </Suspense>
              )}
              {view === 'terminal' &&
                (run.terminalId ? (
                  <Suspense fallback={<PageLoading className="term-shell" />}>
                    <TerminalView key={run.terminalId} terminalId={run.terminalId} watch autoFocus={false} />
                  </Suspense>
                ) : (
                  <p className="muted run-activity">
                    {run.endedAt || pausedAtLimit(run)
                      ? t('The terminal of this run is closed. Its last screen is in Activity.')
                      : run.state === 'queued'
                        ? t('The terminal opens when the run starts.')
                        : t('This agent works without a terminal.')}
                  </p>
                ))}
            </ErrorBoundary>
            {view !== 'changes' && (
              <RunDock run={run} onTask={onTask} pinRef={pinRef} handoff={handoff} prepared={prepared} />
            )}
          </div>
          {facts && <RunFacts run={run} diff={diff.data} timeline={timeline.data} />}
        </div>
      </PageFrame>
    </div>
  );
}
