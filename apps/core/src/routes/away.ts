import type { AwayState } from '@emberline/protocol';
import type { FastifyInstance } from 'fastify';
import type { AwayService } from '../away/service.js';

/** The absence Home reports, and Dismiss. */
export function registerAwayRoutes(app: FastifyInstance, away: AwayService): void {
  app.get('/api/away', async (): Promise<AwayState> => away.state());
  app.post('/api/away/dismiss', async (): Promise<AwayState> => away.dismiss());
}
