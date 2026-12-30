import { type Project, type ProjectGroup, RUN_STATUS_LABELS, type Run } from '@emberline/protocol';
import { Activity, Check, Search } from 'lucide-react';
import { Fragment, useEffect, useMemo, useState } from 'react';
import { useLocation } from 'wouter';
import { inboxHeading } from '../attention';
import { ViewErrorBanner, ViewLoadingState } from '../components/ErrorBoundary';
import '../components/home/home.css';
import { AwaySummary, useAwayNews } from '../components/home/AwaySummary';
import { FirstSteps } from '../components/home/FirstSteps';
import { useHomeMenu } from '../components/home/HomeMenu';
import { FinishButton } from '../components/Finishing';
import { AskRow } from '../components/home/AskRow';
import { UsageCard } from '../components/home/UsageCard';
import { UpcomingCard } from '../components/home/UpcomingCard';
import { WatchPane } from '../components/home/WatchPane';
import { EmptyState } from '../components/ui/EmptyState';
import { PageHeader } from '../components/ui/PageHeader';
import { asksYou, byDay, DONE_SHOWN, type HomeGroup, homeGroups, liveRuns } from '../homeGroups';
import { useTicketNames } from '../hooks/ticketNames';
import { NARROW, useMediaQuery } from '../hooks/mediaQuery';
import { useQueryParam } from '../hooks/navigation';
import { groupOf } from '../hooks/useProjectGroups';
import { inDialog, isTyping } from '../newTask';
import { runsOn } from '../localModels';
import { useNow } from '../time';
import { setQueue, waitingPath, waitingRuns } from '../waitingQueue';
import { Select } from '../components/ui/Select';
import { t } from '../i18n';

/** A group in the project filter's address, beside the ids of projects. */
const GROUP = 'group:';

/** Every run in one list by status, with what needs you answered in place. */
export function HomePage({
  runs,
  runsLoading,
  runsError,
  onRetryRuns,
  projects,
  groups: projectGroups = [],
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
  groups?: readonly ProjectGroup[];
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
  const group = projectGroups.find((g) => `${GROUP}${g.id}` === projectParam);
  /** The projects whose runs show; null for all of them. */
  const shownProjects = useMemo(
    () => (projectId ? [projectId] : (group?.projects.map((p) => p.projectId) ?? null)),
    [projectId, group],
  );
  const [allDone, setAllDone] = useState(false);
  // The question that is open; undefined: the oldest one.
  const [expanded, setExpanded] = useState<string>();

  const scoped = useMemo(
    () => (runs ?? []).filter((r) => !shownProjects || shownProjects.includes(r.projectId)),
    [runs, shownProjects],
  );
  // The report covers every project, so it shows only where all of them do.
  const awayNews = useAwayNews(runs);
  const report = running || shownProjects ? undefined : awayNews;
  const [onlyParam, setOnlyParam] = useQueryParam('away');
  const only = onlyParam !== null && report !== undefined;
  const allGroups = useMemo(() => homeGroups(scoped), [scoped]);
  const groups = only
    ? allGroups
        .map((g) => ({ ...g, runs: g.runs.filter((r) => report.news.has(r.id)) }))
        .filter((g) => g.runs.length > 0)
    : allGroups;
  const asking = groups.find((g) => g.kind === 'needs_you')?.runs ?? [];
  const waiting = useMemo(() => (running || only ? [] : waitingRuns(scoped)), [running, only, scoped]);
  const [, navigate] = useLocation();
  // Whoever is back here goes through them no more.
  useEffect(() => setQueue(null), []);
  const goThrough = () => {
    setQueue({ projects: shownProjects, order: waiting.map((r) => r.id) });
    navigate(waitingPath(waiting[0]!));
  };
  const live = useMemo(() => liveRuns(scoped), [scoped]);
  const liveAsking = live.filter(asksYou);
  const openAsk =
    groups.flatMap((g) => g.runs).find((r) => r.id === expanded && asksYou(r)) ??
    (running ? liveAsking.filter((r) => r.status.kind === 'needs_you') : asking)[0];
  const menu = useHomeMenu(scoped, shownProjects, project?.name ?? group?.name, { narrow, running });

  const names = useTicketNames(scoped);
  const projectName = (id: string) => projects?.find((p) => p.id === id)?.name;

  const row = (run: Run, open: boolean) => (
    <AskRow
      key={run.id}
      run={run}
      name={inboxHeading(run, names)}
      projectName={projectId ? undefined : projectName(run.projectId)}
      agent={running || run.contender ? runsOn(run) : undefined}
      now={now}
      onOpen={() => onOpenRun(run)}
      open={open}
      onExpand={() => setExpanded(run.id)}
    />
  );

  // J and K go down and up the runs, as in a review; Enter opens the one with the focus.
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const step = { j: 1, k: -1 }[e.key.toLowerCase()];
      if (!step || e.altKey || e.ctrlKey || e.metaKey || isTyping(e.target)) return;
      if (inDialog()) return;
      const titles = [...document.querySelectorAll<HTMLElement>('.home .home-row-title')];
      const row = document.activeElement?.closest('.home-row');
      const at = titles.findIndex((title) => row?.contains(title));
      const next = titles[at < 0 ? 0 : at + step];
      if (!next) return;
      e.preventDefault();
      next.focus();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  // The agents' logs do not say which project they worked on, so it shows only where all of them do.
  const usage = !shownProjects && (runs?.length ?? 0) > 0 && <UsageCard now={now} />;

  const section = ({ kind, runs: list }: HomeGroup) => {
    const shown = kind === 'done' && !allDone && !only ? list.slice(0, DONE_SHOWN) : list;
    return (
      <section key={kind} className="home-group" aria-labelledby={`home-${kind}`}>
        <div className="home-group-head">
          <h2 id={`home-${kind}`}>
            {t(RUN_STATUS_LABELS[kind])} <span className="muted">{list.length}</span>
          </h2>
          {waiting.length > 1 && kind === waiting[0]!.status.kind && (
            <button type="button" className="btn btn-sm" onClick={goThrough}>
              {t('Go through them')}
            </button>
          )}
        </div>
        <div className="home-card ui-card">
          {kind === 'done' ? (
            byDay(shown, now).map(({ day, runs: ofDay }) => (
              <section key={day} aria-label={day}>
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
    );
  };
  // What asks for you or still goes on comes first, what is over follows; Usage stands beside both.
  const open = groups.filter((g) => (running ? g.kind === 'waiting' : g.kind !== 'done'));
  const done = running ? undefined : groups.find((g) => g.kind === 'done');

  const quiet = !running && !only && asking.length === 0;

  return (
    <div className="home">
      <PageHeader
        title={running ? t('Running') : t('Home')}
        actions={
          <>
            {(projects?.length ?? 0) > 1 && (
              <Select
                className="input home-project"
                aria-label={t('Show runs of')}
                value={project || group ? projectParam! : ''}
                onChange={(chosen) => setProjectParam(chosen || null)}
              >
                <option value="">{t('All projects')}</option>
                {projectGroups.map((g) => (
                  <Fragment key={g.id}>
                    <option value={`${GROUP}${g.id}`}>{g.name}</option>
                    {(projects ?? [])
                      .filter((p) => groupOf(projectGroups, p.id)?.id === g.id)
                      .map((p) => (
                        <option key={p.id} value={p.id} data-inside>
                          {p.name}
                        </option>
                      ))}
                  </Fragment>
                ))}
                {(projects ?? [])
                  .filter((p) => !groupOf(projectGroups, p.id))
                  .map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name}
                    </option>
                  ))}
              </Select>
            )}
            <button type="button" className="icon-btn phone-only" aria-label={t('Search')} onClick={onSearch}>
              <Search className="icon" aria-hidden />
            </button>
            {running && !narrow && <FinishButton />}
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

      <div className="home-columns">
        <div className="home-main">
          {!running && projects && runs?.length === 0 ? (
            <FirstSteps hasProject={projects.length > 0} onNewProject={onNewProject} onNewTask={onNewTask} />
          ) : (
            runs &&
            running &&
            live.length === 0 && (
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
            )
          )}

          {(report || (quiet && (runs?.length ?? 0) > 0)) && (
            <section className="home-group home-notifications" aria-labelledby="home-notifications">
              <h2 id="home-notifications">{t('Notifications')}</h2>
              {quiet && (
                <p className="home-quiet ui-card">
                  <span className="home-quiet-mark" aria-hidden>
                    <Check className="icon" />
                  </span>
                  {t('Nothing needs you right now.')}
                </p>
              )}
              {report && (
                <AwaySummary
                  {...report}
                  now={now}
                  only={only}
                  onOnly={(on) => setOnlyParam(on ? '1' : null)}
                />
              )}
            </section>
          )}

          {/* What asks for you is answered here; a terminal would only show the question. */}
          {running && (narrow ? live : liveAsking).length > 0 && (
            <section
              className="home-group"
              aria-label={narrow ? t('Running agents') : t(RUN_STATUS_LABELS.needs_you)}
            >
              <ul className="home-rows home-card ui-card">
                {(narrow ? live : liveAsking).map((r) => row(r, r.id === openAsk?.id))}
              </ul>
            </section>
          )}
          {running && !narrow && live.length > liveAsking.length && (
            <section className="home-group" aria-label={t('Running agents')}>
              <div className="watch-grid">
                {live
                  .filter((run) => !asksYou(run))
                  .map((run) => (
                    <WatchPane
                      key={run.id}
                      run={run}
                      title={inboxHeading(run, names).title}
                      onOpen={() => onOpenRun(run)}
                    />
                  ))}
              </div>
            </section>
          )}

          {open.map(section)}
        </div>
        {!running && !only && (
          <div className="home-rail">
            {usage}
            <UpcomingCard now={now} projects={shownProjects} />
          </div>
        )}
        {done && <div className="home-done">{section(done)}</div>}
      </div>
    </div>
  );
}
