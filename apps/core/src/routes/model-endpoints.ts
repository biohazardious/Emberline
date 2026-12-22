import {
  CreateModelEndpointBody,
  type ModelEndpoint,
  TestModelEndpointBody,
  UpdateModelEndpointBody,
} from '@emberline/protocol';
import type { FastifyInstance } from 'fastify';
import type { Db } from '../db/index.js';
import { probeEndpoint } from '../endpoints/probe.js';
import {
  createEndpoint,
  listEndpoints,
  removeEndpoint,
  testEndpoint,
  updateEndpoint,
} from '../endpoints/store.js';
import { getFactorySettings, updateFactorySettings } from '../factory/settings.js';
import { publishCatalog } from '../models/catalog.js';

/** The servers with your own models. Only the signed-in user reaches these routes; the key never leaves. */
export function registerModelEndpointRoutes(
  app: FastifyInstance,
  db: Db,
  options: { hookUrl: string; onChange: () => void; probe?: typeof probeEndpoint },
): void {
  const probe = options.probe ?? probeEndpoint;
  // The pickers list these models, and a run may have waited for this server.
  const changed = <T>(value: T): T => {
    publishCatalog(db);
    options.onChange();
    return value;
  };

  app.get('/api/model-endpoints', async (): Promise<ModelEndpoint[]> => listEndpoints(db));

  app.post('/api/model-endpoints', async (request, reply): Promise<ModelEndpoint> => {
    const body = CreateModelEndpointBody.parse(request.body);
    const first = listEndpoints(db).length === 0;
    const created = createEndpoint(db, body, options.hookUrl);
    // OpenCode only works with these servers, so the first one switches it on; later it is yours to turn off.
    const { enabledProviders } = getFactorySettings(db);
    if (first && !enabledProviders.includes('opencode'))
      updateFactorySettings(db, { enabledProviders: [...enabledProviders, 'opencode'] });
    reply.code(201);
    return changed(created);
  });

  app.patch<{ Params: { id: string } }>(
    '/api/model-endpoints/:id',
    async (request): Promise<ModelEndpoint> => {
      const body = UpdateModelEndpointBody.parse(request.body);
      return changed(updateEndpoint(db, request.params.id, body, options.hookUrl));
    },
  );

  app.delete<{ Params: { id: string } }>('/api/model-endpoints/:id', async (request, reply) => {
    removeEndpoint(db, request.params.id);
    changed(null);
    return reply.code(204).send();
  });

  app.post<{ Params: { id: string } }>(
    '/api/model-endpoints/:id/test',
    async (request): Promise<ModelEndpoint> => {
      const { model } = TestModelEndpointBody.parse(request.body ?? {});
      return changed(await testEndpoint(db, request.params.id, model, probe));
    },
  );
}
