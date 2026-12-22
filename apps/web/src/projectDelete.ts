/** The two ways to remove a project, and what each does to its folder. */
import type { Project } from '@emberline/protocol';
import { t } from './i18n';

export interface ProjectDeleteChoice {
  label: string;
  /** The DELETE request; `deleteFiles` is always explicit. */
  url: string;
  description: string;
}

export function projectDeleteChoices(project: Pick<Project, 'id' | 'path' | 'importSource'>): {
  keep: ProjectDeleteChoice;
  purge: ProjectDeleteChoice;
} {
  const base = `/api/projects/${encodeURIComponent(project.id)}`;
  return {
    keep: {
      label: t('Remove from Emberline'),
      url: `${base}?deleteFiles=0`,
      description: t(
        'Stops its runs and removes its tickets, run worktrees and archived build outputs (pinned ones included). The folder {path} stays as it is.',
        { path: project.path },
      ),
    },
    purge: {
      label: t('Remove and delete files'),
      url: `${base}?deleteFiles=1`,
      description:
        project.importSource === 'folder'
          ? t(
              'The same, and this deletes your repository folder {path}, with anything in it that is not pushed.',
              { path: project.path },
            )
          : t('The same, and this deletes the workspace folder {path}.', { path: project.path }),
    },
  };
}
