import {
  type Project,
  type ProjectGroup,
  RUN_STATUS_LABELS,
  type Run,
  type SystemStatus,
} from '@emberline/protocol';
import {
  Activity,
  ChevronDown,
  ChevronRight,
  ChevronsLeft,
  ChevronsRight,
  CircleHelp,
  FileCode,
  GitBranch,
  ScanSearch,
  House,
  Layers,
  type LucideIcon,
  Plus,
  Search,
  Settings,
  CircleArrowUp,
  SlidersHorizontal,
  SquareKanban,
} from 'lucide-react';
import { type ReactNode, useState } from 'react';
import { Link, useSearch } from 'wouter';
import { groupOf } from '../hooks/useProjectGroups';
import {
  groupPath,
  pageInside,
  PROJECT_PAGES,
  type ProjectPage,
  projectIdFromPath,
  projectPath,
  switchProjectPath,
} from '../projectPaths';
import { projectRollup } from '../projectRollup';
import { BrandLogo } from './BrandLogo';
import { helpPath, helpTopicFor } from './help/topics';
import { InstanceBadge } from './InstanceBadge';
import { ProjectTile } from './ProjectTile';
import { StatusMark } from './RunStatus';
import { readStorage, writeStorage } from './sidebar/shellHelpers';
import './sidebar/sidebar.css';
import { t } from '../i18n';

const PAGE_ICONS: Record<ProjectPage, LucideIcon> = {
  tasks: SquareKanban,
  code: FileCode,
  analysis: ScanSearch,
  git: GitBranch,
  settings: SlidersHorizontal,
};

const FOLDED_STORAGE_KEY = 'emberline.foldedGroups';

/** The one count of what waits for a person, beside Home. */
export function NeedsYouCount({ count }: { count: number }) {
  if (count === 0) return null;
  return (
    <span className="nav-count">
      {count}
      <span className="sr-only"> {count === 1 ? t('needs you') : t('need you')}</span>
    </span>
  );
}

export function RunningCount({ count }: { count: number }) {
  return count === 0 ? null : <span className="nav-count nav-count-quiet">{count}</span>;
}

function NavLink({
  href,
  label,
  icon,
  current,
  sub,
  children,
}: {
  href: string;
  label: string;
  icon: ReactNode;
  current: boolean;
  sub?: boolean;
  children?: ReactNode;
}) {
  return (
    <Link
      href={href}
      className={`nav-item${sub ? ' nav-sub' : ''}`}
      aria-current={current ? 'page' : undefined}
      title={label}
    >
      <span className="nav-icon">{icon}</span>
      <span className="nav-label">{label}</span>
      {children}
    </Link>
  );
}

/** The app's one navigation: Home, what is running, the projects with the open one's pages, Settings. */
export function AppSidebar({
  collapsed,
  onToggleCollapse,
  location,
  system,
  updatesAvailable,
  projects,
  groups = [],
  runs,
  activeProject,
  inProjectPage = true,
  needsYou,
  running,
  onNewTask,
  onOpenCommandPalette,
  instanceName,
}: {
  collapsed: boolean;
  onToggleCollapse: () => void;
  location: string;
  system: SystemStatus | undefined;
  updatesAvailable: number;
  projects: readonly Project[];
  groups?: readonly ProjectGroup[];
  runs: readonly Run[];
  activeProject: Project | undefined;
  /** Whether the page is the project's own; a terminal of an update belongs to none. */
  inProjectPage?: boolean;
  needsYou: number;
  running: number;
  onNewTask: () => void;
  onOpenCommandPalette: () => void;
  instanceName?: string;
}) {
  const [folded, setFolded] = useState(() => (readStorage(FOLDED_STORAGE_KEY) ?? '').split(' '));
  const toggleFold = (id: string) => {
    const next = folded.includes(id) ? folded.filter((x) => x !== id) : [...folded, id];
    setFolded(next);
    writeStorage(FOLDED_STORAGE_KEY, next.join(' ').trim() || null);
  };
  const search = useSearch();
  const inProject = projectIdFromPath(location);
  const collapseLabel = collapsed ? t('Expand sidebar') : t('Collapse sidebar');
  const updatesLabel =
    updatesAvailable === 1
      ? t('{updatesAvailable} update available', { updatesAvailable })
      : t('{updatesAvailable} updates available', { updatesAvailable });

  const projectItem = (p: Project) => {
    const { kind } = projectRollup(runs, p.id);
    const open = p.id === activeProject?.id;
    return (
      <div key={p.id} className="sidebar-group" role="group" aria-label={p.name}>
        <NavLink
          // Another project opens on the page you are on; the open one goes to its tasks.
          href={(p.id !== inProject && switchProjectPath(location, p.id)) || projectPath(p.id)}
          label={p.name}
          icon={<ProjectTile id={p.id} name={p.name} />}
          current={false}
        >
          {kind && <StatusMark kind={kind} />}
          <span className="sr-only">{kind ? t(RUN_STATUS_LABELS[kind]) : t('Nothing open')}</span>
        </NavLink>
        {open && (
          <div className="sidebar-group sidebar-pages">
            {PROJECT_PAGES.map((page) => {
              const Icon = PAGE_ICONS[page.id];
              return (
                <NavLink
                  key={page.id}
                  sub
                  href={projectPath(p.id, page.id)}
                  label={page.label}
                  icon={<Icon className="icon" aria-hidden />}
                  current={
                    location === projectPath(p.id, page.id) ||
                    (inProjectPage && pageInside(location) === page.id)
                  }
                />
              );
            })}
          </div>
        )}
      </div>
    );
  };

  return (
    <nav id="workspace-sidebar" className="sidebar" aria-label={t('Main')}>
      <div className="sidebar-top">
        <span className="brand">
          <BrandLogo size={24} />
          <span className="brand-name">{t('Emberline')}</span>
          <InstanceBadge name={instanceName} />
          {system?.version && !instanceName && (
            <span className="brand-version" title={`v${system.version}`}>
              v{system.version}
            </span>
          )}
        </span>
        <button
          type="button"
          className="icon-btn sidebar-collapse-btn"
          aria-label={collapseLabel}
          title={collapseLabel}
          onClick={onToggleCollapse}
        >
          {collapsed ? (
            <ChevronsRight className="icon" aria-hidden />
          ) : (
            <ChevronsLeft className="icon" aria-hidden />
          )}
        </button>
      </div>

      <div className="sidebar-actions">
        <button
          id="new-task"
          type="button"
          className="btn btn-primary"
          title={t('New task (N)')}
          aria-label={t('New task')}
          onClick={onNewTask}
        >
          <Plus className="icon" aria-hidden />
          <span className="nav-label">{t('New task')}</span>
        </button>
        <button
          id="cmd-trigger"
          type="button"
          className="btn sidebar-search"
          title={t('Search')}
          aria-label={t('Search')}
          aria-keyshortcuts="Control+K"
          onClick={onOpenCommandPalette}
        >
          <Search className="icon" aria-hidden />
          <span className="nav-label">{t('Search')}</span>
          <kbd aria-hidden="true">{t('Ctrl K')}</kbd>
        </button>
      </div>

      <div className="sidebar-group">
        <NavLink
          href="/"
          label={t('Home')}
          icon={<House className="icon" aria-hidden />}
          current={location === '/'}
        >
          <NeedsYouCount count={needsYou} />
        </NavLink>
        <NavLink
          href="/running"
          label={t('Running')}
          icon={<Activity className="icon" aria-hidden />}
          current={location === '/running'}
        >
          <RunningCount count={running} />
        </NavLink>
      </div>

      <div className="sidebar-group">
        <Link
          href="/projects"
          className="nav-item nav-heading"
          aria-current={location === '/projects' ? 'page' : undefined}
        >
          {t('Projects')}
        </Link>
        {groups.map((g) => {
          const { kind } = projectRollup(runs, ...g.projects.map((p) => p.projectId));
          const isFolded = folded.includes(g.id);
          const inside = projects.filter((p) => g.projects.some((m) => m.projectId === p.id));
          // The open project keeps its pages in sight.
          const shown = isFolded ? inside.filter((p) => p.id === activeProject?.id) : inside;
          const toggleLabel = isFolded
            ? t('Show the projects of {name}', { name: g.name })
            : t('Hide the projects of {name}', { name: g.name });
          return (
            <div key={g.id} className="sidebar-group" role="group" aria-label={g.name}>
              <div className="nav-fold-row">
                <button
                  type="button"
                  className="icon-btn nav-fold"
                  aria-expanded={!isFolded}
                  aria-label={toggleLabel}
                  title={toggleLabel}
                  onClick={() => toggleFold(g.id)}
                >
                  {isFolded ? (
                    <ChevronRight className="icon" aria-hidden />
                  ) : (
                    <ChevronDown className="icon" aria-hidden />
                  )}
                </button>
                <NavLink
                  href={groupPath(g.id)}
                  label={g.name}
                  icon={<Layers className="icon" aria-hidden />}
                  current={location === groupPath(g.id)}
                >
                  {isFolded && <span className="nav-size muted">{g.projects.length}</span>}
                  {kind && <StatusMark kind={kind} />}
                  <span className="sr-only">{kind ? t(RUN_STATUS_LABELS[kind]) : t('Nothing open')}</span>
                </NavLink>
              </div>
              {shown.length > 0 && (
                <div className="sidebar-group sidebar-pages">{shown.map(projectItem)}</div>
              )}
            </div>
          );
        })}
        {projects.filter((p) => !groupOf(groups, p.id)).map(projectItem)}
      </div>

      <div className="sidebar-group sidebar-end">
        {updatesAvailable > 0 && (
          <NavLink
            href="/settings?tab=general&setting=Updates"
            label={updatesLabel}
            icon={<CircleArrowUp className="icon" aria-hidden />}
            current={false}
          />
        )}
        {/* The assistant's button on a page that needs its lower edge. */}
        <div id="assistant-side" />
        <NavLink
          href={helpPath(helpTopicFor(location, search))}
          label={t('Help')}
          icon={<CircleHelp className="icon" aria-hidden />}
          current={location === '/help'}
        />
        <NavLink
          href="/settings"
          label={t('Settings')}
          icon={<Settings className="icon" aria-hidden />}
          current={location === '/settings'}
        />
      </div>
    </nav>
  );
}
