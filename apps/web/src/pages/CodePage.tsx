import { lazy, Suspense } from 'react';
import { ProjectShells } from '../components/ProjectShells';
import { ProjectWorkspaceView } from '../components/projectStatus/ProjectWorkspaceView';
import { PageFrame } from '../components/ui/PageFrame';
import { useQueryParam } from '../hooks/navigation';
import { useProject } from '../hooks/useProjects';
import { projectPath } from '../projectPaths';

const CodeExplorerPage = lazy(() =>
  import('./CodeExplorerPage').then((m) => ({ default: m.CodeExplorerPage })),
);
const BuildOutputsPage = lazy(() =>
  import('./BuildOutputsPage').then((m) => ({ default: m.BuildOutputsPage })),
);
const LiveBrowserPage = lazy(() => import('./LiveBrowserPage').then((m) => ({ default: m.LiveBrowserPage })));

const CODE_VIEWS = [
  { id: 'files', label: 'Files' },
  { id: 'preview', label: 'Preview' },
  { id: 'builds', label: 'Builds' },
  { id: 'browser', label: 'Browser' },
  { id: 'worktrees', label: 'Worktrees' },
  { id: 'shells', label: 'Shells' },
] as const;
type CodeView = (typeof CODE_VIEWS)[number]['id'];

/** A project's code: its files, what it builds and shows, and the places agents work in. */
export function CodePage({ projectId }: { projectId: string }) {
  const { project } = useProject(projectId, 30_000);
  const [param] = useQueryParam('view');
  const view: CodeView = CODE_VIEWS.find((v) => v.id === param)?.id ?? 'files';
  return (
    <PageFrame
      title="Code"
      context={project?.name}
      activeView={view}
      views={CODE_VIEWS.map((v) => ({
        ...v,
        href: projectPath(projectId, 'code', { view: v.id === 'files' ? null : v.id }),
      }))}
    >
      <Suspense fallback={<div aria-busy="true" />}>
        {view === 'files' && <CodeExplorerPage projectId={projectId} />}
        {view === 'builds' && <BuildOutputsPage projectId={projectId} />}
        {view === 'browser' && <LiveBrowserPage projectId={projectId} />}
        {project && (view === 'preview' || view === 'worktrees') && (
          <ProjectWorkspaceView project={project} view={view} />
        )}
        {view === 'shells' && <ProjectShells projectId={projectId} />}
      </Suspense>
    </PageFrame>
  );
}
