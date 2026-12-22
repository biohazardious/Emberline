import type { SearchResponse } from '@emberline/protocol';
import type { FastifyInstance } from 'fastify';
import type { Db } from '../db/index.js';
import { search } from '../search/service.js';

const QUERY_MAX = 200;

/** Search over tasks, runs and what was said in them. */
export function registerSearchRoutes(app: FastifyInstance, db: Db): void {
  app.get<{ Querystring: { q?: string | string[] } }>('/api/search', async (req): Promise<SearchResponse> => {
    const { q } = req.query;
    return { hits: search(db, typeof q === 'string' ? q.slice(0, QUERY_MAX) : '') };
  });
}
