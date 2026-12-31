/** What starts by itself next, over all projects: schedules, analyses, and the tasks that have a time. */
import type { UpcomingStart } from '@emberline/protocol';
import { and, eq, inArray, isNotNull, isNull } from 'drizzle-orm';
import { analysisSettings } from '../analysis/schedule.js';
import type { Db } from '../db/index.js';
import { projects, scheduledJobs, tickets } from '../db/schema.js';

export function upcomingStarts(db: Db, timeZone: string): UpcomingStart[] {
  const jobs = db
    .select({
      id: scheduledJobs.id,
      title: scheduledJobs.name,
      at: scheduledJobs.nextRunAt,
      projectId: projects.id,
      projectName: projects.name,
    })
    .from(scheduledJobs)
    .innerJoin(projects, eq(projects.id, scheduledJobs.projectId))
    .where(
      and(eq(scheduledJobs.enabled, true), eq(scheduledJobs.onSchedule, true), isNull(projects.archivedAt)),
    )
    .all();
  const tasks = db
    .select({
      id: tickets.id,
      title: tickets.title,
      key: tickets.key,
      at: tickets.startAt,
      projectId: projects.id,
      projectName: projects.name,
    })
    .from(tickets)
    .innerJoin(projects, eq(projects.id, tickets.projectId))
    .where(
      and(
        isNotNull(tickets.startAt),
        inArray(tickets.status, ['backlog', 'ready']),
        isNull(projects.archivedAt),
      ),
    )
    .all();
  const looks = db
    .select({ id: projects.id, name: projects.name })
    .from(projects)
    .where(isNull(projects.archivedAt))
    .all()
    .flatMap(({ id, name }) => {
      const { nextAt } = analysisSettings(db, id, timeZone);
      return nextAt === null
        ? []
        : [
            {
              kind: 'analysis' as const,
              id,
              title: '',
              key: null,
              projectId: id,
              projectName: name,
              at: nextAt,
            },
          ];
    });
  return [
    ...looks,
    ...jobs.map((job) => ({ ...job, kind: 'schedule' as const, key: null, at: job.at.toISOString() })),
    ...tasks.map((task) => ({ ...task, kind: 'task' as const, at: task.at!.toISOString() })),
  ].sort((a, b) => a.at.localeCompare(b.at));
}
