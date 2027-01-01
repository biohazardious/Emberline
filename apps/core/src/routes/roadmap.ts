import {
  AutoGenerateRoadmapBody,
  type AutoGenerateRoadmapResponse,
  BrainstormRequestBody,
  type BrainstormResponse,
  CreateMilestoneBody,
  CreateRoadmapItemBody,
  DispatchRoadmapItemsBody,
  type DispatchRoadmapItemsResponse,
  type ProjectRoadmapState,
  UpdateMilestoneBody,
  UpdateRoadmapItemBody,
} from '@emberline/protocol';
import { eq } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { projects } from '../db/schema.js';
import { badRequest, HttpError, notFound } from '../errors.js';
import {
  addRoadmapItem,
  addRoadmapMilestone,
  autoGenerateProjectRoadmap,
  deleteRoadmapItem,
  deleteRoadmapMilestone,
  dispatchRoadmapItems,
  getProjectRoadmap,
  runProjectBrainstorm,
  updateRoadmapItem,
  updateRoadmapMilestone,
} from '../factory/roadmap.js';
import type { CoreDeps } from '../server.js';
import { toProject } from './projects.js';

/** A project's roadmap. */
export function registerRoadmapRoutes(app: FastifyInstance, { db, tickets }: CoreDeps): void {
  app.get<{ Params: { id: string } }>(
    '/api/projects/:id/roadmap',
    async (request): Promise<ProjectRoadmapState> => {
      const row = db.select().from(projects).where(eq(projects.id, request.params.id)).get();
      if (!row) throw notFound('no such project');
      return getProjectRoadmap(toProject(row), tickets);
    },
  );

  app.post<{ Params: { id: string } }>(
    '/api/projects/:id/roadmap/auto-generate',
    async (request): Promise<AutoGenerateRoadmapResponse> => {
      const row = db.select().from(projects).where(eq(projects.id, request.params.id)).get();
      if (!row) throw notFound('no such project');
      const body = AutoGenerateRoadmapBody.parse(request.body ?? {});
      return autoGenerateProjectRoadmap(toProject(row), tickets, body);
    },
  );

  app.post<{ Params: { id: string } }>(
    '/api/projects/:id/roadmap/milestones',
    async (request, reply): Promise<ProjectRoadmapState> => {
      const row = db.select().from(projects).where(eq(projects.id, request.params.id)).get();
      if (!row) throw notFound('no such project');
      const body = CreateMilestoneBody.parse(request.body ?? {});
      const state = await addRoadmapMilestone(toProject(row), tickets, body);
      reply.code(201);
      return state;
    },
  );

  app.patch<{ Params: { id: string; milestoneId: string } }>(
    '/api/projects/:id/roadmap/milestones/:milestoneId',
    async (request): Promise<ProjectRoadmapState> => {
      const row = db.select().from(projects).where(eq(projects.id, request.params.id)).get();
      if (!row) throw notFound('no such project');
      const body = UpdateMilestoneBody.parse(request.body ?? {});
      try {
        return await updateRoadmapMilestone(toProject(row), tickets, request.params.milestoneId, body);
      } catch (err) {
        throw notFound((err as Error).message);
      }
    },
  );

  app.delete<{ Params: { id: string; milestoneId: string } }>(
    '/api/projects/:id/roadmap/milestones/:milestoneId',
    async (request): Promise<ProjectRoadmapState> => {
      const row = db.select().from(projects).where(eq(projects.id, request.params.id)).get();
      if (!row) throw notFound('no such project');
      try {
        return await deleteRoadmapMilestone(toProject(row), tickets, request.params.milestoneId);
      } catch (err) {
        throw badRequest((err as Error).message);
      }
    },
  );

  app.post<{ Params: { id: string } }>(
    '/api/projects/:id/roadmap/items',
    async (request, reply): Promise<ProjectRoadmapState> => {
      const row = db.select().from(projects).where(eq(projects.id, request.params.id)).get();
      if (!row) throw notFound('no such project');
      const body = CreateRoadmapItemBody.parse(request.body ?? {});
      try {
        const state = await addRoadmapItem(toProject(row), tickets, body);
        reply.code(201);
        return state;
      } catch (err) {
        throw badRequest((err as Error).message);
      }
    },
  );

  app.patch<{ Params: { id: string; itemId: string } }>(
    '/api/projects/:id/roadmap/items/:itemId',
    async (request): Promise<ProjectRoadmapState> => {
      const row = db.select().from(projects).where(eq(projects.id, request.params.id)).get();
      if (!row) throw notFound('no such project');
      const body = UpdateRoadmapItemBody.parse(request.body ?? {});
      try {
        return await updateRoadmapItem(toProject(row), tickets, request.params.itemId, body);
      } catch (err) {
        if (err instanceof HttpError) throw err;
        throw notFound((err as Error).message);
      }
    },
  );

  app.delete<{ Params: { id: string; itemId: string } }>(
    '/api/projects/:id/roadmap/items/:itemId',
    async (request): Promise<ProjectRoadmapState> => {
      const row = db.select().from(projects).where(eq(projects.id, request.params.id)).get();
      if (!row) throw notFound('no such project');
      return deleteRoadmapItem(toProject(row), tickets, request.params.itemId);
    },
  );

  app.post<{ Params: { id: string } }>(
    '/api/projects/:id/roadmap/brainstorm',
    async (request): Promise<BrainstormResponse> => {
      const row = db.select().from(projects).where(eq(projects.id, request.params.id)).get();
      if (!row) throw notFound('no such project');
      const body = BrainstormRequestBody.parse(request.body ?? {});
      return runProjectBrainstorm(toProject(row), tickets, body);
    },
  );

  app.post<{ Params: { id: string } }>(
    '/api/projects/:id/roadmap/dispatch',
    async (request): Promise<DispatchRoadmapItemsResponse> => {
      const row = db.select().from(projects).where(eq(projects.id, request.params.id)).get();
      if (!row) throw notFound('no such project');
      const body = DispatchRoadmapItemsBody.parse(request.body ?? {});
      return dispatchRoadmapItems(toProject(row), tickets, body);
    },
  );
}
