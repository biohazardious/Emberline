import type {
  CreateScheduledJobBody,
  CronPreviewResponse,
  JobHookSecret,
  Run,
  ScheduledJob,
  ScheduledJobStart,
  UpcomingStart,
  UpdateScheduledJobBody,
} from '@emberline/protocol';
import type { FastifyInstance } from 'fastify';
import type { JobHookService } from '../cron/job-hook.js';
import type { CronService } from '../cron/service.js';
import { upcomingStarts } from '../cron/upcoming.js';
import type { Db } from '../db/index.js';

export function registerCronRoutes(
  app: FastifyInstance,
  db: Db,
  cron: CronService,
  hooks: JobHookService,
  timeZone: string,
): void {
  app.get<{ Querystring: { projectId?: string } }>('/api/cron', async (request): Promise<ScheduledJob[]> =>
    cron.list(request.query.projectId),
  );

  /** Everything that starts by itself, the soonest first. */
  app.get('/api/upcoming', async (): Promise<UpcomingStart[]> => upcomingStarts(db, timeZone));

  app.post<{ Body: CreateScheduledJobBody }>('/api/cron', async (request, reply): Promise<ScheduledJob> => {
    const job = cron.create(request.body ?? {});
    return reply.code(201).send(job);
  });

  app.post('/api/cron/preview', async (request): Promise<CronPreviewResponse> =>
    cron.preview(request.body ?? {}),
  );

  app.patch<{ Params: { id: string }; Body: UpdateScheduledJobBody }>(
    '/api/cron/:id',
    async (request): Promise<ScheduledJob> => cron.update(request.params.id, request.body ?? {}),
  );

  app.get<{ Params: { id: string } }>('/api/cron/:id/starts', async (request): Promise<ScheduledJobStart[]> =>
    cron.starts(request.params.id),
  );

  app.delete<{ Params: { id: string } }>('/api/cron/:id', async (request, reply): Promise<void> => {
    cron.remove(request.params.id);
    return reply.code(204).send();
  });

  /** Turns the job's web address on, or renews its secret when it is on. */
  app.post<{ Params: { id: string } }>(
    '/api/cron/:id/hook',
    async (request, reply): Promise<JobHookSecret> => {
      reply.header('cache-control', 'no-store');
      return hooks.issueSecret(request.params.id);
    },
  );

  app.delete<{ Params: { id: string } }>('/api/cron/:id/hook', async (request): Promise<ScheduledJob> =>
    hooks.turnOff(request.params.id),
  );

  app.post<{ Params: { id: string } }>(
    '/api/cron/:id/trigger',
    async (request): Promise<{ job: ScheduledJob; run: Run }> => cron.triggerNow(request.params.id),
  );
}
