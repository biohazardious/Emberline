import type {
  DockerCleanupResponse,
  DockerCleanupState,
  DockerContainerState,
  DockerOverview,
  DockerOwnerKind,
  DockerProject,
  DockerProjectOwner,
  DockerPublishedPort,
} from '@emberline/protocol';
import { withHint } from '@emberline/protocol';
import { ApiRequestError, errorMessage } from './api';
import { projectPath, runPath } from './projectPaths';
import { t, tServer } from './i18n';

/** The Docker page's groups, in display order. */
export const DOCKER_GROUPS: { kind: DockerOwnerKind; label: string; hint: string }[] = [
  { kind: 'agent', label: t('Agents'), hint: t("Compose projects agents started for their run's worktree.") },
  {
    kind: 'preview',
    label: t('Previews'),
    hint: t('Compose previews of a run (from its Review page) or of a project’s main workspace.'),
  },
  { kind: 'main', label: t('Build & Verify'), hint: t("Run Build & Verify on a project's main workspace.") },
  {
    kind: 'orphan',
    label: t('Leftovers — removed by the automatic cleanup'),
    hint: t('No run or project uses these any more. The cleanup takes up to 10 per pass.'),
  },
];

export interface DockerGroup {
  kind: DockerOwnerKind;
  label: string;
  hint: string;
  projects: DockerProject[];
}

/** The group a project is listed in: its owner kind, but main's container preview is a preview. */
function groupOf(owner: DockerProjectOwner): DockerOwnerKind {
  return owner.kind === 'main' && owner.preview ? 'preview' : owner.kind;
}

/** The project a card names under "All projects": the project's name, "No project" for none (or a name not loaded yet). */
export function dockerProjectLabel(projectId: string | null, names: ReadonlyMap<string, string>): string {
  return (projectId && names.get(projectId)) || t('No project');
}

/** The projects by owner kind, in `DOCKER_GROUPS` order; empty groups are left out. */
export function groupDockerProjects(projects: DockerProject[]): DockerGroup[] {
  return DOCKER_GROUPS.map((g) => ({
    ...g,
    projects: projects.filter((p) => groupOf(p.owner) === g.kind),
  })).filter((g) => g.projects.length > 0);
}

/** The sentence for a page with nothing listed; null when the engine or either listing failed, so "runs nothing" is never claimed without a list. */
export function dockerEmptyText(data: DockerOverview): string | null {
  if (data.error) return null;
  if (data.projectsError || data.containersError) return null;
  return t('Emberline runs no compose projects in the engine right now.');
}

export const DOCKER_CLEANUP_HINT = t(
  'Clean up now works on the whole engine: it removes the leftovers of every project, and untagged images and build cache older than 72 hours.',
);

type RunOwner = Extract<DockerProjectOwner, { kind: 'agent' | 'preview' }>;

/** A run's short name: its ticket key, else its title, else "run <id8>". */
export function runOwnerName(owner: RunOwner): string {
  return owner.ticketKey ?? owner.runTitle ?? t('run {id}', { id: owner.runId.slice(0, 8) });
}

export interface OwnerSummary {
  prefix: string;
  /** The linked part; null for a leftover. */
  text: string | null;
  detail: string | null;
  href: string | null;
}

/** Who a project belongs to, with a link to the run's Review page or the project's board. */
export function ownerSummary(owner: DockerProjectOwner): OwnerSummary {
  switch (owner.kind) {
    case 'agent':
    case 'preview': {
      const detail = [owner.ticketKey ? owner.ticketTitle : null, owner.projectName]
        .filter(Boolean)
        .join(', ');
      return {
        prefix: owner.kind === 'agent' ? t('Agent of') : t('Preview of'),
        text: runOwnerName(owner),
        detail: detail || null,
        href: runPath(owner.runId),
      };
    }
    case 'main':
      return {
        prefix: owner.preview ? t('Preview of main in') : t('Build & Verify of'),
        text: owner.projectName,
        detail: null,
        href: projectPath(owner.projectId),
      };
    case 'orphan':
      return { prefix: t('No run or project uses it'), text: null, detail: null, href: null };
  }
}

export type Tone = 'ok' | 'warn' | 'bad' | 'soft';

export function ownerBadges(owner: DockerProjectOwner): { text: string; tone: Tone }[] {
  if (owner.kind !== 'agent' && owner.kind !== 'preview') return [];
  if (owner.live) return [{ text: t('agent running'), tone: 'warn' }];
  if (owner.inReview) return [{ text: t('in review'), tone: 'soft' }];
  return [];
}

export type DockerAction = 'stop' | 'remove';

/**
 * The actions a project offers. A leftover only gets Remove: a stopped one keeps its volumes, and
 * with no containers left the cleanup can no longer find it (core refuses that Stop too).
 */
export function actionsFor(owner: DockerProjectOwner): DockerAction[] {
  return owner.kind === 'orphan' ? ['remove'] : ['stop', 'remove'];
}

/** The page's "Stopped/Removed <name>." line. */
export interface DockerDone {
  project: string;
  text: string;
}

/** The done line still describes the page until that project is listed again (something started it anew). */
export function doneStillCurrent(done: DockerDone | null, projects: DockerProject[]): boolean {
  return done !== null && !projects.some((p) => p.name === done.project);
}

/** The inline confirm row of Stop / Remove. A live agent only warns: a person may need to stop a runaway container. */
export function confirmText(
  project: DockerProject,
  action: DockerAction,
): { question: string; warning: string | null } {
  const { owner } = project;
  let question =
    action === 'stop'
      ? t('Stop {name}? Its containers are taken down; volumes and images stay.', { name: project.name })
      : t('Remove {name}? Its containers, volumes and the images it built are deleted.', {
          name: project.name,
        });
  if (owner.kind === 'preview') question += t(" The run's compose preview stops if it is running.");
  if (owner.kind === 'main' && owner.preview)
    question += t(" Main's container preview stops if it is running.");
  const warning =
    owner.kind === 'agent' && owner.live
      ? t('The agent of {runOwnerName} is running and may be using it.', {
          runOwnerName: runOwnerName(owner),
        })
      : null;
  return { question, warning };
}

/** The inline result of Clean up now; `ok` false when the engine could not be listed. */
export function cleanupResultText(res: DockerCleanupResponse): { text: string; ok: boolean } {
  const pruned = res.pruned ? t('images were pruned.') : t('images were not pruned.');
  if (!res.listed)
    return {
      text: t("Couldn't list projects: {error}; {pruned}", {
        error: res.error ?? t('unknown error'),
        pruned,
      }),
      ok: false,
    };
  const names = res.removed.length ? ` (${res.removed.join(', ')})` : '';
  return {
    text:
      res.removed.length === 1
        ? t('Removed {count} project{names}; {pruned}', { count: res.removed.length, names, pruned })
        : t('Removed {count} projects{names}; {pruned}', { count: res.removed.length, names, pruned }),
    ok: true,
  };
}

/** The engine card's cleanup lines; `ago` formats an ISO time ("5m ago"). */
export function cleanupLines(
  cleanup: DockerCleanupState,
  ago: (iso: string) => string,
): { sweep: string; prune: string } {
  return {
    sweep: cleanup.lastSweepAt
      ? cleanup.lastSweepRemoved.length === 1
        ? t('Last cleanup {ago}: removed {count} project.', {
            ago: ago(cleanup.lastSweepAt),
            count: cleanup.lastSweepRemoved.length,
          })
        : t('Last cleanup {ago}: removed {count} projects.', {
            ago: ago(cleanup.lastSweepAt),
            count: cleanup.lastSweepRemoved.length,
          })
      : t('No cleanup has run since Emberline started.'),
    prune: pruneLine(cleanup, ago),
  };
}

function pruneLine(cleanup: DockerCleanupState, ago: (iso: string) => string): string {
  const ok = cleanup.lastPruneOkAt
    ? t('Images last pruned {ago}.', { ago: ago(cleanup.lastPruneOkAt) })
    : t('Images not pruned yet.');
  // The latest attempt failed when it is not also the latest success.
  if (cleanup.lastPruneAt && cleanup.lastPruneAt !== cleanup.lastPruneOkAt) {
    return t('Image prune last ran {ago} (failed). {ok}', { ago: ago(cleanup.lastPruneAt), ok });
  }
  return ok;
}

/** An action's error: the message (with the engine-off hint as its own sentence) and the failed command's output, shown as text. */
export function dockerErrorDetails(error: unknown): { message: string; output: string | null } {
  if (error instanceof ApiRequestError) {
    const hint = typeof error.data.hint === 'string' ? error.data.hint : null;
    const output = typeof error.data.output === 'string' && error.data.output ? error.data.output : null;
    return { message: hint ? withHint(error.message, tServer(hint)) : error.message, output };
  }
  return { message: errorMessage(error), output: null };
}

export function containerStateTone(state: DockerContainerState): Exclude<Tone, 'soft'> | null {
  switch (state) {
    case 'running':
      return 'ok';
    case 'restarting':
    case 'paused':
    case 'created':
      return 'warn';
    case 'exited':
    case 'dead':
      return 'bad';
    case 'unknown':
      return null;
  }
}

/** `compose ls` status ("running(2)", "running(1), exited(1)"): all running ok, some running or not started warn, all stopped bad. */
export function projectStatusTone(status: string | null): Exclude<Tone, 'soft'> | null {
  if (!status) return null;
  const states = status.split(',').map((s) => s.trim().replace(/\(.*$/, ''));
  if (states.every((s) => s === 'running')) return 'ok';
  if (states.every((s) => s === 'exited' || s === 'dead')) return 'bad';
  return 'warn';
}

/** A published port: a link only when core gave it a URL (ports outside the engine's preview range are not on the host). */
export function portLink(port: DockerPublishedPort): { text: string; href: string | null } {
  return { text: `:${port.port}`, href: port.url };
}

export function projectServices(project: DockerProject): string[] {
  return [...new Set(project.containers.map((c) => c.service).filter((s): s is string => !!s))].sort();
}
