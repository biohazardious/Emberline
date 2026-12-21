import type { FactorySettings, Project, Run, SystemStatus, UpdatesResponse } from '@emberline/protocol';
import { useQueryClient } from '@tanstack/react-query';
import { lazy, type ReactNode, Suspense, useCallback, useEffect, useMemo, useState } from 'react';
import { Link, Redirect, Route, Switch, useLocation, useSearch } from 'wouter';
import { AuthGate, useAuth } from './auth';
import { AppSidebar } from './components/AppSidebar';
import { CommandPalette } from './components/CommandPalette';
import { ErrorBoundary } from './components/ErrorBoundary';
import { NewTaskDialog } from './components/NewTaskDialog';
import { PhoneProjectNav, PhoneTabBar } from './components/PhoneNav';
import { RunInspector } from './components/RunInspector';
import { useShellShortcuts, useShellTheme } from './components/sidebar/shellHelpers';
import { SystemLine } from './components/SystemLine';
import { ProjectWizard } from './components/wizard/WizardShell';
import { setPresenceRun } from './hooks/eventHub';
import { LiveEvents, useRuns, useScheduler } from './hooks/liveData';
import { useTrackPageViews } from './hooks/navigation';
import { useActiveProject } from './hooks/useActiveProject';
import { useApi } from './hooks/useApi';
import { useAttention } from './hooks/useAttention';
import { useModelCatalog } from './modelCatalog';
import { HomePage } from './pages/HomePage';
import { ProjectsPage } from './pages/ProjectsPage';
import { movedPath, projectPath, taskPath } from './projectPaths';
import { Toasts } from './toast';

const TerminalPage = lazy(() => import('./pages/TerminalPage').then((m) => ({ default: m.TerminalPage })));
const TasksPage = lazy(() => import('./pages/TasksPage').then((m) => ({ default: m.TasksPage })));
const ReviewPage = lazy(() => import('./pages/ReviewPage').then((m) => ({ default: m.ReviewPage })));
const GitPage = lazy(() => import('./pages/GitPage').then((m) => ({ default: m.GitPage })));
const CodePage = lazy(() => import('./pages/CodePage').then((m) => ({ default: m.CodePage })));
const ProjectSettingsPage = lazy(() =>
  import('./pages/ProjectSettingsPage').then((m) => ({ default: m.ProjectSettingsPage })),
);
const SettingsPage = lazy(() => import('./pages/SettingsPage').then((m) => ({ default: m.SettingsPage })));

function PageSuspense({ className = 'board-page', children }: { className?: string; children: ReactNode }) {
  return <Suspense fallback={<div className={className} aria-busy="true" />}>{children}</Suspense>;
}

/** The pages of a project, each at `/projects/<id>/<name>`. */
const PROJECT_ROUTES: { name: string; page: (id: string) => ReactNode }[] = [
  { name: 'tasks', page: (id) => <TasksPage key={id} projectId={id} /> },
  { name: 'code', page: (id) => <CodePage key={id} projectId={id} /> },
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
  const { logout } = useAuth();
  const [location, navigate] = useLocation();
  const search = useSearch();
  useTrackPageViews();
  const system = useApi<SystemStatus>('/api/system', 5_000);
  const updates = useApi<UpdatesResponse>('/api/updates', 5 * 60_000);
  const projects = useApi<Project[]>('/api/projects', 10_000);
  const factorySettings = useApi<FactorySettings>('/api/factory/settings', 15_000);
  const { runs, loading: runsLoading, error: runsError, refresh: refreshRuns } = useRuns();
  useModelCatalog();
  const { scheduler } = useScheduler();
  const [theme, applyTheme] = useShellTheme(factorySettings.data, useQueryClient());
  const { activeId, selectProject } = useActiveProject(projects.data, location);
  const [wizardOpen, setWizardOpen] = useState(false);
  const [newTaskOpen, setNewTaskOpen] = useState(false);
  const [cmdOpen, setCmdOpen] = useState(false);
  const [inspectRunId, setInspectRunId] = useState<string>();
  const [collapsed, setCollapsed] = useState(false);

  const projectList = useMemo(() => projects.data ?? [], [projects.data]);
  const inspectedRun = useMemo(() => (runs ?? []).find((r) => r.id === inspectRunId), [runs, inspectRunId]);
  const openRun = useCallback((run: Run) => setInspectRunId(run.id), []);
  const attention = useAttention(runs, openRun);
  useEffect(() => {
    setPresenceRun(inspectRunId ?? null, 'inspector');
  }, [inspectRunId]);
  useShellShortcuts({
    setCmdOpen,
    onOpenNextAttention: () => {
      const next = attention.items[0];
      if (next) openRun(next);
    },
  });

  // A task needs a project to be in.
  const newTask = () => (projectList.length === 0 ? setWizardOpen(true) : setNewTaskOpen(true));

  // An address from an earlier version goes to where its page is now. The old Overview's sections
  // belong to the open project, so that one waits until it is known.
  const moved = movedPath(location, search, activeId);
  const waitForProject = location === '/' && moved !== null && activeId === undefined && !projects.error;
  if (moved !== null && !waitForProject) return <Redirect to={moved} replace />;

  return (
    <div className={`app workbench${collapsed ? ' sidebar-collapsed' : ''}`}>
      <LiveEvents />
      <Toasts />
      <AppSidebar
        collapsed={collapsed}
        onToggleCollapse={() => setCollapsed((c) => !c)}
        location={location}
        system={system.data}
        updatesAvailable={updates.data?.status.available ?? 0}
        projects={projectList}
        runs={runs ?? []}
        activeProject={projectList.find((p) => p.id === activeId)}
        needsYou={attention.count}
        onNewTask={newTask}
        onOpenCommandPalette={() => setCmdOpen(true)}
      />

      <div className="workbench-main">
        <PhoneProjectNav location={location} projects={projectList} />
        <SystemLine system={system.data} />

        <div className="workbench-stage">
          <main className="content">
            <ErrorBoundary resetKey={location}>
              <Switch>
                <Route path="/">
                  <HomePage
                    runs={runs}
                    runsLoading={runsLoading}
                    runsError={runsError}
                    onRetryRuns={refreshRuns}
                    projects={projects.data}
                    onOpenRun={setInspectRunId}
                    onNewTask={newTask}
                    onNewProject={() => setWizardOpen(true)}
                    onSearch={() => setCmdOpen(true)}
                  />
                </Route>
                <Route path="/projects">
                  <ProjectsPage
                    projects={projects.data}
                    error={projects.error}
                    onRetry={projects.refresh}
                    runs={runs ?? []}
                    onNewProject={() => setWizardOpen(true)}
                  />
                </Route>
                {PROJECT_ROUTES.map(({ name, page }) => (
                  <Route key={name} path={`/projects/:id/${name}`}>
                    {(p: { id: string }) => <PageSuspense>{page(p.id)}</PageSuspense>}
                  </Route>
                ))}
                <Route path="/settings">
                  <PageSuspense>
                    <SettingsPage theme={theme} onChangeTheme={applyTheme} projects={projects.data} />
                  </PageSuspense>
                </Route>
                <Route path="/terminals/:id">
                  {(p) => (
                    <PageSuspense className="term-shell">
                      <TerminalPage id={p.id} />
                    </PageSuspense>
                  )}
                </Route>
                <Route path="/runs/:id/review">
                  {(p) => (
                    <PageSuspense>
                      <ReviewPage key={p.id} id={p.id} onInspectRun={setInspectRunId} />
                    </PageSuspense>
                  )}
                </Route>
                <Route>
                  <div className="empty">
                    <p>Page not found.</p>
                    <Link href="/">Go to Home</Link>
                  </div>
                </Route>
              </Switch>
            </ErrorBoundary>
          </main>

          {inspectedRun && (
            <ErrorBoundary resetKey={inspectedRun.id} compact title="Run inspector error">
              <RunInspector
                key={inspectedRun.id}
                run={inspectedRun}
                projectName={projectList.find((p) => p.id === inspectedRun.projectId)?.name}
                onClose={() => setInspectRunId(undefined)}
              />
            </ErrorBoundary>
          )}
        </div>
      </div>
      <PhoneTabBar location={location} needsYou={attention.count} />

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

      {newTaskOpen && (
        <NewTaskDialog
          projects={projectList}
          initialProjectId={activeId}
          onClose={() => setNewTaskOpen(false)}
          onCreated={(projectId, ticketId) => {
            setNewTaskOpen(false);
            navigate(taskPath(projectId, ticketId));
          }}
          onRunStarted={(run) => {
            setNewTaskOpen(false);
            openRun(run);
          }}
        />
      )}

      <CommandPalette
        open={cmdOpen}
        onClose={() => setCmdOpen(false)}
        projects={projectList}
        runs={runs ?? []}
        scheduler={scheduler}
        onNewTask={newTask}
        onNewProject={() => setWizardOpen(true)}
        onInspectRun={setInspectRunId}
        onLogout={() => void logout()}
      />
    </div>
  );
}
