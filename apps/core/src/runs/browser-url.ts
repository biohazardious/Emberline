/**
 * Where the runner's browser opens a target's preview (Live Browser, an agent's preview tool), as
 * the runner sees it. It runs on the compose network, so a container preview answers on the
 * engine's name at its published port, a command preview on the runner's own localhost, and core at
 * `config.hookUrl`. Never the browser-facing URL (`previewUrl`) and never `localhost:7420`.
 */
import { appPageUrl, type BrowserUrlResponse, type RunPreviewStatus } from '@emberline/protocol';
import { eq } from 'drizzle-orm';
import type { CoreConfig } from '../config.js';
import type { Db } from '../db/index.js';
import { appPort } from '../previews/password.js';
import { projects } from '../db/schema.js';
import { DemoTokens } from '../demo-token.js';
import { engineHostName } from '../docker/compose.js';
import { badRequest, notFound } from '../errors.js';
import { agentDemoUrl, demoWorkspacePath } from '../factory/demo-target.js';
import { detectDemoEntryRelPath } from '../factory/workspace-status.js';
import type { MainPreviews } from './main-preview.js';

/** The app runs, but a browser that opens it shows an error. */
const NO_ROOT_PAGE = 'the app runs, but nothing answers at its root address: open one of its endpoints';

/** Where the runner reaches a running preview by the port its app listens on (`appPort`): a compose one on the engine's name, a command one on its own localhost. */
export function runnerPreviewUrl(
  kind: 'compose' | 'command',
  port: number,
  dockerHost: string | null | undefined,
): string {
  return kind === 'compose'
    ? `http://${engineHostName(dockerHost ?? '')}:${port}/`
    : `http://localhost:${port}/`;
}

export interface BrowserUrlDeps {
  db: Db;
  config: Pick<CoreConfig, 'hookUrl' | 'dockerHost'>;
  /** Run previews' status (RunService.previewStatus). */
  runPreviewStatus: (runId: string) => Promise<RunPreviewStatus>;
  mainPreviews: Pick<MainPreviews, 'status'>;
  /** Mints the agent demo token; a fresh one on the same database when omitted. */
  demoTokens?: DemoTokens;
}

/** The runner-side URL of the target's preview while it runs; null when none does. */
export async function runningPreviewUrl(
  deps: Pick<BrowserUrlDeps, 'db' | 'config' | 'runPreviewStatus' | 'mainPreviews'>,
  projectId: string,
  target: string,
): Promise<string | null> {
  const preview =
    target === 'main' ? await deps.mainPreviews.status(projectId) : await deps.runPreviewStatus(target);
  return preview.status === 'running' && preview.port
    ? appPageUrl(
        runnerPreviewUrl(preview.kind, appPort(deps.db, preview.port), deps.config.dockerHost),
        preview.pages?.path,
      )
    : null;
}

/**
 * The runner-side URL of `target` ('main' or a run id of the project): a running compose preview →
 * `http://<engine host>:<port>/`; a running command preview of a run → `http://localhost:<port>/`;
 * otherwise the token demo URL `${hookUrl}/api/demo/<token>/` (7-day agent token), or `url: null`
 * when the target has no demo entry. 400 without a target, 404 for an unknown project or a run
 * that is not one of the project's.
 */
export async function resolveBrowserUrl(
  deps: BrowserUrlDeps,
  projectId: string,
  target: string | undefined,
): Promise<BrowserUrlResponse> {
  if (!target) throw badRequest('target is required: main or a run id of this project');
  const project = deps.db.select({ id: projects.id }).from(projects).where(eq(projects.id, projectId)).get();
  if (!project) throw notFound('no such project');
  const workspacePath = demoWorkspacePath(deps.db, project.id, target);
  if (workspacePath === null) throw notFound('no such run in this project');
  const preview: Pick<RunPreviewStatus, 'status' | 'kind' | 'port' | 'pages'> =
    target === 'main' ? await deps.mainPreviews.status(project.id) : await deps.runPreviewStatus(target);

  if (preview.status === 'running' && preview.port) {
    const root = runnerPreviewUrl(preview.kind, appPort(deps.db, preview.port), deps.config.dockerHost);
    const { pages } = preview;
    return {
      url: appPageUrl(root, pages?.path),
      kind: preview.kind,
      ...(pages ? { endpoints: pages.endpoints } : {}),
      ...(pages?.path === null ? { note: NO_ROOT_PAGE } : {}),
    };
  }

  const note =
    preview.kind === 'compose' && preview.status === 'starting'
      ? 'the container preview is still starting; this is the static build'
      : undefined;
  if (!(await detectDemoEntryRelPath(workspacePath))) {
    return {
      url: null,
      kind: 'static',
      note: note ?? 'no preview is running and there is no demo build yet: run Build & Verify',
    };
  }
  const url = agentDemoUrl(deps.config, deps.demoTokens ?? new DemoTokens(deps.db), project.id, target);
  return { url, kind: 'static', ...(note ? { note } : {}) };
}
