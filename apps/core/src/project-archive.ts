/**
 * An archived project keeps everything and does nothing by itself: no task starts in it, by hand or
 * alone, and its schedules, issue sync, pulls and pull request answers rest until it is restored.
 */
import { and, eq, inArray, isNotNull, isNull, notInArray } from 'drizzle-orm';
import { tellChanged } from './changes.js';
import { type Db, getSetting } from './db/index.js';
import { projects, runs } from './db/schema.js';
import { conflict, notFound } from './errors.js';
import { PENDING_PIPELINES_KEY } from './runs/attention.js';

export const isArchived = (db: Db, projectId: string): boolean =>
  db
    .select({ id: projects.id })
    .from(projects)
    .where(and(eq(projects.id, projectId), isNotNull(projects.archivedAt)))
    .get() !== undefined;

export const archivedProjects = (db: Db): Set<string> =>
  new Set(
    db
      .select({ id: projects.id })
      .from(projects)
      .where(isNotNull(projects.archivedAt))
      .all()
      .map((p) => p.id),
  );

export function refuseArchived(project: { name: string; archivedAt: Date | null }): void {
  if (project.archivedAt)
    throw conflict(
      `${project.name} is archived. Restore it before you start a task in it.`,
      'project_archived',
    );
}

/** Tasks an agent works on or that wait for one, and those whose checks or merge go on. */
function busyRuns(db: Db, projectId: string): number {
  const ids = db
    .select({ id: runs.id })
    .from(runs)
    .where(
      and(eq(runs.projectId, projectId), isNull(runs.endedAt), notInArray(runs.state, ['done', 'failed'])),
    )
    .all()
    .map((r) => r.id);
  const pending = Object.keys(getSetting<Record<string, unknown>>(db, PENDING_PIPELINES_KEY) ?? {});
  const checking =
    pending.length === 0
      ? []
      : db
          .select({ id: runs.id })
          .from(runs)
          .where(and(eq(runs.projectId, projectId), inArray(runs.id, pending)))
          .all()
          .map((r) => r.id);
  return new Set([...ids, ...checking]).size;
}

export function setArchived(
  db: Db,
  projectId: string,
  archived: boolean,
  now = new Date(),
): typeof projects.$inferSelect {
  const row = db.select().from(projects).where(eq(projects.id, projectId)).get();
  if (!row) throw notFound('no such project');
  if (archived === (row.archivedAt !== null)) return row;
  const busy = archived ? busyRuns(db, projectId) : 0;
  if (busy > 0)
    throw conflict(
      busy === 1
        ? `${busy} task is still open in ${row.name}. Wait for it or stop it, then archive the project.`
        : `${busy} tasks are still open in ${row.name}. Wait for them or stop them, then archive the project.`,
      'runs_active',
    );
  const archivedAt = archived ? now : null;
  db.update(projects).set({ archivedAt }).where(eq(projects.id, projectId)).run();
  tellChanged('projects');
  return { ...row, archivedAt };
}
