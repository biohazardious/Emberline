import { type Project, RUN_STATUS_LABELS, type Run, type Ticket } from '@emberline/protocol';
import { useQueries } from '@tanstack/react-query';
import { Activity, Check, Search } from 'lucide-react';
import { Fragment, useMemo, useState } from 'react';
import { inboxHeading, type TicketName } from '../attention';
import { ViewErrorBanner, ViewLoadingState } from '../components/ErrorBoundary';
import '../components/home/home.css';
import { AwaySummary, useAwayNews } from '../components/home/AwaySummary';
import { FirstSteps } from '../components/home/FirstSteps';
import { useHomeMenu } from '../components/home/HomeMenu';
import { HomeRow } from '../components/home/HomeRow';
import { UsageCard } from '../components/home/UsageCard';
import { WatchPane } from '../components/home/WatchPane';
import { AskPanel } from '../components/run/AskPanel';
import { EmptyState } from '../components/ui/EmptyState';
import { PageHeader } from '../components/ui/PageHeader';
import { askLabel, byDay, DONE_SHOWN, homeGroups, liveRuns } from '../homeGroups';
import { ticketsQuery } from '../hooks/liveData';
import { NARROW, useMediaQuery } from '../hooks/mediaQuery';
import { useQueryParam } from '../hooks/navigation';
import { runsOn } from '../localModels';
import { useNow } from '../time';
import { t } from '../i18n';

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
  running = false,
}: {
  runs: Run[] | undefined;
  runsLoading: boolean;
  runsError: unknown;
  onRetryRuns: () => Promise<void>;
  projects: readonly Project[] | undefined;
  onOpenRun: (run: Run) => void;
  onNewTask: () => void;
  onNewProject: () => void;
  onSearch: () => void;
  /** The Running page: only what works now, on a wide screen with its terminals. */
  running?: boolean;
}) {
  const now = useNow(30_000);
  const narrow = useMediaQuery(NARROW);
  const [projectParam, setProjectParam] = useQueryParam('project');
  const project = projects?.find((p) => p.id === projectParam);
  const projectId = project?.id ?? null;
  const [allDone, setAllDone] = useState(false);
  // The question that is open; undefined: the oldest one.
  const [expanded, setExpanded] = useState<string>();

  const scoped = useMemo(
    () => (runs ?? []).filter((r) => !projectId || r.projectId === projectId),
    [runs, projectId],
  );
  // The report covers every project, so it shows only where all of them do.
  const awayNews = useAwayNews(runs);
  const report = running || projectId ? undefined : awayNews;
  const [onlyParam, setOnlyParam] = useQueryParam('away');
  const only = onlyParam !== null && report !== undefined;
  const allGroups = useMemo(() => homeGroups(scoped), [scoped]);
  const groups = only
    ? allGroups
        .map((g) => ({ ...g, runs: g.runs.filter((r) => report.news.has(r.id)) }))
        .filter((g) => g.runs.length > 0)
    : allGroups;
  const asking = groups.find((g) => g.kind === 'needs_you')?.runs ?? [];
  const openAsk = asking.find((r) => r.id === expanded) ?? asking[0];
  const menu = useHomeMenu(scoped, projectId, project?.name);

  const ticketProjects = useMemo(
    () => [...new Set(scoped.filter((r) => r.ticketId).map((r) => r.projectId))].sort(),
    [scoped],
  );
  const names = useQueries({ queries: ticketProjects.map(ticketsQuery), combine: ticketNames });
  const projectName = (id: string) => projects?.find((p) => p.id === id)?.name;

  const row = (run: Run, open: boolean) => (
    <HomeRow
      key={run.id}
      run={run}
      name={inboxHeading(run, names)}
      projectName={projectId ? undefined : projectName(run.projectId)}
      agent={running ? runsOn(run) : undefined}
      now={now}
      onOpen={() => onOpenRun(run)}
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
      {open && <AskPanel key={run.attention?.occurrence ?? run.id} run={run} />}
    </HomeRow>
  );

  const live = useMemo(() => liveRuns(scoped), [scoped]);

  // The agents' logs do not say which project they worked on, so it shows only where all of them do.
  const usage = !running && !projectId && !only && (runs?.length ?? 0) > 0 && <UsageCard now={now} />;

  return (
    <div className="home">
      <PageHeader
        title={running ? t('Running') : t('Home')}
        actions={
          <>
            {(projects?.length ?? 0) > 1 && (
              <select
                className="input home-project"
                aria-label={t('Show runs of')}
                value={projectId ?? ''}
                onChange={(e) => setProjectParam(e.target.value || null)}
              >
                <option value="">{t('All projects')}</option>
                {projects?.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </select>
            )}
            <button type="button" className="icon-btn phone-only" aria-label={t('Search')} onClick={onSearch}>
              <Search className="icon" aria-hidden />
            </button>
            {scoped.length > 0 && menu.menu}
            {(runs?.length ?? 0) > 0 && (
              <button type="button" className="btn btn-sm btn-primary phone-only" onClick={onNewTask}>
                {t('New task')}
              </button>
            )}
          </>
        }
      />
      {menu.confirmation}

      {Boolean(runsError && !runs) && (
        <ViewErrorBanner label={t('Could not load your runs')} error={runsError} onRetry={onRetryRuns} />
      )}
      {runsLoading && !runs && !runsError && <ViewLoadingState label={t('Loading your runs…')} />}

      {!running && projects && runs?.length === 0 ? (
        <FirstSteps hasProject={projects.length > 0} onNewProject={onNewProject} onNewTask={onNewTask} />
      ) : (
        runs &&
        !only &&
        (running ? live : asking).length === 0 &&
        (running ? (
          <EmptyState
            icon={Activity}
            title={t('No agent is running right now.')}
            action={
              <button type="button" className="btn wide-only" onClick={onNewTask}>
                {t('New task')}
              </button>
            }
          >
            {t('Start a task and watch its agent work here.')}
          </EmptyState>
        ) : (
          <p className="home-quiet ui-card">
            <span className="home-quiet-mark" aria-hidden>
              <Check className="icon" />
            </span>
            {t('Nothing needs you right now.')}
          </p>
        ))
      )}

      {report && (
        <AwaySummary {...report} now={now} only={only} onOnly={(on) => setOnlyParam(on ? '1' : null)} />
      )}

      {running && live.length > 0 && (
        <section className="home-group" aria-label={t('Running agents')}>
          {narrow ? (
            <ul className="home-rows home-card ui-card">{live.map((r) => row(r, r.id === openAsk?.id))}</ul>
          ) : (
            <div className="watch-grid">
              {live.map((run) => (
                <WatchPane
                  key={run.id}
                  run={run}
                  title={inboxHeading(run, names).title}
                  onOpen={() => onOpenRun(run)}
                />
              ))}
            </div>
          )}
        </section>
      )}

      {asking.length === 0 && usage}

      {groups
        .filter((g) => !running || g.kind === 'waiting')
        .map(({ kind, runs: list }) => {
          const shown = kind === 'done' && !allDone && !only ? list.slice(0, DONE_SHOWN) : list;
          return (
            <Fragment key={kind}>
              <section className="home-group" aria-labelledby={`home-${kind}`}>
                <h2 id={`home-${kind}`}>
                  {t(RUN_STATUS_LABELS[kind])} <span className="muted">{list.length}</span>
                </h2>
                <div className="home-card ui-card">
                  {kind === 'done' ? (
                    byDay(shown, now).map(({ day, runs: ofDay }) => (
                      <section key={ofDay[0]!.id} aria-label={day}>
                        <h3>{day}</h3>
                        <ul className="home-rows">{ofDay.map((r) => row(r, false))}</ul>
                      </section>
                    ))
                  ) : (
                    <ul className="home-rows">{shown.map((r) => row(r, r.id === openAsk?.id))}</ul>
                  )}
                  {shown.length < list.length && (
                    <button type="button" className="home-all" onClick={() => setAllDone(true)}>
                      {t('Show all {count}', { count: list.length })}
                    </button>
                  )}
                </div>
              </section>
              {kind === 'needs_you' && usage}
            </Fragment>
          );
        })}
    </div>
  );
}
