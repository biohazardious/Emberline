import { CostLimitSettings, type MonthlyCosts } from '@emberline/protocol';
import type { FastifyInstance } from 'fastify';
import type { CostService } from '../usage/costs.js';

export function registerCostRoutes(app: FastifyInstance, costs: CostService): void {
  /** What this month cost so far, its limit, and the months before. */
  app.get('/api/costs', async (): Promise<MonthlyCosts> => costs.current());

  app.put('/api/costs/limit', async (request): Promise<MonthlyCosts> => {
    costs.setLimit(CostLimitSettings.parse(request.body ?? {}));
    return costs.current();
  });
}
