import type {
  DeployChanges,
  Deployment,
  DeploymentLog,
  DeployServer,
  DeployServerCheck,
  DeployView,
} from '@emberline/protocol';
import type { FastifyInstance } from 'fastify';
import type { DeployService } from '../deploy/service.js';

/** The person's servers, and deploying a project to one. A private key never comes out here. */
export function registerDeployRoutes(app: FastifyInstance, deploy: DeployService): void {
  type One = { Params: { id: string } };

  app.get('/api/deploy/servers', async (): Promise<DeployServer[]> => deploy.servers());
  app.post('/api/deploy/servers', async (request, reply): Promise<DeployServer> => {
    const server = deploy.addServer(request.body ?? {});
    reply.code(201);
    return server;
  });
  app.patch<One>('/api/deploy/servers/:id', async (request): Promise<DeployServer> =>
    deploy.updateServer(request.params.id, request.body ?? {}),
  );
  app.delete<One>('/api/deploy/servers/:id', async (request) => {
    deploy.removeServer(request.params.id);
    return { ok: true };
  });
  app.post<One>('/api/deploy/servers/:id/key', async (request): Promise<DeployServer> =>
    deploy.renewKey(request.params.id),
  );
  app.post<One>('/api/deploy/servers/:id/check', async (request): Promise<DeployServerCheck> =>
    deploy.checkServer(request.params.id),
  );
  app.post<One>('/api/deploy/servers/:id/trust', async (request): Promise<DeployServerCheck> =>
    deploy.trustServer(request.params.id, request.body ?? {}),
  );

  app.get<One>('/api/projects/:id/deploy', async (request): Promise<DeployView> =>
    deploy.view(request.params.id),
  );
  app.get<One & { Querystring: { from?: string; to?: string } }>(
    '/api/projects/:id/deploy/changes',
    async (request): Promise<DeployChanges> =>
      deploy.changes(request.params.id, request.query.from, request.query.to),
  );
  app.put<One>('/api/projects/:id/deploy', async (request): Promise<DeployView> =>
    deploy.setPlace(request.params.id, request.body ?? {}),
  );
  app.post<One>('/api/projects/:id/deployments', async (request): Promise<Deployment> =>
    deploy.deploy(request.params.id, request.body ?? {}),
  );
  app.get<{ Params: { id: string; deployment: string } }>(
    '/api/projects/:id/deployments/:deployment/log',
    async (request): Promise<DeploymentLog> =>
      deploy.logOf(request.params.id, Number(request.params.deployment) || 0),
  );
}
