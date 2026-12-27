import { localReviewer } from '../factory/rival-critic.js';
import { existsSync } from 'node:fs';
import {
  type CrossCriticResult,
  RunCrossCriticBody,
  type RunTelemetry,
  type SlopAuditReport,
} from '@emberline/protocol';
import { eq } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { projects } from '../db/schema.js';
import {
  auditWorktreeSlop,
  getFactorySettings,
  getSavedCrossCriticResult,
  runCrossProviderCritic,
} from '../factory/service.js';
import type { CoreDeps } from '../server.js';

/** What else can be asked about a run's work: its audit, its critic and its telemetry. */
export function registerRunAuditRoutes(app: FastifyInstance, { db, runs, tickets }: CoreDeps): void {
  const resolveRunAuditPath = (runId: string) => {
    const run = runs.get(runId);
    const projectRow = db.select().from(projects).where(eq(projects.id, run.projectId)).get();
    const workspacePath =
      run.worktreePath && existsSync(run.worktreePath)
        ? run.worktreePath
        : (projectRow?.path ?? run.worktreePath);
    return { run, workspacePath };
  };

  app.get<{ Params: { id: string } }>(
    '/api/runs/:id/slop-audit',
    async (request): Promise<SlopAuditReport> => {
      const { run, workspacePath } = resolveRunAuditPath(request.params.id);
      return auditWorktreeSlop({
        runId: run.id,
        workspacePath,
      });
    },
  );

  app.get<{ Params: { id: string } }>(
    '/api/runs/:id/cross-critic',
    async (request): Promise<CrossCriticResult | null> => {
      const { run, workspacePath } = resolveRunAuditPath(request.params.id);
      return getSavedCrossCriticResult(workspacePath, run.id);
    },
  );

  app.post<{ Params: { id: string } }>(
    '/api/runs/:id/cross-critic',
    async (request): Promise<CrossCriticResult> => {
      const { run, workspacePath } = resolveRunAuditPath(request.params.id);
      const body = RunCrossCriticBody.parse(request.body ?? {});
      const fSettings = getFactorySettings(db);
      const ticket = run.ticketId ? tickets.get(run.ticketId) : null;
      const result = await runCrossProviderCritic({
        run,
        ticketTitle: ticket?.title ?? run.title,
        ticketBody: ticket?.body ?? null,
        workspacePath,
        settings: fSettings,
        preferredReviewer: body.reviewerAgent,
        local: localReviewer(db, run),
      });
      if (body.autoDispatchFix && result.followUpPrompt) {
        await runs.prompt(run.id, result.followUpPrompt).catch(() => undefined);
      }
      return result;
    },
  );

  app.get<{ Params: { id: string } }>('/api/runs/:id/telemetry', async (request): Promise<RunTelemetry> => {
    return runs.getTelemetry(request.params.id);
  });
}
