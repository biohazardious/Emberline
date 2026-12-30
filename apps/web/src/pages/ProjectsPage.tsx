import type { Project, ProjectGroup, Run } from '@emberline/protocol';
import { FolderGit2, Layers } from 'lucide-react';
import { useState } from 'react';
import { Link, useLocation } from 'wouter';
import { ViewErrorBanner, ViewLoadingState } from '../components/ErrorBoundary';
import '../components/home/home.css';
import { GroupDialog } from '../components/groups/GroupDialog';
import { UnfinishedImportNote } from '../components/ImportRecovery';
import { MissingFolderNote } from '../components/MissingFolder';
import { RestoreProject } from '../components/ProjectArchive';
import { ProjectTile } from '../components/ProjectTile';
import { StatusMark } from '../components/RunStatus';
import { Disclosure } from '../components/ui/Disclosure';
import { EmptyState } from '../components/ui/EmptyState';
import { PageHeader } from '../components/ui/PageHeader';
import { groupOf } from '../hooks/useProjectGroups';
import { groupPath, projectPath } from '../projectPaths';
import { projectRollup, rollupText } from '../projectRollup';
import { dateLocale, t } from '../i18n';

/** The groups first, then every project that is in none, each with the status its runs give it. */
export function ProjectsPage({
  projects,
  groups = [],
  onGroupsChanged,
  error,
  onRetry,
  runs,
  onNewProject,
}: {
  projects: Project[] | undefined;
  groups?: readonly ProjectGroup[];
  onGroupsChanged?: () => Promise<void>;
  error: unknown;
  onRetry: () => Promise<void>;
  runs: readonly Run[];
  onNewProject: () => void;
}) {
  const [, navigate] = useLocation();
  const [making, setMaking] = useState(false);
  const inUse = projects?.filter((p) => !p.archivedAt) ?? [];
  const archived = projects?.filter((p) => p.archivedAt) ?? [];
  const single = inUse.filter((p) => !groupOf(groups, p.id));
  return (
    <div className="home">
      <PageHeader
        title={t('Projects')}
        actions={
          <>
            {(projects?.length ?? 0) > 0 && (
              <button id="new-group" type="button" className="btn btn-sm" onClick={() => setMaking(true)}>
                {t('New group')}
              </button>
            )}
            <button id="add-project" type="button" className="btn btn-sm btn-primary" onClick={onNewProject}>
              {t('Add project')}
            </button>
          </>
        }
      />
      {inUse.map((p) => (
        <UnfinishedImportNote key={p.id} project={p} />
      ))}
      {inUse.map((p) => (
        <MissingFolderNote key={p.id} project={p} />
      ))}
      {!projects &&
        (error ? (
          <ViewErrorBanner label={t('Could not load projects')} error={error} onRetry={onRetry} />
        ) : (
          <ViewLoadingState label={t('Loading projects…')} />
        ))}
      {projects?.length === 0 && (
        <EmptyState icon={FolderGit2} title={t('No projects yet. Add one to give its tasks to an agent.')} />
      )}
      {projects && groups.length > 0 && (
        <section className="home-group" aria-labelledby="projects-groups">
          <h2 id="projects-groups">{t('Groups')}</h2>
          <ul className="home-rows home-card ui-card">
            {groups.map((g) => {
              const count = g.projects.filter((m) => inUse.some((p) => p.id === m.projectId)).length;
              const rollup = projectRollup(runs, ...g.projects.map((p) => p.projectId));
              return (
                <li key={g.id} className="home-row project-row">
                  <span className="project-tile" aria-hidden="true">
                    <Layers className="icon" />
                  </span>
                  <div className="home-row-main">
                    <Link href={groupPath(g.id)} className="home-row-title">
                      {g.name}
                    </Link>
                    <p className="home-row-meta">
                      <span>
                        {count === 1 ? t('{count} project', { count }) : t('{count} projects', { count })}
                      </span>
                      <span>{rollupText(rollup)}</span>
                    </p>
                  </div>
                  {rollup.kind && <StatusMark kind={rollup.kind} />}
                </li>
              );
            })}
          </ul>
        </section>
      )}
      {single.length > 0 && (
        <section className="home-group" aria-label={t('Projects')}>
          {groups.length > 0 && <h2>{t('Not in a group')}</h2>}
          <ul className="home-rows home-card ui-card">
            {single.map((p) => {
              const rollup = projectRollup(runs, p.id);
              return (
                <li key={p.id} className="home-row project-row">
                  <ProjectTile id={p.id} name={p.name} />
                  <div className="home-row-main">
                    <Link href={projectPath(p.id)} className="home-row-title">
                      {p.name}
                    </Link>
                    <p className="home-row-meta">
                      <span>{rollupText(rollup)}</span>
                      <span className="mono">{p.repoUrl ?? p.path}</span>
                    </p>
                  </div>
                  {rollup.kind && <StatusMark kind={rollup.kind} />}
                </li>
              );
            })}
          </ul>
        </section>
      )}
      {archived.length > 0 && (
        <Disclosure
          className="home-group"
          label={t('Archived projects ({count})', { count: archived.length })}
        >
          <ul className="home-rows home-card ui-card">
            {archived.map((p) => (
              <li key={p.id} className="home-row project-row">
                <ProjectTile id={p.id} name={p.name} />
                <div className="home-row-main">
                  <Link href={projectPath(p.id)} className="home-row-title">
                    {p.name}
                  </Link>
                  <p className="home-row-meta">
                    {t('Archived on {date}', {
                      date: new Date(p.archivedAt!).toLocaleDateString(dateLocale, { dateStyle: 'medium' }),
                    })}
                  </p>
                </div>
                <RestoreProject project={p} />
              </li>
            ))}
          </ul>
        </Disclosure>
      )}
      {making && (
        <GroupDialog
          groups={groups}
          projects={projects ?? []}
          onSaved={async (group) => {
            await onGroupsChanged?.();
            navigate(groupPath(group.id));
          }}
          onClose={() => setMaking(false)}
        />
      )}
    </div>
  );
}
