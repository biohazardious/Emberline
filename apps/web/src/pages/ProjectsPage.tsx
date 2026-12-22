import type { Project, Run } from '@emberline/protocol';
import { Link } from 'wouter';
import { ViewErrorBanner, ViewLoadingState } from '../components/ErrorBoundary';
import '../components/home/home.css';
import { UnfinishedImportNote } from '../components/ImportRecovery';
import { StatusMark } from '../components/RunStatus';
import { PageHeader } from '../components/ui/PageHeader';
import { projectPath } from '../projectPaths';
import { projectRollup, rollupText } from '../projectRollup';
import { t } from '../i18n';

/** Every project with the status its runs give it. */
export function ProjectsPage({
  projects,
  error,
  onRetry,
  runs,
  onNewProject,
}: {
  projects: Project[] | undefined;
  error: unknown;
  onRetry: () => Promise<void>;
  runs: readonly Run[];
  onNewProject: () => void;
}) {
  return (
    <div className="home">
      <PageHeader
        title={t('Projects')}
        actions={
          <button id="add-project" type="button" className="btn btn-sm btn-primary" onClick={onNewProject}>
            {t('Add project')}
          </button>
        }
      />
      {projects?.map((p) => (
        <UnfinishedImportNote key={p.id} project={p} />
      ))}
      {!projects &&
        (error ? (
          <ViewErrorBanner label={t('Could not load projects')} error={error} onRetry={onRetry} />
        ) : (
          <ViewLoadingState label={t('Loading projects…')} />
        ))}
      {projects?.length === 0 && (
        <p className="muted home-quiet">{t('No projects yet. Add one to give its tasks to an agent.')}</p>
      )}
      {projects && projects.length > 0 && (
        <ul className="home-rows">
          {projects.map((p) => {
            const rollup = projectRollup(runs, p.id);
            return (
              <li key={p.id} className="home-row">
                <StatusMark kind={rollup.kind ?? 'done'} />
                <div className="home-row-main">
                  <Link href={projectPath(p.id)} className="home-row-title">
                    {p.name}
                  </Link>
                  <p className="home-row-meta">
                    <span>{rollupText(rollup)}</span>
                    <span className="mono">{p.repoUrl ?? p.path}</span>
                  </p>
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
