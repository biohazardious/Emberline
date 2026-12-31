import {
  type CreatePullRequestBody,
  type PrFeedback,
  type PrFeedbackSettings,
  type RunForgeStatus,
  SendPrFeedbackBody,
  UpdatePrFeedbackSettingsBody,
} from '@emberline/protocol';
import { eq } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import type { Db } from '../db/index.js';
import { projects } from '../db/schema.js';
import { notFound } from '../errors.js';
import type { PrFeedbackService } from '../forge/pr-feedback.js';
import { readPrFeedbackSettings, writePrFeedbackSettings } from '../forge/pr-settings.js';
import type { ForgeService } from '../forge/service.js';

export function registerForgeRoutes(
  app: FastifyInstance,
  db: Db,
  forge: ForgeService,
  feedback: PrFeedbackService,
): void {
  type ById = { Params: { id: string } };
  const mustExist = (projectId: string) => {
    if (!db.select({ id: projects.id }).from(projects).where(eq(projects.id, projectId)).get())
      throw notFound('no such project');
  };

  app.get<ById>('/api/runs/:id/pr-feedback', async (request): Promise<{ feedback: PrFeedback | null }> => ({
    feedback: await feedback.get(request.params.id),
  }));
  app.post<ById>('/api/runs/:id/pr-feedback', async (request): Promise<{ feedback: PrFeedback }> => ({
    feedback: await feedback.send(request.params.id, SendPrFeedbackBody.parse(request.body ?? {}).keys),
  }));
  app.post<ById>('/api/runs/:id/pr-feedback/push', async (request): Promise<{ feedback: PrFeedback }> => ({
    feedback: await feedback.push(request.params.id),
  }));
  app.get<ById>('/api/projects/:id/pr-feedback', async (request): Promise<PrFeedbackSettings> => {
    mustExist(request.params.id);
    return readPrFeedbackSettings(db, request.params.id);
  });
  app.put<ById>('/api/projects/:id/pr-feedback', async (request): Promise<PrFeedbackSettings> => {
    mustExist(request.params.id);
    writePrFeedbackSettings(db, request.params.id, UpdatePrFeedbackSettingsBody.parse(request.body ?? {}));
    return readPrFeedbackSettings(db, request.params.id);
  });

  app.get<{ Params: { id: string } }>('/api/runs/:id/forge', async (request): Promise<RunForgeStatus> =>
    forge.getRunForgeStatus(request.params.id),
  );

  app.post<{ Params: { id: string }; Body: CreatePullRequestBody }>(
    '/api/runs/:id/forge/pr',
    async (request): Promise<RunForgeStatus> =>
      forge.createPullRequest(request.params.id, request.body ?? {}),
  );
}
