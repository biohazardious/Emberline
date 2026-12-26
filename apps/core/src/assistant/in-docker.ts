/**
 * "Run it in Docker" from the chat, from start to finish: what a project still lacks for it, the switch
 * of its preview to the container, and the start. It never falls back to a start without Docker.
 */
import { existsSync } from 'node:fs';
import path from 'node:path';
import {
  type ContainerPreviewDiffResponse,
  type ContainerPreviewOptionsResponse,
  type ContainerPreviewService,
  isComposeService,
  type MainPreviewStatus,
} from '@emberline/protocol';
import type { Db } from '../db/index.js';
import type { DockerEngine } from '../docker/engine.js';
import { conflict } from '../errors.js';
import { engineUnavailableText, NO_COMPOSE_FILE_TEXT } from '../worktree-config/container-preview.js';
import { approvedPreviewService } from '../worktree-config/load.js';
import type { Call } from './actions.js';

export type DockerPlan =
  /** An agent has to write its Docker files, or repair them, first. */
  | { step: 'files' }
  /** They are there; the preview still has to be switched to the container. */
  | { step: 'switch'; file: ContainerPreviewOptionsResponse['file'] & string; service: string; port: number }
  | { step: 'start' };

/** What databases, caches and queues listen on: never the app. */
const NOT_AN_APP = new Set([1433, 1521, 3306, 5432, 5672, 6379, 9042, 9092, 11211, 27017]);
const APP_NAMES = ['web', 'app', 'api', 'frontend', 'server'];

/** The service a person opens, and its port. */
export function appService(
  services: readonly ContainerPreviewService[],
): { service: string; port: number } | null {
  const open = services.flatMap(({ name, ports }) => {
    const port = ports.find((p) => !NOT_AN_APP.has(p));
    return port === undefined ? [] : [{ service: name, port }];
  });
  for (const name of APP_NAMES) {
    const found = open.find((s) => s.service === name);
    if (found) return found;
  }
  return open[0] ?? null;
}

/** Throws in plain words when Docker cannot be used now. */
export async function planDocker(
  { db, docker, call }: { db: Db; docker: DockerEngine; call: Call },
  project: { id: string; path: string },
): Promise<DockerPlan> {
  await docker.ready();
  if (!docker.status.available) throw conflict(engineUnavailableText(docker.status), 'docker_unavailable');
  const approved = approvedPreviewService(db, project.id);
  if (approved && isComposeService(approved))
    return { step: existsSync(path.join(project.path, approved.compose.file)) ? 'start' : 'files' };
  const { available, reason, file, services } = await call<ContainerPreviewOptionsResponse>(
    'GET',
    `/api/projects/${project.id}/container-preview`,
  );
  if (!file && reason === NO_COMPOSE_FILE_TEXT) return { step: 'files' };
  if (!available || !file) throw conflict(reason ?? 'The container preview cannot be set up now.');
  const app = appService(services);
  return app ? { step: 'switch', file, ...app } : { step: 'files' };
}

/** Switches the preview to the container when it has to, and starts it; one that runs in Docker already stays. */
export async function startInDocker(
  call: Call,
  projectId: string,
  plan: Exclude<DockerPlan, { step: 'files' }>,
): Promise<void> {
  const base = `/api/projects/${projectId}`;
  if (plan.step === 'switch') {
    const { file, service, port } = plan;
    const { baseSha256 } = await call<ContainerPreviewDiffResponse>(
      'POST',
      `${base}/container-preview/diff`,
      {
        file,
        service,
        port,
      },
    );
    await call('POST', `${base}/container-preview`, { file, service, port, baseSha256 });
  }
  const { kind, status } = await call<MainPreviewStatus>('GET', `${base}/preview`);
  if (kind === 'compose' && (status === 'running' || status === 'starting')) return;
  await call('POST', `${base}/preview/start`, { docker: true });
}
