/** Project settings → Container preview (worktree-config/container-preview.ts). */
import {
  type ComposePreviewEnvironmentsResponse,
  type ComposeValuesResponse,
  ContainerPreviewChoice,
  type ContainerPreviewDiffResponse,
  type ContainerPreviewOptionsResponse,
  UseContainerPreviewBody,
  type WorktreeConfigStatusResponse,
} from '@emberline/protocol';
import { eq } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { projects } from '../db/schema.js';
import { ComposeConfigReader } from '../docker/compose-config.js';
import { deleteComposeValue, saveComposeValues } from '../docker/compose-values.js';
import { notFound } from '../errors.js';
import { assertNotCloning } from '../factory/project-import.js';
import { opsBridgeOf } from '../ptyd-bridge.js';
import type { CoreDeps } from '../server.js';
import {
  applyContainerPreview,
  composeValuesStatus,
  containerPreviewDiff,
  containerPreviewOptions,
} from '../worktree-config/container-preview.js';

export function registerContainerPreviewRoutes(
  app: FastifyInstance,
  { db, ptyd, opsPtyd, runs }: CoreDeps,
): void {
  // The import clone's terminal is on the ops bridge (the runner's in the dev stack).
  const clones = opsBridgeOf({ ptyd, opsPtyd });
  const deps = { db, docker: runs.docker, reader: new ComposeConfigReader() };
  const projectOr404 = (id: string) => {
    const row = db.select().from(projects).where(eq(projects.id, id)).get();
    if (!row) throw notFound('no such project');
    return row;
  };

  /** Whether the box shows and can save; one cached `docker compose config` in the runner, no network. */
  app.get<{ Params: { id: string } }>(
    '/api/projects/:id/container-preview',
    async (request): Promise<ContainerPreviewOptionsResponse> => {
      const project = projectOr404(request.params.id);
      await assertNotCloning(clones, project.id);
      return containerPreviewOptions(deps, project);
    },
  );

  /**
   * Each worktree's compose stack (one per run, plus main's): starting, healthy, failed with the
   * log tail, or stopped, with the port range and the cpu/memory limits every container runs with.
   */
  app.get<{ Params: { id: string } }>(
    '/api/projects/:id/container-preview/environments',
    async (request): Promise<ComposePreviewEnvironmentsResponse> => {
      const project = projectOr404(request.params.id);
      return runs.composePreviewEnvironments(project.id, request.host);
    },
  );

  /** The values of the compose file's variables: which are saved and which are missing, never a value. */
  app.get<{ Params: { id: string } }>(
    '/api/projects/:id/container-preview/values',
    async (request): Promise<ComposeValuesResponse> => {
      const project = projectOr404(request.params.id);
      await assertNotCloning(clones, project.id);
      return composeValuesStatus(deps, project);
    },
  );

  app.put<{ Params: { id: string } }>(
    '/api/projects/:id/container-preview/values',
    async (request): Promise<ComposeValuesResponse> => {
      const project = projectOr404(request.params.id);
      await assertNotCloning(clones, project.id);
      saveComposeValues(db, project.id, request.body ?? {});
      return composeValuesStatus(deps, project);
    },
  );

  app.delete<{ Params: { id: string; name: string } }>(
    '/api/projects/:id/container-preview/values/:name',
    async (request): Promise<ComposeValuesResponse> => {
      const project = projectOr404(request.params.id);
      deleteComposeValue(db, project.id, request.params.name);
      return composeValuesStatus(deps, project);
    },
  );

  /** The worktree.yml the switch would save and its diff from the approved one. Nothing is written. */
  app.post<{ Params: { id: string } }>(
    '/api/projects/:id/container-preview/diff',
    async (request): Promise<ContainerPreviewDiffResponse> => {
      const project = projectOr404(request.params.id);
      const body = ContainerPreviewChoice.parse(request.body ?? {});
      await assertNotCloning(clones, project.id);
      return containerPreviewDiff(deps, project, body);
    },
  );

  /** Switches the preview to the container: commits worktree.yml on main and approves it (0.4.0 save path). */
  app.post<{ Params: { id: string } }>(
    '/api/projects/:id/container-preview',
    async (request): Promise<WorktreeConfigStatusResponse> => {
      const project = projectOr404(request.params.id);
      const body = UseContainerPreviewBody.parse(request.body ?? {});
      await assertNotCloning(clones, project.id);
      return applyContainerPreview(deps, project, body);
    },
  );
}
