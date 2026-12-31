import { CostLimitSettings, type MonthlyCosts, type ProjectCosts } from '@emberline/protocol';
import { eq } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import type { Db } from '../db/index.js';
import { projects } from '../db/schema.js';
import { notFound } from '../errors.js';
import type { CostService } from '../usage/costs.js';

export function registerCostRoutes(app: FastifyInstance, db: Db, costs: CostService): void {
  /** What this month cost so far, its limit, and the months before. */
  app.get('/api/costs', async (): Promise<MonthlyCosts> => costs.current());

  app.put('/api/costs/limit', async (request): Promise<MonthlyCosts> => {
    costs.setLimit(CostLimitSettings.parse(request.body ?? {}));
    return costs.current();
  });

  const existing = (id: string): string => {
    const row = db.select({ id: projects.id }).from(projects).where(eq(projects.id, id)).get();
    if (!row) throw notFound('no such project');
    return row.id;
  };

  app.get<{ Params: { id: string } }>('/api/projects/:id/costs', async (request): Promise<ProjectCosts> =>
    costs.ofProject(existing(request.params.id)),
  );

  app.put<{ Params: { id: string } }>(
    '/api/projects/:id/costs/limit',
    async (request): Promise<ProjectCosts> => {
      const id = existing(request.params.id);
      costs.setProjectLimit(id, CostLimitSettings.parse(request.body ?? {}));
      return costs.ofProject(id);
    },
  );
}
