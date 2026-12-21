import { type Project, RUN_STATUS_LABELS, type Run, type Ticket } from '@emberline/protocol';
import { useQueries, useQueryClient } from '@tanstack/react-query';
import { Search } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { answerTarget, refreshAfterAnswer } from '../answerDialog';
import { inboxHeading, type TicketName } from '../attention';
import { AnswerDialog } from '../components/AnswerDialog';
import { ViewErrorBanner, ViewLoadingState } from '../components/ErrorBoundary';
import { AskPanel } from '../components/home/AskPanel';
import '../components/home/home.css';
import { useHomeMenu } from '../components/home/HomeMenu';
import { HomeRow } from '../components/home/HomeRow';
import { WatchPane } from '../components/home/WatchPane';
import { PageHeader } from '../components/ui/PageHeader';
import { askLabel, DONE_SHOWN, homeGroups } from '../homeGroups';
import { clearPresenceRun, setPresenceRun } from '../hooks/eventHub';
import { ticketsQuery } from '../hooks/liveData';
import { useQueryParam } from '../hooks/navigation';
import { useNow } from '../time';

/** Ticket key and title by id, from the projects' ticket lists (stable reference: re-run only on new data). */
const ticketNames = (lists: { data?: Ticket[] }[]): Map<string, TicketName> =>
  new Map(lists.flatMap((q) => (q.data ?? []).map((t) => [t.id, { key: t.key, title: t.title }] as const)));

/** Every run in one list by status, with what needs you answered in place. */
export function HomePage({
  runs,
  runsLoading,
  runsError,
  onRetryRuns,
  projects,
  onOpenRun,
  onNewTask,
  onNewProject,
  onSearch,
}: {
  runs: Run[] | undefined;
  runsLoading: boolean;
  runsError: unknown;
  onRetryRuns: () => Promise<void>;
  projects: readonly Project[] | undefined;
  onOpenRun: (runId: string) => void;
  onNewTask: () => void;
  onNewProject: () => void;
  onSearch: () => void;
}) {
  const client = useQueryClient();
  const now = useNow(30_000);
  const [view, setView] = useQueryParam('view');
  const [projectParam, setProjectParam] = useQueryParam('project');
  const project = projects?.find((p) => p.id === projectParam);
  const projectId = project?.id ?? null;
  const watching = view === 'watch';
  const [allDone, setAllDone] = useState(false);
  // The question that is open; undefined: the oldest one.
  const [expanded, setExpanded] = useState<string>();
  const [answering, setAnswering] = useState<{ run: Run; text: string }>();

  const scoped = useMemo(
    () => (runs ?? []).filter((r) => !projectId || r.projectId === projectId),
    [runs, projectId],
  );
  const groups = useMemo(() => homeGroups(scoped), [scoped]);
  const asking = groups.find((g) => g.kind === 'needs_you')?.runs ?? [];
  const openAsk = asking.find((r) => r.id === expanded) ?? asking[0];
  const menu = useHomeMenu(scoped, projectId, project?.name);

  const ticketProjects = useMemo(
    () => [...new Set(scoped.filter((r) => r.ticketId).map((r) => r.projectId))].sort(),
    [scoped],
  );
  const names = useQueries({ queries: ticketProjects.map(ticketsQuery), combine: ticketNames });
  const projectName = (id: string) => projects?.find((p) => p.id === id)?.name;

  const answerRun = answering && answerTarget(runs, answering.run);
  const answerRunId = answerRun?.id;
  useEffect(() => {
    if (!answerRunId) return;
    setPresenceRun(answerRunId, 'home');
    return () => clearPresenceRun(answerRunId, 'home');
  }, [answerRunId]);

  const row = (run: Run, open: boolean) => (
    <HomeRow
      key={run.id}
      run={run}
      name={inboxHeading(run, names)}
      projectName={projectId ? undefined : projectName(run.projectId)}
      now={now}
      onOpen={() => onOpenRun(run.id)}
      action={
        run.status.kind !== 'needs_you' ? undefined : open ? null : (
          <button
            type="button"
            className="btn btn-sm"
            aria-expanded={false}
            onClick={() => setExpanded(run.id)}
          >
            {askLabel(run)}
          </button>
        )
      }
    >
      {open && answerRunId !== run.id && (
        <AskPanel
          key={run.attention?.occurrence ?? run.id}
          run={run}
          onOpen={() => onOpenRun(run.id)}
          onAnswer={(text) => setAnswering({ run, text })}
        />
      )}
    </HomeRow>
  );

  // Only what runs has something to watch.
  const live = scoped.filter(
    (r) => !r.endedAt && (r.status.kind === 'working' || r.status.kind === 'needs_you'),
  );

  return (
    <div className="home">
      <PageHeader
        title="Home"
        actions={
          <>
            {(projects?.length ?? 0) > 1 && (
              <select
                className="input home-project"
                aria-label="Show runs of"
                value={projectId ?? ''}
                onChange={(e) => setProjectParam(e.target.value || null)}
              >
                <option value="">All projects</option>
                {projects?.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </select>
            )}
            {(live.length > 1 || watching) && (
              <button
                id="watch-several"
                type="button"
                className={`btn btn-sm${watching ? '' : ' wide-only'}`}
                aria-pressed={watching}
                onClick={() => setView(watching ? null : 'watch')}
              >
                {watching ? 'Show as list' : 'Watch several'}
              </button>
            )}
            <button type="button" className="icon-btn phone-only" aria-label="Search" onClick={onSearch}>
              <Search className="icon" aria-hidden />
            </button>
            {scoped.length > 0 && menu.menu}
            {(projects?.length ?? 0) > 0 && (
              <button type="button" className="btn btn-sm btn-primary phone-only" onClick={onNewTask}>
                New task
              </button>
            )}
          </>
        }
      />
      {menu.confirmation}

      {Boolean(runsError && !runs) && (
        <ViewErrorBanner label="Could not load your runs" error={runsError} onRetry={onRetryRuns} />
      )}
      {runsLoading && !runs && !runsError && <ViewLoadingState label="Loading your runs…" />}

      {projects?.length === 0 ? (
        <div className="home-start">
          <h2>Add your first project</h2>
          <p className="muted">
            Clone a repository, use a folder you already have, or start a new one. Then describe a task and an
            agent works on it in its own branch.
          </p>
          <button id="open-project-wizard" type="button" className="btn btn-primary" onClick={onNewProject}>
            Add project
          </button>
        </div>
      ) : (
        runs &&
        asking.length === 0 && (
          <p className="muted home-quiet">
            Nothing needs you right now.
            {scoped.length === 0 && ' Start a task and it shows up here.'}
          </p>
        )
      )}

      {watching && live.length > 0 && (
        <section className="home-group" aria-label="Running agents">
          <div className="watch-grid">
            {live.map((run) => (
              <WatchPane
                key={run.id}
                run={run}
                title={inboxHeading(run, names).title}
                onOpen={() => onOpenRun(run.id)}
              />
            ))}
          </div>
        </section>
      )}

      {groups
        .filter((g) => !watching || g.kind !== 'working')
        .map(({ kind, runs: list }) => {
          const shown = kind === 'done' && !allDone ? list.slice(0, DONE_SHOWN) : list;
          return (
            <section key={kind} className="home-group" aria-labelledby={`home-${kind}`}>
              <h2 id={`home-${kind}`}>
                {RUN_STATUS_LABELS[kind]} <span className="muted">{list.length}</span>
              </h2>
              <ul className="home-rows">{shown.map((r) => row(r, r.id === openAsk?.id))}</ul>
              {shown.length < list.length && (
                <button type="button" className="btn btn-sm btn-ghost" onClick={() => setAllDone(true)}>
                  Show all {list.length}
                </button>
              )}
            </section>
          );
        })}

      {answering && answerRun && (
        <AnswerDialog
          key={answerRun.id}
          run={answerRun}
          heading={inboxHeading(answerRun, names)}
          initialText={answering.text}
          onClose={() => setAnswering(undefined)}
          onSent={() => refreshAfterAnswer(client, answerRun.id)}
        />
      )}
    </div>
  );
}
