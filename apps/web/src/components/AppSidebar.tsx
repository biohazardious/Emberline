import { type Project, RUN_STATUS_LABELS, type Run, type SystemStatus } from '@emberline/protocol';
import {
  Activity,
  ChevronsLeft,
  ChevronsRight,
  FileCode,
  GitBranch,
  House,
  type LucideIcon,
  Plus,
  Search,
  Settings,
  SlidersHorizontal,
  SquareKanban,
} from 'lucide-react';
import type { ReactNode } from 'react';
import { Link } from 'wouter';
import {
  pageInside,
  PROJECT_PAGES,
  type ProjectPage,
  projectIdFromPath,
  projectPath,
  switchProjectPath,
} from '../projectPaths';
import { projectRollup } from '../projectRollup';
import { BrandLogo } from './BrandLogo';
import { InstanceBadge } from './InstanceBadge';
import { ProjectTile } from './ProjectTile';
import { StatusMark } from './RunStatus';
import './sidebar/sidebar.css';
import { t } from '../i18n';

const PAGE_ICONS: Record<ProjectPage, LucideIcon> = {
  tasks: SquareKanban,
  code: FileCode,
  git: GitBranch,
  settings: SlidersHorizontal,
};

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
  runs,
  activeProject,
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
  runs: readonly Run[];
  activeProject: Project | undefined;
  needsYou: number;
  running: number;
  onNewTask: () => void;
  onOpenCommandPalette: () => void;
  instanceName?: string;
}) {
  const inProject = projectIdFromPath(location);
  const collapseLabel = collapsed ? t('Expand sidebar') : t('Collapse sidebar');
  const updatesLabel =
    updatesAvailable === 1
      ? t('{updatesAvailable} update available', { updatesAvailable })
      : t('{updatesAvailable} updates available', { updatesAvailable });

  return (
    <nav id="workspace-sidebar" className="sidebar" aria-label={t('Main')}>
      <div className="sidebar-top">
        <span className="brand">
          <BrandLogo size={24} />
          <span className="brand-name">{t('Emberline')}</span>
          <InstanceBadge name={instanceName} />
          {system?.version && (
            <span className="brand-version" title={`v${system.version}`}>
              v{system.version}
            </span>
          )}
        </span>
        {updatesAvailable > 0 && (
          <Link
            href="/settings?tab=general&setting=Updates"
            className="update-dot"
            aria-label={updatesLabel}
            title={updatesLabel}
          />
        )}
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
        {projects.map((p) => {
          const { kind } = projectRollup(runs, p.id);
          const open = p.id === activeProject?.id;
          return (
            <div key={p.id} className="sidebar-group" role="group" aria-label={p.name}>
              <NavLink
                // Another project opens on the page you are on; the open one goes to its tasks.
                href={(p.id !== inProject && switchProjectPath(location, p.id)) || projectPath(p.id)}
                label={p.name}
                icon={<ProjectTile name={p.name} />}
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
                        current={location === projectPath(p.id, page.id) || pageInside(location) === page.id}
                      />
                    );
                  })}
                </div>
              )}
            </div>
          );
        })}
      </div>

      <div className="sidebar-group sidebar-end">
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
