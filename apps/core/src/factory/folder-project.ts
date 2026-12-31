import { randomUUID } from 'node:crypto';
import type { ProjectAppType } from '@emberline/protocol';
import { tellChanged } from '../changes.js';
import type { Db } from '../db/index.js';
import { projects, projectSettings } from '../db/schema.js';

type ProjectRow = typeof projects.$inferSelect;

/** Records a folder that is a repository already as a project, where it is. */
export function addFolderProject(
  db: Db,
  project: {
    name: string;
    slug: string;
    path: string;
    branch: string;
    appType: ProjectAppType;
    description: string;
  },
): ProjectRow {
  const { branch, ...rest } = project;
  const row: ProjectRow = {
    ...rest,
    id: randomUUID(),
    repoUrl: null,
    // Runs are merged into the branch the folder has checked out.
    defaultBranch: branch,
    techStack: null,
    createdAt: new Date(),
    sshKeyChoice: 'shared',
    archivedAt: null,
  };
  db.transaction((tx) => {
    tx.insert(projects).values(row).run();
    tellChanged('projects');
    // The folder is the user's own repository: removing the project keeps it (see the delete route).
    tx.insert(projectSettings)
      .values({ projectId: row.id, settings: { importSource: 'folder' } })
      .run();
  });
  return row;
}
