import path from 'node:path';
import {
  type BrowserUrlResponse,
  BrowserActionBody,
  type BrowserViewportSnapshot,
  type Project,
  UndoWorkspaceFileOperationBody,
  UploadWorkspaceFilesBody,
  type UploadWorkspaceFilesResponse,
  type WorkspaceFileContentResponse,
  type WorkspaceFileListUpdate,
  WorkspaceFileOperationBody,
  type WorkspaceFileOperationResponse,
  type WorkspaceTextSearchResponse,
  FILE_TEXT_SEARCH_MAX,
  FILE_TEXT_SEARCH_MIN,
  WriteWorkspaceFileBody,
  isWorktreeYmlPath,
  WORKTREE_CONFIG_CODES,
  WORKTREE_YML_EDIT_IN_SETTINGS,
} from '@emberline/protocol';
import { eq, inArray } from 'drizzle-orm';
import type { FastifyInstance, FastifyReply } from 'fastify';
import { projects } from '../db/schema.js';
import { realWorkspace } from '../outputs/safe-fs.js';
import { badRequest, conflict, HttpError, notFound } from '../errors.js';
import {
  browserFilesFor,
  isBrowsableUrl,
  RUNNER_BROWSER_DIR,
  runnerBrowserDaemon,
  withPictureId,
  withRunActivity,
} from '../factory/browser-daemon.js';
import { projectPasswordMask } from '../test-accounts/store.js';
import { type BrowserTabOptions, ProjectBrowserTabs } from '../factory/project-browser-tabs.js';
import {
  captureBrowserViewportSnapshot,
  exportProjectTarGz,
  searchWorkspaceFiles,
  readWorkspaceFileContent,
  readWorkspaceFileRaw,
  serveWorkspaceDemoAsset,
  uploadWorkspaceFiles,
  writeWorkspaceFileContent,
} from '../factory/service.js';
import { FileOperations } from '../factory/file-operations.js';
import { RecentLists } from '../factory/recent-lists.js';
import { DemoTokens, demoBasePath, UI_DEMO_TOKEN_TTL_MS } from '../demo-token.js';
import {
  contentDisposition,
  EDITOR_BODY_LIMIT,
  UNTRUSTED_CONTENT_CSP,
  UPLOAD_BODY_LIMIT,
} from '../security-headers.js';
import type { CoreDeps } from '../server.js';
import { agentDemoUrl as sharedAgentDemoUrl, demoWorkspacePath } from '../factory/demo-target.js';
import { resolveBrowserUrl, runningPreviewUrl } from '../runs/browser-url.js';
import { toProject } from './projects.js';

/** A project's files, its demo pages and the live browser. */
export function registerProjectWorkspaceRoutes(
  app: FastifyInstance,
  { db, config, ptyd, runs }: Pick<CoreDeps, 'db' | 'config' | 'ptyd' | 'runs'>,
): { fileOperations: FileOperations; browserTabs: ProjectBrowserTabs } {
  const browserTabs = new ProjectBrowserTabs(
    (opts) => runnerBrowserDaemon(ptyd, RUNNER_BROWSER_DIR, { ...opts, files: browserFilesFor(config) }),
    (ids) =>
      new Set(
        db
          .select({ id: projects.id })
          .from(projects)
          .where(inArray(projects.id, ids))
          .all()
          .map((r) => r.id),
      ),
  );
  /**
   * The Live Browser follows an agent's tab only while this project is the only one whose agent uses
   * a browser; it shows the tab at the agent's last navigation when there is one.
   */
  const browserTabOptions = (projectId: string, targetId: string, defaultUrl: string): BrowserTabOptions => {
    const act = runs.browserAgentActivity();
    return {
      defaultUrl,
      previewUrl: () =>
        runningPreviewUrl(
          { db, config, runPreviewStatus: (id) => runs.previewStatus(id), mainPreviews: runs.mainPreviews },
          projectId,
          targetId,
        ),
      follow: act.size === 1 && act.has(projectId),
      agentHere: act.has(projectId),
      agentUrl: act.get(projectId)?.lastUrl ?? null,
    };
  };

  const demoTokens = new DemoTokens(db);

  // Where the runner's browser opens a target's preview, as the runner sees it (Live Browser).
  app.get<{ Params: { id: string }; Querystring: { target?: string } }>(
    '/api/projects/:id/browser-url',
    async (request): Promise<BrowserUrlResponse> =>
      resolveBrowserUrl(
        {
          db,
          config,
          runPreviewStatus: (runId) => runs.previewStatus(runId),
          mainPreviews: runs.mainPreviews,
          demoTokens,
        },
        request.params.id,
        typeof request.query.target === 'string' ? request.query.target : undefined,
      ),
  );

  /** URL agents and the runner browser use to reach the demo (no session cookie there). */
  const agentDemoUrl = (projectId: string, targetId: string) =>
    sharedAgentDemoUrl(config, demoTokens, projectId, targetId);

  // Authenticated entry point: hands the browser a short-lived capability URL. Demo documents run
  // sandboxed with an opaque origin, so they cannot reuse the session to call the API.
  const redirectToDemo = (
    projectId: string,
    targetId: string,
    subPath: string,
    rawUrl: string,
    reply: FastifyReply,
  ) => {
    if (!demoWorkspacePath(db, projectId, targetId)) throw notFound('no such demo target');
    const token = demoTokens.mint({ projectId, targetId }, UI_DEMO_TOKEN_TTL_MS);
    const query = rawUrl.includes('?') ? rawUrl.slice(rawUrl.indexOf('?')) : '';
    return reply.redirect(`${demoBasePath(token)}${subPath.replace(/^\/+/, '')}${query}`);
  };

  app.get<{ Params: { id: string; targetId: string } }>(
    '/api/projects/:id/demo/:targetId',
    async (request, reply) =>
      redirectToDemo(request.params.id, request.params.targetId, '', request.url, reply),
  );

  app.get<{ Params: { id: string; targetId: string; '*': string } }>(
    '/api/projects/:id/demo/:targetId/*',
    async (request, reply) =>
      redirectToDemo(
        request.params.id,
        request.params.targetId,
        request.params['*'] ?? '',
        request.url,
        reply,
      ),
  );

  const serveDemo = async (token: string, subPath: string, reply: FastifyReply) => {
    const target = demoTokens.verify(token);
    const workspacePath = target ? demoWorkspacePath(db, target.projectId, target.targetId) : null;
    if (!workspacePath) throw notFound('demo link expired or unknown');
    const result = await serveWorkspaceDemoAsset({
      workspacePath,
      demoBaseHref: demoBasePath(token),
      subPath,
    });
    return (
      reply
        .code(result.status)
        .header('content-type', result.contentType)
        .header('content-security-policy', UNTRUSTED_CONTENT_CSP)
        // Module scripts and fetches from the sandboxed (opaque-origin) document are CORS requests.
        .header('access-control-allow-origin', '*')
        .header('cache-control', 'no-store')
        .send(result.body)
    );
  };

  app.get<{ Params: { token: string } }>('/api/demo/:token', async (request, reply) =>
    serveDemo(request.params.token, '', reply),
  );

  app.get<{ Params: { token: string; '*': string } }>('/api/demo/:token/*', async (request, reply) =>
    serveDemo(request.params.token, request.params['*'] ?? '', reply),
  );

  const fileOperations = new FileOperations(config.workspacesDir);
  app.addHook('onListen', async () => fileOperations.start());
  app.addHook('onClose', async () => fileOperations.stop());

  const recentLists = new RecentLists();
  app.addHook('onResponse', async (request) => {
    if (request.method !== 'GET' && request.url.includes('/files')) recentLists.clear();
  });

  const resolveProjectTargetPath = (
    projectId: string,
    targetId = 'main',
  ): { project: Project; workspacePath: string } => {
    const row = db.select().from(projects).where(eq(projects.id, projectId)).get();
    if (!row) throw notFound('no such project');
    const project = toProject(row);
    if (!targetId || targetId === 'main') {
      return { project, workspacePath: project.path };
    }
    const run = runs.placeOf(targetId);
    if (run?.projectId !== project.id) throw notFound('no such run target for this project');
    return { project, workspacePath: run.worktreePath };
  };

  app.get<{ Params: { id: string }; Querystring: { targetId?: string; have?: string; now?: string } }>(
    '/api/projects/:id/files',
    async (request): Promise<WorkspaceFileListUpdate> => {
      const targetId = request.query.targetId ?? 'main';
      const { workspacePath } = resolveProjectTargetPath(request.params.id, targetId);
      const { have, now } = request.query;
      // `now`: a person asked, not the page by itself.
      const recent = have !== undefined && now === undefined;
      const { entries, version } = await recentLists.of(workspacePath, recent);
      return have === version ? { unchanged: true } : { targetId, workspacePath, entries, version };
    },
  );

  app.get<{ Params: { id: string }; Querystring: { targetId?: string; text?: string } }>(
    '/api/projects/:id/files/search',
    async (request, reply): Promise<WorkspaceTextSearchResponse> => {
      const text = request.query.text?.trim() ?? '';
      if (text.length < FILE_TEXT_SEARCH_MIN || text.length > FILE_TEXT_SEARCH_MAX)
        throw badRequest(`write ${FILE_TEXT_SEARCH_MIN} to ${FILE_TEXT_SEARCH_MAX} characters to look for`);
      const { workspacePath } = resolveProjectTargetPath(request.params.id, request.query.targetId);
      return searchWorkspaceFiles(workspacePath, text, () => reply.raw.destroyed);
    },
  );

  app.get<{ Params: { id: string }; Querystring: { targetId?: string; path?: string } }>(
    '/api/projects/:id/files/content',
    async (request): Promise<WorkspaceFileContentResponse> => {
      const targetId = request.query.targetId ?? 'main';
      const relPath = request.query.path;
      if (!relPath) throw badRequest('missing path query parameter');
      const { workspacePath } = resolveProjectTargetPath(request.params.id, targetId);
      try {
        return await readWorkspaceFileContent(workspacePath, targetId, relPath);
      } catch (err) {
        throw badRequest((err as Error).message);
      }
    },
  );

  app.put<{ Params: { id: string } }>(
    '/api/projects/:id/files/content',
    { bodyLimit: EDITOR_BODY_LIMIT },
    async (request): Promise<WorkspaceFileContentResponse> => {
      const body = WriteWorkspaceFileBody.parse(request.body);
      const { workspacePath } = resolveProjectTargetPath(request.params.id, body.targetId);
      if (isWorktreeYmlPath(body.path)) {
        throw conflict(WORKTREE_YML_EDIT_IN_SETTINGS, WORKTREE_CONFIG_CODES.editInSettings);
      }
      try {
        return await writeWorkspaceFileContent(
          workspacePath,
          body.targetId,
          body.path,
          body.content,
          body.version,
        );
      } catch (err) {
        throw err instanceof HttpError ? err : badRequest((err as Error).message);
      }
    },
  );

  app.post<{ Params: { id: string } }>(
    '/api/projects/:id/files/operations',
    { bodyLimit: EDITOR_BODY_LIMIT },
    async (request): Promise<WorkspaceFileOperationResponse> => {
      const { targetId, operation } = WorkspaceFileOperationBody.parse(request.body);
      const { project, workspacePath } = resolveProjectTargetPath(request.params.id, targetId);
      return fileOperations.apply({ projectId: project.id, targetId, workspacePath }, operation);
    },
  );

  app.post<{ Params: { id: string } }>(
    '/api/projects/:id/files/operations/undo',
    async (request): Promise<WorkspaceFileOperationResponse> => {
      const { targetId, undoId } = UndoWorkspaceFileOperationBody.parse(request.body);
      const { project, workspacePath } = resolveProjectTargetPath(request.params.id, targetId);
      return fileOperations.undo({ projectId: project.id, targetId, workspacePath }, undoId);
    },
  );

  app.get<{ Params: { id: string }; Querystring: { targetId?: string; path?: string; inline?: string } }>(
    '/api/projects/:id/files/download',
    async (request, reply) => {
      const targetId = request.query.targetId ?? 'main';
      const relPath = request.query.path;
      if (!relPath) throw badRequest('missing path query parameter');
      const { workspacePath } = resolveProjectTargetPath(request.params.id, targetId);
      try {
        const raw = await readWorkspaceFileRaw(workspacePath, relPath);
        const disposition = request.query.inline === '1' ? 'inline' : 'attachment';
        return reply
          .header('content-type', raw.contentType)
          .header('content-length', String(raw.sizeBytes))
          .header('content-disposition', contentDisposition(disposition, raw.fileName))
          .header('content-security-policy', UNTRUSTED_CONTENT_CSP)
          .send(raw.stream);
      } catch (err) {
        throw badRequest((err as Error).message);
      }
    },
  );

  app.post<{ Params: { id: string } }>(
    '/api/projects/:id/files/upload',
    { bodyLimit: UPLOAD_BODY_LIMIT },
    async (request): Promise<UploadWorkspaceFilesResponse> => {
      const body = UploadWorkspaceFilesBody.parse(request.body);
      const { workspacePath } = resolveProjectTargetPath(request.params.id, body.targetId);
      if (body.files.some((file) => isWorktreeYmlPath(file.path))) {
        throw conflict(WORKTREE_YML_EDIT_IN_SETTINGS, WORKTREE_CONFIG_CODES.editInSettings);
      }
      try {
        return await uploadWorkspaceFiles(workspacePath, body.targetId, body.files, body.onConflict);
      } catch (err) {
        throw err instanceof HttpError ? err : badRequest((err as Error).message);
      }
    },
  );

  app.get<{ Params: { id: string }; Querystring: { targetId?: string } }>(
    '/api/projects/:id/export.tar.gz',
    async (request, reply) => {
      const targetId = request.query.targetId ?? 'main';
      const { project, workspacePath } = resolveProjectTargetPath(request.params.id, targetId);
      const root = await realWorkspace(workspacePath).catch(() => {
        throw notFound('the files of this version are not there any more');
      });
      const archive = await exportProjectTarGz(root);
      const name = targetId === 'main' ? project.slug : `${project.slug}-${path.basename(root)}`;
      return reply
        .header('content-type', 'application/gzip')
        .header('content-disposition', contentDisposition('attachment', `${name}.tar.gz`))
        .send(archive);
    },
  );

  /** Steps noted before a test account was saved, and those of scripts, may still show its password. */
  const withoutPasswords = (projectId: string, snap: BrowserViewportSnapshot): BrowserViewportSnapshot => {
    const mask = projectPasswordMask(db, projectId);
    return {
      ...snap,
      agentActions: snap.agentActions?.map((a) => ({ ...a, summary: mask(a.summary) })),
    };
  };

  app.get<{ Params: { id: string }; Querystring: { targetId?: string; run?: string; have?: string } }>(
    '/api/projects/:id/browser-viewport',
    async (request): Promise<BrowserViewportSnapshot> => {
      const targetId = request.query.targetId ?? 'main';
      const { project } = resolveProjectTargetPath(request.params.id, targetId);
      const demoUrl = agentDemoUrl(project.id, targetId);
      const { actions: agentActions, agentActive } = runs.listBrowserAgentActions(project.id);
      const runnerSnap = await browserTabs.state(project.id, {
        ...browserTabOptions(project.id, targetId, demoUrl),
        // The page of one run, for that run's own page; Code, Browser shows the project's.
        ...(request.query.run && targetId !== 'main' ? { runUrl: runs.browserUrlOf(targetId) } : {}),
      });
      const snap = runnerSnap
        ? withRunActivity(runnerSnap, agentActions, agentActive)
        : { ...(await captureBrowserViewportSnapshot({ targetUrl: demoUrl })), agentActions, agentActive };
      return withPictureId(withoutPasswords(project.id, snap), request.query.have);
    },
  );

  app.post<{ Params: { id: string } }>(
    '/api/projects/:id/browser-action',
    async (request): Promise<BrowserViewportSnapshot> => {
      const body = BrowserActionBody.parse(request.body);
      if (body.url !== undefined && !isBrowsableUrl(body.url)) {
        throw badRequest('only http(s) URLs can be opened in the live browser');
      }
      const targetId = body.targetId ?? 'main';
      const { project } = resolveProjectTargetPath(request.params.id, targetId);
      const demoUrl = agentDemoUrl(project.id, targetId);
      const { actions: agentActions, agentActive } = runs.listBrowserAgentActions(project.id);
      const runnerSnap = await browserTabs.action(
        project.id,
        body,
        browserTabOptions(project.id, targetId, demoUrl),
      );
      const snap = runnerSnap
        ? withRunActivity(runnerSnap, agentActions, agentActive)
        : {
            ...(await captureBrowserViewportSnapshot({ targetUrl: body.url ?? demoUrl })),
            agentActions,
            agentActive,
          };
      return withPictureId(withoutPasswords(project.id, snap));
    },
  );
  return { fileOperations, browserTabs };
}
