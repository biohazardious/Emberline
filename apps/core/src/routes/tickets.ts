import {
  BulkTicketBody,
  type BulkTicketResult,
  EditTicketBody,
  KeepResultBody,
  type Run,
  type Ticket,
  TicketExportQuery,
  TicketPromptBody,
  type TicketUsage,
  type StartTwoAgentsBody,
  type TwoAgentsComparison,
} from '@emberline/protocol';
import type { FastifyInstance } from 'fastify';
import type { Db } from '../db/index.js';
import { contentDisposition, UPLOAD_BODY_LIMIT } from '../security-headers.js';
import { ticketExportCsv, ticketExportFileName } from '../tickets/export.js';
import { ANSWER_BODY_LIMIT } from './runs.js';
import type { TicketService } from '../tickets/service.js';
import type { TicketUsageService } from '../usage/ticket-usage.js';
import { readTokenLimit, type TokenLimitService } from '../usage/token-limit.js';

export function registerTicketRoutes(
  app: FastifyInstance,
  db: Db,
  tickets: TicketService,
  usage: TicketUsageService,
  tokenLimit: TokenLimitService,
): void {
  /** `?brief=1`: without the long texts, which the board needs only of the task that is opened. */
  app.get<{ Params: { projectId: string }; Querystring: { brief?: string } }>(
    '/api/projects/:projectId/tickets',
    async (request): Promise<Ticket[]> => {
      const list = tickets.list(request.params.projectId);
      if (request.query.brief === undefined) return list;
      return list.map((ticket) => ({
        ...ticket,
        body: '',
        completion: ticket.completion && { ...ticket.completion, summary: '', handoff: '' },
        brief: true,
      }));
    },
  );

  /** `?format=csv|json&status=ready,review`: always a download, never rendered by the browser. */
  app.get<{ Params: { projectId: string } }>(
    '/api/projects/:projectId/tickets/export',
    async (request, reply) => {
      const query = TicketExportQuery.parse(request.query ?? {});
      const doc = tickets.exportBoard(request.params.projectId, query.status);
      reply.header('Cache-Control', 'no-store');
      reply.header('X-Content-Type-Options', 'nosniff');
      reply.header(
        'Content-Disposition',
        contentDisposition('attachment', ticketExportFileName(doc, query.format)),
      );
      if (query.format === 'csv') {
        reply.type('text/csv; charset=utf-8');
        return ticketExportCsv(doc);
      }
      reply.type('application/json; charset=utf-8');
      return JSON.stringify(doc, null, 2);
    },
  );

  app.post<{ Params: { projectId: string } }>('/api/projects/:projectId/tickets', async (request, reply) => {
    const ticket = tickets.create(request.params.projectId, request.body as never);
    if (ticket.status === 'ready') tickets.madeReady(ticket.projectId);
    reply.code(201);
    return ticket;
  });

  /** One action (move, priority, persona, delete) over up to `BULK_TICKET_LIMIT` tickets. */
  app.post<{ Params: { projectId: string } }>(
    '/api/projects/:projectId/tickets/bulk',
    async (request): Promise<BulkTicketResult> => {
      const result = tickets.bulk(request.params.projectId, BulkTicketBody.parse(request.body ?? {}));
      if (result.updated.some((t) => t.status === 'ready')) tickets.madeReady(request.params.projectId);
      return result;
    },
  );

  app.get<{ Params: { id: string } }>('/api/tickets/:id', async (request): Promise<Ticket> =>
    tickets.get(request.params.id),
  );

  app.get<{ Params: { id: string } }>('/api/tickets/:id/usage', async (request): Promise<TicketUsage> => {
    const { id, projectId } = tickets.get(request.params.id);
    return { ...(await usage.ofTicket(id)), tokenLimit: readTokenLimit(db, projectId).tokens };
  });

  app.patch<{ Params: { id: string } }>(
    '/api/tickets/:id',
    { bodyLimit: UPLOAD_BODY_LIMIT },
    async (request): Promise<Ticket> => {
      const { attachments, ...patch } = EditTicketBody.parse(request.body ?? {});
      const { id } = request.params;
      if (attachments.length > 0) patch.body = await tickets.bodyWithFiles(id, patch.body, attachments);
      const ticket = tickets.update(id, patch, { byPerson: true });
      if (ticket.status === 'ready') tickets.madeReady(ticket.projectId);
      return ticket;
    },
  );

  app.delete<{ Params: { id: string } }>('/api/tickets/:id', async (request) => {
    tickets.remove(request.params.id);
    return { ok: true };
  });

  app.post<{ Params: { id: string } }>(
    '/api/tickets/:id/start',
    async (request, reply): Promise<{ ticket: Ticket; run: Run }> => {
      const result = await tickets.start(request.params.id, (request.body ?? {}) as never, {
        byPerson: true,
      });
      await tokenLimit.personContinues(result.run.id);
      reply.code(201);
      return result;
    },
  );

  /** Two agents on one task: the results a person still has to choose from. */
  app.get<{ Params: { id: string } }>(
    '/api/tickets/:id/two-agents',
    async (request): Promise<TwoAgentsComparison> => ({
      results: await tickets.contenders.results(tickets.get(request.params.id).id),
    }),
  );

  app.post<{ Params: { id: string } }>(
    '/api/tickets/:id/two-agents',
    async (request, reply): Promise<{ ticket: Ticket; runs: Run[] }> => {
      const result = await tickets.startTwo(request.params.id, request.body as StartTwoAgentsBody);
      await tokenLimit.personContinues(result.runs[0]!.id);
      reply.code(201);
      return result;
    },
  );

  app.post<{ Params: { id: string } }>(
    '/api/tickets/:id/two-agents/keep',
    async (request): Promise<Ticket> => {
      const { runId } = KeepResultBody.parse(request.body);
      const { id } = tickets.get(request.params.id);
      // Counted while both runs are the task's: what the dropped one used stays part of it.
      await usage.ofTicket(id);
      return tickets.keepResult(id, runId);
    },
  );

  app.post<{ Params: { id: string } }>(
    '/api/tickets/:id/prompt',
    { bodyLimit: ANSWER_BODY_LIMIT },
    async (request): Promise<{ ticket: Ticket; run: Run }> => {
      const { text, attachments } = TicketPromptBody.parse(request.body);
      tickets.contenders.refuseWhileOpen(request.params.id);
      await tokenLimit.personContinuesTask(request.params.id);
      return tickets.prompt(request.params.id, text, attachments);
    },
  );
}
