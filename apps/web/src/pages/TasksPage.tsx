import { UnfinishedImportNote } from '../components/ImportRecovery';
import { PageFrame } from '../components/ui/PageFrame';
import { useQueryParam } from '../hooks/navigation';
import { useProject } from '../hooks/useProjects';
import { projectPath } from '../projectPaths';
import { BoardPage } from './BoardPage';
import { RoadmapPage } from './RoadmapPage';

/** A project's tasks: the board, and the plan they come from. */
export function TasksPage({ projectId }: { projectId: string }) {
  const { project } = useProject(projectId, 30_000);
  const [view] = useQueryParam('view');
  const plan = view === 'plan';
  return (
    <PageFrame
      title="Tasks"
      context={project?.name}
      activeView={plan ? 'plan' : 'board'}
      views={[
        { id: 'board', label: 'Board', href: projectPath(projectId) },
        { id: 'plan', label: 'Plan', href: projectPath(projectId, 'tasks', { view: 'plan' }) },
      ]}
    >
      {project && <UnfinishedImportNote project={project} />}
      {plan ? <RoadmapPage projectId={projectId} /> : <BoardPage projectId={projectId} />}
    </PageFrame>
  );
}
