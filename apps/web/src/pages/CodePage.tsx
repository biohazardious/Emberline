import { lazy, Suspense } from 'react';
import { PageLoading } from '../components/ErrorBoundary';
import { ProjectShells } from '../components/ProjectShells';
import { ProjectWorkspaceView } from '../components/projectStatus/ProjectWorkspaceView';
import { PageFrame } from '../components/ui/PageFrame';
import { useQueryParam } from '../hooks/navigation';
import { useProject } from '../hooks/useProjects';
import { projectPath } from '../projectPaths';
import { t } from '../i18n';

const CodeExplorerPage = lazy(() =>
  import('./CodeExplorerPage').then((m) => ({ default: m.CodeExplorerPage })),
);
const BuildsView = lazy(() =>
  import('../components/code/BuildsView').then((m) => ({ default: m.BuildsView })),
);
const BrowserView = lazy(() =>
  import('../components/code/BrowserView').then((m) => ({ default: m.BrowserView })),
);

const CODE_VIEWS = [
  { id: 'files', label: t('Files') },
  { id: 'preview', label: t('Preview') },
  { id: 'builds', label: t('Builds') },
  { id: 'browser', label: t('Browser') },
  { id: 'worktrees', label: t('Worktrees') },
  { id: 'shells', label: t('Shells') },
] as const;
type CodeView = (typeof CODE_VIEWS)[number]['id'];

/** A project's code: its files, what it builds and shows, and the places agents work in. */
export function CodePage({ projectId }: { projectId: string }) {
  const { project } = useProject(projectId, 30_000);
  const [param] = useQueryParam('view');
  const view: CodeView = CODE_VIEWS.find((v) => v.id === param)?.id ?? 'files';
  return (
    <PageFrame
      title={t('Code')}
      context={project?.name}
      activeView={view}
      views={CODE_VIEWS.map((v) => ({
        ...v,
        href: projectPath(projectId, 'code', { view: v.id === 'files' ? null : v.id }),
      }))}
    >
      <Suspense fallback={<PageLoading />}>
        {view === 'files' && <CodeExplorerPage projectId={projectId} />}
        {view === 'builds' && <BuildsView projectId={projectId} />}
        {view === 'browser' && <BrowserView projectId={projectId} />}
        {project && (view === 'preview' || view === 'worktrees') && (
          <ProjectWorkspaceView project={project} view={view} />
        )}
        {view === 'shells' && <ProjectShells projectId={projectId} />}
      </Suspense>
    </PageFrame>
  );
}
