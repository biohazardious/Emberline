import type {
  AnalysesView,
  Analysis,
  AnalysisIssues,
  AnalysisSettingsView,
  AnalysisSummary,
} from '@emberline/protocol';
import type { FastifyInstance } from 'fastify';
import type { AnalysisService } from '../analysis/service.js';

/** Looking a project over, and what becomes of what was found. */
export function registerAnalysisRoutes(app: FastifyInstance, analysis: AnalysisService): void {
  type Project = { Params: { id: string } };
  type One = { Params: { id: string; analysis: string } };
  type Finding = { Params: { id: string; analysis: string; finding: string } };
  const root = '/api/projects/:id/analyses';
  const one = `${root}/:analysis`;
  const number = (value: string) => Number(value) || 0;

  app.get<Project>(root, async (request): Promise<AnalysesView> => analysis.view(request.params.id));
  app.post<Project>(root, async (request, reply): Promise<AnalysisSummary> => {
    const begun = analysis.begin(request.params.id, request.body ?? {});
    reply.code(201);
    return begun;
  });
  app.get<Project>('/api/projects/:id/analysis-issues', async (request): Promise<AnalysisIssues> =>
    analysis.issues(request.params.id),
  );
  app.get<Project>('/api/projects/:id/analysis-settings', async (request): Promise<AnalysisSettingsView> =>
    analysis.settings(request.params.id),
  );
  app.patch<Project>('/api/projects/:id/analysis-settings', async (request): Promise<AnalysisSettingsView> =>
    analysis.updateSettings(request.params.id, request.body ?? {}),
  );

  app.get<One>(one, async ({ params }): Promise<Analysis> =>
    analysis.get(params.id, number(params.analysis)),
  );
  app.post<One>(`${one}/stop`, async ({ params }): Promise<AnalysisSummary> =>
    analysis.stop(params.id, number(params.analysis)),
  );
  app.post<One>(`${one}/retry`, async ({ params }): Promise<AnalysisSummary> =>
    analysis.retry(params.id, number(params.analysis)),
  );
  app.post<One>(`${one}/tasks`, async ({ params, body }): Promise<Analysis> =>
    analysis.createTasks(params.id, number(params.analysis), body ?? {}),
  );
  app.post<One>(`${one}/tasks/leave`, async ({ params }): Promise<Analysis> =>
    analysis.leaveUnstarted(params.id, number(params.analysis)),
  );
  app.patch<Finding>(`${one}/findings/:finding`, async ({ params, body }): Promise<Analysis> =>
    analysis.update(params.id, number(params.analysis), number(params.finding), body ?? {}),
  );
  app.post<Finding>(`${one}/findings/:finding/issue`, async ({ params, body }): Promise<Analysis> =>
    analysis.createIssue(params.id, number(params.analysis), number(params.finding), body ?? {}),
  );
}
