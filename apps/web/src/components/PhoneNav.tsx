import type { Project } from '@emberline/protocol';
import { FolderGit2, House, Settings } from 'lucide-react';
import { Link } from 'wouter';
import { PROJECT_PAGES, projectIdFromPath, projectPath } from '../projectPaths';
import { NeedsYouCount } from './AppSidebar';

/** The sidebar's three destinations as a bar at the bottom of a phone screen. */
export function PhoneTabBar({ location, needsYou }: { location: string; needsYou: number }) {
  const current = (on: boolean) => (on ? 'page' : undefined);
  return (
    <nav className="phone-tabs" aria-label="Main">
      <Link href="/" aria-current={current(location === '/')}>
        <House className="icon" aria-hidden />
        <span>
          Home <NeedsYouCount count={needsYou} />
        </span>
      </Link>
      <Link href="/projects" aria-current={current(location.startsWith('/projects'))}>
        <FolderGit2 className="icon" aria-hidden />
        Projects
      </Link>
      <Link href="/settings" aria-current={current(location === '/settings')}>
        <Settings className="icon" aria-hidden />
        Settings
      </Link>
    </nav>
  );
}

/** The open project's pages, above the page on a phone, where there is no sidebar to hold them. */
export function PhoneProjectNav({ location, projects }: { location: string; projects: readonly Project[] }) {
  const project = projects.find((p) => p.id === projectIdFromPath(location));
  if (!project) return null;
  return (
    <nav className="phone-project" aria-label={project.name}>
      {PROJECT_PAGES.map((page) => {
        const href = projectPath(project.id, page.id);
        return (
          <Link key={page.id} href={href} aria-current={location === href ? 'page' : undefined}>
            {page.id === 'settings' ? 'Settings' : page.label}
          </Link>
        );
      })}
    </nav>
  );
}
