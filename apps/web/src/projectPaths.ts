import { t } from './i18n';
/** `/projects/<id>` plus the rest of the path, without query or hash. */
const PROJECT_PATH = /^\/projects\/([^/?#]+)(\/[^?#]*)?/;

export function projectIdFromPath(path: string): string | null {
  return PROJECT_PATH.exec(path)?.[1] ?? null;
}

export function switchProjectPath(path: string, targetId: string): string | null {
  const match = PROJECT_PATH.exec(path);
  if (!match) return null;
  return `/projects/${encodeURIComponent(targetId)}${match[2] ?? ''}`;
}

export function resolveActiveProjectId(
  projectIds: readonly string[],
  candidates: { fromUrl: string | null; stored: string | null; server: string | null | undefined },
): string | null | undefined {
  if (projectIds.length === 0) return null;
  const known = (id: string | null | undefined): id is string => Boolean(id) && projectIds.includes(id!);
  if (known(candidates.fromUrl)) return candidates.fromUrl;
  if (known(candidates.stored)) return candidates.stored;
  if (candidates.server === undefined) return undefined;
  return known(candidates.server) ? candidates.server : projectIds[0]!;
}

/** How long pages wait for the server's stored choice before the local fallback (as when it fails). */
export const SERVER_CHOICE_WAIT_MS = 5_000;

/** The active project from the URL, this browser, and the server's choice; `remember` is false for a fallback after a failed server read. */
export function resolveActiveProject(
  projectIds: readonly string[],
  c: {
    fromUrl: string | null;
    stored: string | null;
    server: string | null | undefined;
    serverFailed: boolean;
  },
): { id: string | null | undefined; remember: boolean } {
  if (c.serverFailed && c.server === undefined) {
    const local = resolveActiveProjectId(projectIds, { ...c, server: null });
    return { id: local, remember: local === c.fromUrl || local === c.stored };
  }
  return { id: resolveActiveProjectId(projectIds, c), remember: true };
}

/** The pages an open project has, in the sidebar's order. */
export const PROJECT_PAGES = [
  { id: 'tasks', label: t('Tasks') },
  { id: 'code', label: t('Code') },
  { id: 'analysis', label: t('Analysis') },
  { id: 'git', label: 'Git' },
  { id: 'settings', label: t('Project settings') },
] as const;
export type ProjectPage = (typeof PROJECT_PAGES)[number]['id'];

/** The project page that a run or a terminal is marked under: neither is a page of its own there. */
export const pageInside = (location: string): ProjectPage | null =>
  location.startsWith('/runs/') ? 'tasks' : location.startsWith('/terminals/') ? 'code' : null;

/** The address of a project's page; `query` picks a view of it, or a task or run on it. */
export function projectPath(
  projectId: string,
  page: ProjectPage = 'tasks',
  query: Record<string, string | null | undefined> = {},
): string {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(query)) if (value) params.set(key, value);
  const search = params.toString();
  return `/projects/${encodeURIComponent(projectId)}/${page}${search ? `?${search}` : ''}`;
}

export const groupPath = (groupId: string): string => `/groups/${encodeURIComponent(groupId)}`;

export const taskPath = (projectId: string, ticketId: string): string =>
  projectPath(projectId, 'tasks', { ticket: ticketId });

export const RUN_VIEWS = ['activity', 'changes', 'terminal'] as const;
export type RunView = (typeof RUN_VIEWS)[number];

/** The address of a run; without a view it opens on what it can show best. */
export const runPath = (runId: string, view?: RunView): string =>
  `/runs/${encodeURIComponent(runId)}${view ? `?view=${view}` : ''}`;

/** Old project pages that are now a view of Tasks or Code. */
const MOVED_PROJECT_PAGES: Record<string, { page: ProjectPage; view?: string }> = {
  board: { page: 'tasks' },
  roadmap: { page: 'tasks', view: 'plan' },
  outputs: { page: 'code', view: 'builds' },
  browser: { page: 'code', view: 'browser' },
};

/**
 * Where an address from before 0.11 lives now, or null when it did not move. What it named (a task,
 * a run) goes along. `activeProjectId`: the project the old Overview showed.
 */
export function movedPath(path: string, search: string, activeProjectId?: string | null): string | null {
  const params = new URLSearchParams(search);
  switch (path) {
    case '/inbox':
      return '/';
    case '/fleet':
      return '/running';
    case '/docker':
      return '/settings?tab=docker';
    case '/': {
      if (params.get('view') === 'watch') return '/running';
      const section = params.get('section');
      if (section === null) return null;
      if (section === 'system') return '/settings?tab=quota';
      if (section === 'roadmap' && activeProjectId)
        return projectPath(activeProjectId, 'tasks', { view: 'plan' });
      if (section === 'automation' && activeProjectId) return projectPath(activeProjectId, 'settings');
      return '/';
    }
  }
  const review = /^\/runs\/([^/]+)\/review\/?$/.exec(path);
  if (review) return runPath(decodeURIComponent(review[1]!), 'changes');
  const match = /^\/projects\/([^/]+)(?:\/([^/]+))?\/?$/.exec(path);
  if (!match) return null;
  const id = decodeURIComponent(match[1]!);
  if (!match[2]) return projectPath(id);
  const moved = Object.hasOwn(MOVED_PROJECT_PAGES, match[2]) ? MOVED_PROJECT_PAGES[match[2]]! : null;
  return moved && projectPath(id, moved.page, { ...Object.fromEntries(params), view: moved.view });
}
