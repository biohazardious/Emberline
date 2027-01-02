/**
 * Whether agents may work in a runner that cannot keep them inside their project
 * ({@link PtydBridge.cannotConfine}): only once a person agreed to it.
 */
import type { FastifyInstance } from 'fastify';
import { UnseparatedAgreement } from '@emberline/protocol';
import { type Db, getSetting, setSetting } from './db/index.js';

export const UNSEPARATED_KEY = 'runner.unseparatedAgreed';

export const unseparatedAgreed = (db: Db): boolean => getSetting<boolean>(db, UNSEPARATED_KEY) === true;

export function registerUnseparated(app: FastifyInstance, db: Db): void {
  app.put('/api/system/unseparated', async (request): Promise<UnseparatedAgreement> => {
    const { agreed } = UnseparatedAgreement.parse(request.body);
    setSetting(db, UNSEPARATED_KEY, agreed);
    return { agreed };
  });
}
