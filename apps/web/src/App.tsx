import {
  type FactorySettings,
  type Language,
  type Project,
  type Run,
  setPersonas,
  type SystemStatus,
  type UpdatesResponse,
} from '@emberline/protocol';
import { useQueryClient } from '@tanstack/react-query';
import { lazy, type ReactNode, Suspense, useCallback, useEffect, useMemo, useState } from 'react';
import { Link, Redirect, Route, Switch, useLocation, useSearch } from 'wouter';
import { api } from './api';
import { AuthGate, useAuth } from './auth';
import { Assistant } from './components/assistant/Assistant';
import { AppSidebar } from './components/AppSidebar';
import { CommandPalette } from './components/CommandPalette';
import { ErrorBoundary, PageLoading, ViewErrorBanner } from './components/ErrorBoundary';
import { ProjectGate } from './components/ProjectGate';
import { NewTaskContext, type TaskPreset } from './newTask';
import { toastError, toastInfo } from './toast';
import { NewTask } from './components/composer/NewTask';
import { PhoneProjectNav, PhoneTabBar } from './components/PhoneNav';
import { liveRuns } from './homeGroups';
import { usePageScroll } from './hooks/pageScroll';
import { usePageProjectId } from './hooks/pageProject';
import {
  readStorage,
  useShellShortcuts,
  useShellTheme,
  writeStorage,
} from './components/sidebar/shellHelpers';
import { SystemLine } from './components/SystemLine';
import { LiveEvents, useRuns, useScheduler } from './hooks/liveData';
import { useActiveProject } from './hooks/useActiveProject';
import { TOLD_MS, useApi } from './hooks/useApi';
import { useProjectGroups } from './hooks/useProjectGroups';
import { useAttention } from './hooks/useAttention';
import { onNotificationOpen } from './push';
import { useModelCatalog } from './modelCatalog';
import { HomePage } from './pages/HomePage';
import { ProjectsPage } from './pages/ProjectsPage';
import { setProjectHues } from './projectHue';
import { rememberPage } from './terminalPage';
import { clockTime } from './runStatus';
import { movedPath, projectPath, runPath, taskPath } from './projectPaths';
import { WorkingNotice } from './components/WorkingNotice';
import { Toasts } from './toast';
import { syncLanguage, t } from './i18n';
import { blockerName } from './ticketDeps';

const loadRunPage = () => import('./pages/RunPage').then((m) => ({ default: m.RunPage }));
const loadTasksPage = () => import('./pages/TasksPage').then((m) => ({ default: m.TasksPage }));
const RunPage = lazy(loadRunPage);
const TasksPage = lazy(loadTasksPage);
const GroupPage = lazy(() => import('./pages/GroupPage').then((m) => ({ default: m.GroupPage })));
const ProjectWizard = lazy(() =>
  import('./components/wizard/WizardShell').then((m) => ({ default: m.ProjectWizard })),
);
const TerminalPage = lazy(() => import('./pages/TerminalPage').then((m) => ({ default: m.TerminalPage })));
const GitPage = lazy(() => import('./pages/GitPage').then((m) => ({ default: m.GitPage })));
const CodePage = lazy(() => import('./pages/CodePage').then((m) => ({ default: m.CodePage })));
const AnalysisPage = lazy(() => import('./pages/AnalysisPage').then((m) => ({ default: m.AnalysisPage })));
const ProjectSettingsPage = lazy(() =>
  import('./pages/ProjectSettingsPage').then((m) => ({ default: m.ProjectSettingsPage })),
);
const HelpPage = lazy(() => import('./pages/HelpPage').then((m) => ({ default: m.HelpPage })));
const WelcomePage = lazy(() => import('./pages/WelcomePage').then((m) => ({ default: m.WelcomePage })));
const SettingsPage = lazy(() => import('./pages/SettingsPage').then((m) => ({ default: m.SettingsPage })));

const PRELOAD_AFTER_MS = 3_000;
const COLLAPSED_STORAGE_KEY = 'emberline.sidebarCollapsed';

function PageSuspense({ className = 'page-fill', children }: { className?: string; children: ReactNode }) {
  return <Suspense fallback={<PageLoading className={className} />}>{children}</Suspense>;
}

/** The pages of a project, each at `/projects/<id>/<name>`. */
const PROJECT_ROUTES: { name: string; page: (id: string) => ReactNode }[] = [
  { name: 'tasks', page: (id) => <TasksPage key={id} projectId={id} /> },
  { name: 'code', page: (id) => <CodePage key={id} projectId={id} /> },
  { name: 'analysis', page: (id) => <AnalysisPage key={id} projectId={id} /> },
  { name: 'git', page: (id) => <GitPage key={id} projectId={id} /> },
  { name: 'settings', page: (id) => <ProjectSettingsPage key={id} projectId={id} /> },
];

export function App() {
  return (
    <AuthGate>
      <Shell />
    </AuthGate>
  );
}

function Shell() {
  const { logout, instanceName } = useAuth();
  const [location, navigate] = useLocation();
  const search = useSearch();
  const content = usePageScroll(location);
  const system = useApi<SystemStatus>('/api/system', 5_000);
  const updates = useApi<UpdatesResponse>('/api/updates', 5 * 60_000);
  const projects = useApi<Project[]>('/api/projects', TOLD_MS);
  const groups = useProjectGroups();
  const factorySettings = useApi<FactorySettings>('/api/factory/settings', TOLD_MS);
  const { runs, loading: runsLoading, error: runsError, refresh: refreshRuns } = useRuns();
  useModelCatalog();
  // During render, as the model catalog above: what is below reads the new list in the same pass.
  if (factorySettings.data) setPersonas(factorySettings.data.personas);
  if (projects.data) setProjectHues(projects.data);
  const { scheduler } = useScheduler();
  const [theme, applyTheme] = useShellTheme(factorySettings.data, useQueryClient());
  const serverLanguage = factorySettings.data?.language;
  const [newLanguage, setNewLanguage] = useState<Language>();
  useEffect(() => {
    if (!serverLanguage) return;
    const save = (language: Language) => api('/api/factory/settings', 'PATCH', { language });
    setNewLanguage(syncLanguage(serverLanguage, save) ? serverLanguage : undefined);
  }, [serverLanguage]);
  // Archived projects are on the Projects page alone, and on their own pages.
  const inUse = useMemo(() => projects.data?.filter((p) => !p.archivedAt), [projects.data]);
  const { activeId, selectProject } = useActiveProject(inUse, location);
  // A run of another project than the last one opened belongs to its own.
  const pageProject = usePageProjectId(location);
  const openId = pageProject ?? activeId;
  const [wizardOpen, setWizardOpen] = useState(false);
  // Loaded when it is first asked for, and kept, with what was typed, once it is there.
  const [wizardUsed, setWizardUsed] = useState(false);
  if (wizardOpen && !wizardUsed) setWizardUsed(true);
  const [newTask, setNewTask] = useState<TaskPreset>();
  const [cmdOpen, setCmdOpen] = useState(false);
  const [collapsed, setCollapsed] = useState(() => readStorage(COLLAPSED_STORAGE_KEY) === '1');

  const projectList = useMemo(() => projects.data ?? [], [projects.data]);
  const openRun = useCallback((run: Run) => navigate(runPath(run.id)), [navigate]);
  const shownRuns = useMemo(() => {
    const archived = new Set(projectList.filter((p) => p.archivedAt).map((p) => p.id));
    return archived.size === 0 ? runs : runs?.filter((r) => !archived.has(r.projectId));
  }, [projectList, runs]);
  const attention = useAttention(shownRuns, instanceName);
  const runningCount = useMemo(() => liveRuns(shownRuns ?? []).length, [shownRuns]);
  useEffect(() => onNotificationOpen(navigate), [navigate]);
  useEffect(() => {
    // The pages opened most, once the first one stands.
    const timer = setTimeout(() => {
      for (const load of [loadRunPage, loadTasksPage]) load().catch(() => undefined);
    }, PRELOAD_AFTER_MS);
    return () => clearTimeout(timer);
  }, []);
  useEffect(() => rememberPage(search ? `${location}?${search}` : location), [location, search]);
  const openNewTask = useCallback((preset: TaskPreset = {}) => setNewTask(preset), []);
  // A task needs a project to be in. One asked for before the projects are known waits for them.
  const noProject = inUse?.length === 0;
  useEffect(() => {
    if (!newTask || !noProject) return;
    setNewTask(undefined);
    setWizardOpen(true);
  }, [newTask, noProject]);
  useShellShortcuts({
    setCmdOpen,
    onNewTask: openNewTask,
    onOpenNextAttention: () => {
      const next = attention.items[0];
      if (next) openRun(next);
    },
  });

  // An address from an earlier version goes to where its page is now. The old Overview's sections
  // belong to the open project, so that one waits until it is known.
  const moved = movedPath(location, search, activeId);
  const waitForProject = location === '/' && moved !== null && activeId === undefined && !projects.error;
  if (moved !== null && !waitForProject) return <Redirect to={moved} replace />;
  // A new install explains itself once; the page notes on the server that it was opened.
  const newInstall =
    factorySettings.data?.introSeen === false && projects.data?.length === 0 && runs?.length === 0;
  if (location === '/' && newInstall) return <Redirect to="/welcome" replace />;

  return (
    <NewTaskContext.Provider value={openNewTask}>
      <div className={`app workbench${collapsed ? ' sidebar-collapsed' : ''}`}>
        <a
          className="skip-link"
          href="#content"
          onClick={(e) => {
            // Not an address of its own: Back would lead to it.
            e.preventDefault();
            content.current?.focus();
          }}
        >
          {t('Skip to the page')}
        </a>
        <LiveEvents />
        <Toasts />
        <WorkingNotice />
        <AppSidebar
          instanceName={instanceName}
          collapsed={collapsed}
          onToggleCollapse={() => {
            setCollapsed(!collapsed);
            writeStorage(COLLAPSED_STORAGE_KEY, collapsed ? null : '1');
          }}
          location={location}
          system={system.data}
          updatesAvailable={updates.data?.status.available ?? 0}
          projects={projectList.filter((p) => !p.archivedAt || p.id === pageProject)}
          groups={groups.data ?? []}
          runs={shownRuns ?? []}
          activeProject={projectList.find((p) => p.id === openId)}
          inProjectPage={pageProject !== null}
          needsYou={attention.count}
          running={runningCount}
          onNewTask={() => openNewTask()}
          onOpenCommandPalette={() => setCmdOpen(true)}
        />

        <div className="workbench-main">
          <PhoneProjectNav location={location} projects={projectList} />
          <SystemLine system={system.data} error={system.error} newLanguage={newLanguage} />

          <div className="workbench-stage">
            <main ref={content} id="content" tabIndex={-1} className="content">
              <ErrorBoundary resetKey={location}>
                <Switch>
                  {['/', '/running'].map((path) => (
                    <Route key={path} path={path}>
                      <HomePage
                        running={path === '/running'}
                        runs={shownRuns}
                        runsLoading={runsLoading}
                        runsError={runsError}
                        onRetryRuns={refreshRuns}
                        projects={inUse}
                        groups={groups.data}
                        onOpenRun={openRun}
                        onNewTask={() => openNewTask()}
                        onNewProject={() => setWizardOpen(true)}
                        onSearch={() => setCmdOpen(true)}
                      />
                    </Route>
                  ))}
                  <Route path="/projects">
                    <ProjectsPage
                      projects={projects.data}
                      groups={groups.data}
                      onGroupsChanged={groups.refresh}
                      error={projects.error}
                      onRetry={projects.refresh}
                      runs={runs ?? []}
                      onNewProject={() => setWizardOpen(true)}
                    />
                  </Route>
                  <Route path="/groups/:id">
                    {(p: { id: string }) => {
                      const group = groups.data?.find((g) => g.id === p.id);
                      if (group && projects.data)
                        return (
                          <PageSuspense>
                            <GroupPage
                              key={group.id}
                              group={group}
                              groups={groups.data ?? []}
                              projects={projects.data}
                              runs={runs ?? []}
                              onChanged={groups.refresh}
                              onOpenRun={openRun}
                            />
                          </PageSuspense>
                        );
                      if (groups.error && !groups.data)
                        return (
                          <ViewErrorBanner
                            label={t('Could not load the group')}
                            error={groups.error}
                            onRetry={groups.refresh}
                          />
                        );
                      if (!groups.data || !projects.data) return <PageLoading className="page-fill" />;
                      return (
                        <div className="empty">
                          <p>{t('This group does not exist any more.')}</p>
                          <Link href="/projects">{t('Go to Projects')}</Link>
                        </div>
                      );
                    }}
                  </Route>
                  {PROJECT_ROUTES.map(({ name, page }) => (
                    <Route key={name} path={`/projects/:id/${name}`}>
                      {(p: { id: string }) => (
                        <ProjectGate id={p.id} projects={projects.data} refresh={projects.refresh}>
                          <PageSuspense>{page(p.id)}</PageSuspense>
                        </ProjectGate>
                      )}
                    </Route>
                  ))}
                  <Route path="/settings">
                    <PageSuspense>
                      <SettingsPage theme={theme} onChangeTheme={applyTheme} projects={projects.data} />
                    </PageSuspense>
                  </Route>
                  <Route path="/help">
                    <PageSuspense>
                      <HelpPage projectId={activeId} />
                    </PageSuspense>
                  </Route>
                  <Route path="/welcome">
                    <PageSuspense>
                      <WelcomePage
                        theme={theme}
                        onChangeTheme={applyTheme}
                        onNewProject={() => setWizardOpen(true)}
                      />
                    </PageSuspense>
                  </Route>
                  <Route path="/terminals/:id">
                    {(p) => (
                      <PageSuspense className="term-shell">
                        <TerminalPage id={p.id} />
                      </PageSuspense>
                    )}
                  </Route>
                  <Route path="/runs/:id">
                    {(p) => (
                      <PageSuspense>
                        <RunPage
                          id={p.id}
                          projectName={(id) => projectList.find((project) => project.id === id)?.name}
                        />
                      </PageSuspense>
                    )}
                  </Route>
                  <Route>
                    <div className="empty">
                      <p>{t('Page not found.')}</p>
                      <Link href="/">{t('Go to Home')}</Link>
                    </div>
                  </Route>
                </Switch>
              </ErrorBoundary>
            </main>
          </div>
        </div>
        <PhoneTabBar
          location={location}
          needsYou={attention.count}
          running={runningCount}
          instanceName={instanceName}
        />

        <Assistant
          location={location}
          pageProject={pageProject}
          projects={projectList}
          groups={groups.data ?? []}
        />

        {wizardUsed && (
          <ErrorBoundary resetKey={wizardOpen ? 'open' : 'closed'}>
            <Suspense fallback={wizardOpen && <PageLoading className="wizard-backdrop wizard-loading" />}>
              <ProjectWizard
                open={wizardOpen}
                runnerDown={system.data?.ptyd !== 'connected'}
                onClose={() => setWizardOpen(false)}
                onProjectsChanged={() => void projects.refresh()}
                onCreated={async (project) => {
                  await projects.refresh();
                  selectProject(project.id);
                  navigate(projectPath(project.id));
                }}
              />
            </Suspense>
          </ErrorBoundary>
        )}

        {newTask && inUse && inUse.length > 0 && openId !== undefined && (
          <NewTask
            projects={inUse}
            initialProjectId={openId}
            preset={newTask}
            onClose={() => setNewTask(undefined)}
            onStarted={(run) => {
              setNewTask(undefined);
              if (newTask.onStarted) newTask.onStarted(run);
              else openRun(run);
            }}
            onSaved={(ticket, problem) => {
              setNewTask(undefined);
              if (!problem)
                return toastInfo(
                  ticket.startAt
                    ? t('{key} starts by itself: {time}.', {
                        key: ticket.key,
                        time: clockTime(ticket.startAt),
                      })
                    : ticket.status === 'ready' && ticket.blockedBy.length > 0
                      ? t('{key} starts by itself once {others} is merged.', {
                          key: ticket.key,
                          others: ticket.blockedBy.map(blockerName).join(', '),
                        })
                      : t('Saved {key} to the Backlog.', { key: ticket.key }),
                );
              toastError(t('Saved {key}, but it could not start: {problem}', { key: ticket.key, problem }));
              navigate(taskPath(ticket.projectId, ticket.id));
            }}
          />
        )}

        <CommandPalette
          open={cmdOpen}
          onClose={() => setCmdOpen(false)}
          projects={projectList}
          runs={runs ?? []}
          scheduler={scheduler}
          onOpenRun={openRun}
          onNewTask={() => openNewTask()}
          onNewProject={() => setWizardOpen(true)}
          onLogout={() => void logout()}
        />
      </div>
    </NewTaskContext.Provider>
  );
}
