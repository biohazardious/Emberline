import { ArchiveProjectBody, type Project } from '@emberline/protocol';
import type { FastifyInstance } from 'fastify';
import type { Db } from '../db/index.js';
import { setArchived } from '../project-archive.js';
import type { RunService } from '../runs/service.js';
import { projectResponse } from './projects.js';
import type { TicketService } from '../tickets/service.js';

export function registerProjectArchiveRoutes(
  app: FastifyInstance,
  { db, runs, tickets }: { db: Db; runs: RunService; tickets: TicketService },
): void {
  app.put<{ Params: { id: string } }>('/api/projects/:id/archived', async (request): Promise<Project> => {
    const { id } = request.params;
    const { archived } = ArchiveProjectBody.parse(request.body);
    const project = projectResponse(setArchived(db, id, archived));
    if (archived) {
      // Its app would go on using memory and a port with nobody looking.
      void runs.mainPreviews.stop(id).catch((err: unknown) => {
        request.log.warn({ err, projectId: id }, 'stopping the preview of an archived project failed');
      });
    } else tickets.resumeAutoStart(id);
    return project;
  });
}
