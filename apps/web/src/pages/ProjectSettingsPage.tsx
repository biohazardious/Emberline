import type { Project } from '@emberline/protocol';
import { Link } from 'wouter';
import { ViewErrorBanner, ViewLoadingState } from '../components/ErrorBoundary';
import { ProjectSettingsPanel } from '../components/ProjectSettingsPanel';
import '../components/project-settings-ux.css';
import { PageHeader } from '../components/ui/PageHeader';
import { useApi } from '../hooks/useApi';
import { t } from '../i18n';

export function ProjectSettingsPage({ projectId }: { projectId: string }) {
  const projects = useApi<Project[]>('/api/projects', 10_000);
  const project = projects.data?.find((p) => p.id === projectId);
  return (
    <div className="page-fill project-settings-page">
      <PageHeader
        title={t('Project settings')}
        meta={project && <span className="muted">{project.name}</span>}
      />
      {Boolean(projects.error && !projects.data) && (
        <ViewErrorBanner
          label={t('Could not load project settings')}
          error={projects.error}
          onRetry={projects.refresh}
        />
      )}
      {projects.loading && !projects.data && !projects.error ? (
        <ViewLoadingState label={t('Loading project settings…')} />
      ) : project ? (
        <ProjectSettingsPanel project={project} />
      ) : !projects.error ? (
        <div className="empty">
          <p>{t('No such project.')}</p>
          <Link href="/projects" className="btn btn-sm">
            {t('See all projects')}
          </Link>
        </div>
      ) : null}
    </div>
  );
}
