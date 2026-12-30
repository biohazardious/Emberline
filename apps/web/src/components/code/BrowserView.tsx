import type { Project, ProjectStatusSummary } from '@emberline/protocol';
import { Link } from 'wouter';
import { ErrorBoundary, ViewErrorBanner, ViewLoadingState } from '../ErrorBoundary';
import { LiveBrowserStudio } from '../LiveBrowserStudio';
import { HelpHint } from '../ui/HelpHint';
import { PageHeader } from '../ui/PageHeader';
import { useQueryParam } from '../../hooks/navigation';
import { TOLD_MS, useApi } from '../../hooks/useApi';
import '../liveBrowser/live-browser.css';
import { Select } from '../ui/Select';
import { targetLabel } from '../projectStatus/targetLabel';
import { t } from '../../i18n';

export function BrowserView({ projectId }: { projectId: string }) {
  const projectsPoll = useApi<Project[]>('/api/projects', TOLD_MS);
  const statusPoll = useApi<ProjectStatusSummary>(`/api/projects/${projectId}/status`, 5_000);
  // A run's page opens the browser on that run's own worktree.
  const [target, setTarget] = useQueryParam('target');

  const project = (projectsPoll.data ?? []).find((p) => p.id === projectId);
  const targets = statusPoll.data?.targets ?? [];
  const targetId = targets.some((t) => t.id === target) ? (target as string) : 'main';

  if (projectsPoll.error && !projectsPoll.data) {
    return (
      <div className="page-fill live-browser-page">
        <ViewErrorBanner
          label={t('Could not load project')}
          error={projectsPoll.error}
          onRetry={projectsPoll.refresh}
        />
      </div>
    );
  }

  if (projectsPoll.loading && !project) {
    return (
      <div className="page-fill live-browser-page">
        <ViewLoadingState label={t('Loading the browser…')} />
      </div>
    );
  }

  if (!project) {
    return (
      <div className="page-fill live-browser-page">
        <div className="empty">
          <p>{t('Project not found.')}</p>
          <Link href="/projects" className="btn btn-sm">
            {t('See all projects')}
          </Link>
        </div>
      </div>
    );
  }

  return (
    <div className="page-fill live-browser-page">
      <PageHeader
        title={t('Browser')}
        meta={
          <>
            <HelpHint topic={t('live browser')}>
              {t(
                'Shared runner Chromium over CDP (1280×720 at http://127.0.0.1:9222) and Playwright MCP. Click the viewport to send mouse clicks, or open More for playtest, QA checks, device sizes, and console logs.',
              )}
            </HelpHint>
          </>
        }
        subtitle={t('A Chromium in the runner that agents and you share')}
        actions={
          targets.length > 1 ? (
            <Select
              className="input live-browser-target-select"
              aria-label={t('Show the app of')}
              value={targetId}
              onChange={(chosen) => setTarget(chosen)}
            >
              {targets.map((target) => (
                <option key={target.id} value={target.id}>
                  {targetLabel(target)}
                </option>
              ))}
            </Select>
          ) : undefined
        }
      />

      {Boolean(statusPoll.error && !statusPoll.data) && (
        <ViewErrorBanner
          compact
          label={t('Could not load browser targets')}
          error={statusPoll.error}
          onRetry={statusPoll.refresh}
        />
      )}

      <ErrorBoundary resetKey={`${project.id}:${targetId}`}>
        <LiveBrowserStudio project={project} targetId={targetId} />
      </ErrorBoundary>
    </div>
  );
}
