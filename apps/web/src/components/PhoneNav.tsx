import type { Project } from '@emberline/protocol';
import { Activity, FolderGit2, House, Settings } from 'lucide-react';
import { Link } from 'wouter';
import { usePageProjectId } from '../hooks/pageProject';
import { pageInside, PROJECT_PAGES, projectPath } from '../projectPaths';
import { NeedsYouCount, RunningCount } from './AppSidebar';
import { InstanceBadge } from './InstanceBadge';
import { t } from '../i18n';

/** The sidebar's four destinations as a bar at the bottom of a phone screen. */
export function PhoneTabBar({
  location,
  needsYou,
  running,
  instanceName,
}: {
  location: string;
  needsYou: number;
  running: number;
  instanceName?: string;
}) {
  const current = (on: boolean) => (on ? 'page' : undefined);
  return (
    <nav className="phone-tabs" aria-label={t('Main')}>
      <InstanceBadge name={instanceName} />
      <Link href="/" aria-current={current(location === '/')}>
        <House className="icon" aria-hidden />
        <span>
          {t('Home')} <NeedsYouCount count={needsYou} />
        </span>
      </Link>
      <Link href="/running" aria-current={current(location === '/running')}>
        <Activity className="icon" aria-hidden />
        <span>
          {t('Running')} <RunningCount count={running} />
        </span>
      </Link>
      <Link href="/projects" aria-current={current(/^\/(projects|groups|runs)(\/|$)/.test(location))}>
        <FolderGit2 className="icon" aria-hidden />
        {t('Projects')}
      </Link>
      <Link href="/settings" aria-current={current(location === '/settings' || location === '/help')}>
        <Settings className="icon" aria-hidden />
        {t('Settings')}
      </Link>
    </nav>
  );
}

/** The project's pages, above everything that belongs to it on a phone, where there is no sidebar. */
export function PhoneProjectNav({ location, projects }: { location: string; projects: readonly Project[] }) {
  const projectId = usePageProjectId(location);
  const project = projects.find((p) => p.id === projectId);
  if (!project)
    return /^\/terminals\//.test(location) ? (
      <div className="phone-project phone-project-none">
        <span id="assistant-bar" />
      </div>
    ) : null;
  const inside = pageInside(location);
  return (
    <nav className="phone-project" aria-label={project.name}>
      {PROJECT_PAGES.map((page) => {
        const href = projectPath(project.id, page.id);
        return (
          <Link
            key={page.id}
            href={href}
            aria-current={location === href ? 'page' : page.id === inside ? 'true' : undefined}
          >
            {page.id === 'settings' ? t('Project') : page.label}
          </Link>
        );
      })}
      {/* The assistant's button on a page that needs its lower edge. */}
      <span id="assistant-bar" />
    </nav>
  );
}
