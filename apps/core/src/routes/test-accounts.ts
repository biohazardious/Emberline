import type { TestAccount } from '@emberline/protocol';
import type { FastifyInstance } from 'fastify';
import type { Db } from '../db/index.js';
import {
  createTestAccount,
  deleteTestAccount,
  listTestAccounts,
  updateTestAccount,
} from '../test-accounts/store.js';

/** The test logins of a project's app; a password goes in and never comes out here. */
export function registerTestAccountRoutes(app: FastifyInstance, db: Db): void {
  app.get<{ Params: { id: string } }>(
    '/api/projects/:id/test-accounts',
    async (request): Promise<TestAccount[]> => listTestAccounts(db, request.params.id),
  );

  app.post<{ Params: { id: string } }>(
    '/api/projects/:id/test-accounts',
    async (request, reply): Promise<TestAccount> => {
      const account = createTestAccount(db, request.params.id, request.body ?? {});
      reply.code(201);
      return account;
    },
  );

  app.patch<{ Params: { id: string; accountId: string } }>(
    '/api/projects/:id/test-accounts/:accountId',
    async (request): Promise<TestAccount> =>
      updateTestAccount(db, request.params.id, request.params.accountId, request.body ?? {}),
  );

  app.delete<{ Params: { id: string; accountId: string } }>(
    '/api/projects/:id/test-accounts/:accountId',
    async (request) => {
      deleteTestAccount(db, request.params.id, request.params.accountId);
      return { ok: true };
    },
  );
}
