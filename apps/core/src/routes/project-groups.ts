import {
  AddGroupPlanBody,
  CreateProjectGroupBody,
  CreateTaskBody,
  type CreateTaskResponse,
  type GroupPlan,
  type GroupTicket,
  type ProjectGroup,
  type Ticket,
  UpdateProjectGroupBody,
  UpdateProjectGroupMemberBody,
} from '@emberline/protocol';
import type { FastifyInstance } from 'fastify';
import type { Db } from '../db/index.js';
import {
  createGroup,
  deleteGroup,
  getGroup,
  groupTickets,
  listGroups,
  updateGroup,
  updateMember,
} from '../project-groups/store.js';
import { UPLOAD_BODY_LIMIT } from '../security-headers.js';
import type { TicketService } from '../tickets/service.js';

/** Groups of projects that belong to one product. */
export function registerProjectGroupRoutes(
  app: FastifyInstance,
  deps: {
    db: Db;
    tickets: Pick<
      TicketService,
      | 'addGroupPlan'
      | 'createGroupPlan'
      | 'dismissGroupPlan'
      | 'endDependencies'
      | 'groupPlans'
      | 'publishTickets'
    >;
  },
): void {
  const { db, tickets } = deps;

  /** Runs a change that may end dependencies; the boards hear of it once it is stored. */
  const change = <T>(run: (drop: (edges: { ticketId: string; dependsOnId: string }[]) => void) => T): T => {
    const freed: string[] = [];
    const result = run((edges) => {
      tickets.endDependencies(edges);
      freed.push(...edges.map((e) => e.ticketId));
    });
    tickets.publishTickets([...new Set(freed)]);
    return result;
  };

  app.get('/api/project-groups', async (): Promise<ProjectGroup[]> => listGroups(db));

  app.post('/api/project-groups', async (request, reply): Promise<ProjectGroup> => {
    const group = createGroup(db, CreateProjectGroupBody.parse(request.body ?? {}));
    reply.code(201);
    return group;
  });

  app.patch<{ Params: { id: string } }>('/api/project-groups/:id', async (request): Promise<ProjectGroup> => {
    const body = UpdateProjectGroupBody.parse(request.body ?? {});
    return change((drop) => updateGroup(db, request.params.id, body, drop));
  });

  app.delete<{ Params: { id: string }; Querystring: { dropWaits?: string } }>(
    '/api/project-groups/:id',
    async (request) => {
      change((drop) => deleteGroup(db, request.params.id, request.query.dropWaits === '1', drop));
      return { ok: true };
    },
  );

  app.patch<{ Params: { id: string; projectId: string } }>(
    '/api/project-groups/:id/projects/:projectId',
    async (request): Promise<ProjectGroup> =>
      updateMember(
        db,
        request.params.id,
        request.params.projectId,
        UpdateProjectGroupMemberBody.parse(request.body ?? {}),
      ),
  );

  /** What a task in one of the projects can wait for in the others. */
  app.get<{ Params: { id: string } }>(
    '/api/project-groups/:id/tickets',
    async (request): Promise<GroupTicket[]> => groupTickets(db, getGroup(db, request.params.id).id),
  );

  /** Features planned across the group that wait for their agent or for the person. */
  app.get<{ Params: { id: string } }>(
    '/api/project-groups/:id/plans',
    async (request): Promise<GroupPlan[]> => tickets.groupPlans(request.params.id),
  );

  app.post<{ Params: { id: string } }>(
    '/api/project-groups/:id/plans',
    { bodyLimit: UPLOAD_BODY_LIMIT },
    async (request, reply): Promise<CreateTaskResponse> => {
      const result = await tickets.createGroupPlan(request.params.id, CreateTaskBody.parse(request.body));
      reply.code(201);
      return result;
    },
  );

  type PlanParams = { Params: { id: string; ticketId: string } };

  app.post<PlanParams>('/api/project-groups/:id/plans/:ticketId/add', async (request): Promise<Ticket[]> =>
    tickets.addGroupPlan(
      request.params.id,
      request.params.ticketId,
      AddGroupPlanBody.parse(request.body ?? {}),
    ),
  );

  app.post<PlanParams>('/api/project-groups/:id/plans/:ticketId/dismiss', async (request) => {
    await tickets.dismissGroupPlan(request.params.id, request.params.ticketId);
    return { ok: true };
  });
}
