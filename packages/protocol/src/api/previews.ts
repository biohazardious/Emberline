/** API contracts: per-worktree preview environments (Phase 2.3). */
import { z } from 'zod';

/** Whether the preview's app lets the Live Browser frame it, from its response headers. */
export const PreviewFraming = z.object({
  state: z.enum(['allowed', 'refused', 'unknown']),
  reason: z.string().nullable(),
});
export type PreviewFraming = z.infer<typeof PreviewFraming>;

/** A project of the group that the previewed one uses, itself or through another one. */
export const PreviewUse = z.object({
  projectId: z.string(),
  name: z.string(),
  /** Its preview from main, as this preview uses it: `stopped` until a start brings it up. */
  status: z.enum(['stopped', 'starting', 'running', 'exited', 'failed']),
  url: z.string().nullable(),
  /** The variable that tells the previewed app its address; null for one it uses only through another. */
  variable: z.string().nullable(),
  /**
   * Why a start leaves it out: nothing to preview in main, it allows only local models while the
   * previewed project may use the cloud, or the last start had no room for it, because the server was
   * short of memory or of preview ports.
   */
  leftOut: z.enum(['no_preview', 'local_only', 'memory', 'ports']).optional(),
});
export type PreviewUse = z.infer<typeof PreviewUse>;

/**
 * The variable a preview gets the address of each project in: `EMBERLINE_URL_` and the project's
 * name. `projects` are all of the group, in its order, so that two names that read the same keep
 * apart in the same way wherever they are shown.
 */
export function previewUrlVariables(
  projects: readonly { projectId: string; name: string }[],
): Map<string, string> {
  const taken = new Set<string>();
  return new Map(
    projects.map(({ projectId, name }) => {
      const word =
        name
          .replace(/ı/g, 'i')
          .normalize('NFKD')
          .replace(/\p{M}/gu, '')
          .toUpperCase()
          .replace(/[^A-Z0-9]+/g, '_')
          .replace(/^_+|_+$/g, '') || 'PROJECT';
      let variable = `EMBERLINE_URL_${word}`;
      for (let n = 2; taken.has(variable); n++) variable = `EMBERLINE_URL_${word}_${n}`;
      taken.add(variable);
      return [projectId, variable];
    }),
  );
}

/** An address the app answers; `{name}` in it stands for a value the caller fills in. */
export const AppEndpoint = z.object({
  method: z.enum(['GET', 'POST', 'PUT', 'PATCH', 'DELETE']),
  path: z.string(),
});
export type AppEndpoint = z.infer<typeof AppEndpoint>;

/** Which address of a running app to open: null when it has none at its root and none was found. */
export const PreviewPages = z.object({
  path: z.string().nullable(),
  /** Read from its source or its OpenAPI document: untrusted, and not always all of them. */
  endpoints: z.array(AppEndpoint),
});
export type PreviewPages = z.infer<typeof PreviewPages>;

/** An address below the app's own, never another host. */
export const PreviewPageBody = z.object({
  path: z
    .string()
    .trim()
    .max(300)
    .regex(/^\/(?!\/)[^\s\\\p{Cc}]*$/u),
});
export type PreviewPageBody = z.infer<typeof PreviewPageBody>;

/** The address to open of an app that answers at `url` (its root). */
export const appPageUrl = (url: string, page: string | null | undefined): string =>
  page && page !== '/' ? url.replace(/\/$/, '') + page : url;

/**
 * A run's preview. `command` previews run a dev server in the runner (a terminal); `compose`
 * previews (worktree.yml v2) start a service of the project's compose file in the Docker engine,
 * which takes a while: `starting` until the service answers HTTP, else `failed`.
 */
export const RunPreviewStatus = z.object({
  runId: z.string(),
  status: z.enum(['stopped', 'starting', 'running', 'exited', 'failed']),
  kind: z.enum(['command', 'compose']),
  terminalId: z.string().nullable(),
  command: z.string().nullable(),
  port: z.number().int().nullable(),
  url: z.string().nullable(),
  detectedCommand: z.string().nullable(),
  /** Why a compose preview failed or stopped (Emberline's own words). */
  error: z.string().nullable(),
  /** The end of the build or container output (at most 2000 chars): untrusted, show it as text. */
  logs: z.string().nullable(),
  /** Why the preview is not the configured one, e.g. "compose.yaml not found yet — previewing dev". */
  note: z.string().optional(),
  /** Whether the app allows framing; present only while `status` is 'running'. */
  framing: PreviewFraming.optional(),
  /** For an app with endpoints, or with nothing at its root; present only while `status` is 'running'. */
  pages: PreviewPages.optional(),
  /**
   * True on a `failed` compose preview whose containers could not be taken down: they may still
   * run and its port stays taken, so Stop is offered again.
   */
  downFailed: z.boolean().optional(),
  /** The projects of its group it uses, in the order they start; absent when it uses none. */
  uses: z.array(PreviewUse).optional(),
});
export type RunPreviewStatus = z.infer<typeof RunPreviewStatus>;

export const StartPreviewBody = z.object({
  command: z.string().trim().min(1).max(500).optional(),
  port: z.number().int().min(1024).max(65535).optional(),
  /** Without starting the projects it uses. */
  alone: z.boolean().optional(),
  /** Restarts the projects it uses too, instead of going on with those that run. */
  fresh: z.boolean().optional(),
});
export type StartPreviewBody = z.input<typeof StartPreviewBody>;

/** Why a person's wish to run the app cannot be done: nothing in main says how. An agent can add it. */
export const NO_APP = 'Emberline found nothing in main that it can start';

export const StartMainPreviewBody = StartPreviewBody.pick({ alone: true, fresh: true }).extend({
  /** The app itself, also of a project whose main shows its static build otherwise. */
  app: z.boolean().optional(),
  /** In Docker or not at all: no plain command stands in for the container. */
  docker: z.boolean().optional(),
});
export type StartMainPreviewBody = z.infer<typeof StartMainPreviewBody>;

/**
 * The preview of a project's main workspace: the approved worktree.yml's compose preview service,
 * started from main in project `emberline-main-<p8>-preview`. A project that uses another one of its
 * group, or is used by one, can also have a `command` preview: a dev server in the runner. So can an
 * app without pages of its own, such as an API, and any app that a person asked to run.
 * The same shape as a run's, with `runId` null and `targetId` 'main'.
 */
export const MainPreviewStatus = RunPreviewStatus.extend({
  runId: z.null(),
  targetId: z.literal('main'),
  /**
   * Why main cannot have a container preview now (no compose preview service approved, the Docker
   * engine is off or does not answer, the compose file is not in main yet); absent when it can.
   */
  unavailable: z.string().optional(),
  /** The previews it runs for: the project, and the task when it is a task's. Absent when none. */
  usedBy: z.array(z.string()).optional(),
});
export type MainPreviewStatus = z.infer<typeof MainPreviewStatus>;

/**
 * Where the runner's browser (Live Browser, agents' Playwright) opens a target's preview, as the
 * runner sees it: `compose` a running container preview on the engine's host; `command` a running
 * dev server in the runner (localhost there); `static` the token demo URL on core, or null when the
 * target has no demo entry yet.
 */
export const BrowserUrlKind = z.enum(['compose', 'command', 'static']);
export type BrowserUrlKind = z.infer<typeof BrowserUrlKind>;

export const BrowserUrlResponse = z.object({
  /** Of a running preview: what else it answers. */
  endpoints: z.array(AppEndpoint).optional(),
  url: z.string().nullable(),
  kind: BrowserUrlKind,
  /** Why it is not the container preview, or why there is no URL (Emberline's words). */
  note: z.string().optional(),
});
export type BrowserUrlResponse = z.infer<typeof BrowserUrlResponse>;

/**
 * The `preview` tool of a run's agent (`emberline-mcp`): `POST /api/internal/runs/:id/preview`
 * with the run's hook token. `restart` starts the preview again even when it runs (it then serves
 * the worktree as it is now).
 */
export const AgentPreviewBody = z.object({ restart: z.boolean().optional() });
export type AgentPreviewBody = z.infer<typeof AgentPreviewBody>;

/**
 * What the tool answers: the run's preview `status` once it is running or failed (or still
 * `starting` when the wait ran out), `unavailable` when this run cannot have one (no engine for its
 * container preview, no preview service or dev script). `url` and `kind` are the runner-side URL
 * (as in {@link BrowserUrlResponse}): the preview when it runs, else this run's static build or null.
 */
export const AgentPreviewResponse = z.object({
  status: z.enum(['stopped', 'starting', 'running', 'exited', 'failed', 'unavailable']),
  url: z.string().nullable(),
  kind: BrowserUrlKind,
  error: z.string().optional(),
  /** The end of the build or container output (untrusted). */
  logs: z.string().optional(),
  note: z.string().optional(),
});
export type AgentPreviewResponse = z.infer<typeof AgentPreviewResponse>;

/**
 * Per-service cpu and memory caps every compose preview container runs with (EMBERLINE_PREVIEW_CPUS /
 * _MEMORY_MB), and the most a project's worktree.yml may give one service (_MEMORY_MAX_MB).
 */
export const ComposePreviewLimits = z.object({
  cpus: z.number().positive(),
  memoryMb: z.number().int().positive(),
  memoryMaxMb: z.number().int().positive(),
});
export type ComposePreviewLimits = z.infer<typeof ComposePreviewLimits>;

/**
 * The life of one worktree's compose stack: `starting` until the service answers HTTP, `healthy`
 * while it does, `failed` (with the log tail) when it could not start or its container exited,
 * `stopped` once it was taken down (a Stop, a prune, its ticket moved to Done).
 */
export const ComposeEnvironmentState = z.enum(['starting', 'healthy', 'failed', 'stopped']);
export type ComposeEnvironmentState = z.infer<typeof ComposeEnvironmentState>;

/** A preview status in the environment's words (`exited`: the container stopped by itself, a failure). */
export function composeEnvironmentState(status: RunPreviewStatus['status']): ComposeEnvironmentState {
  switch (status) {
    case 'running':
      return 'healthy';
    case 'starting':
      return 'starting';
    case 'stopped':
      return 'stopped';
    case 'exited':
    case 'failed':
      return 'failed';
  }
}

/** One compose stack: a run's worktree (`runId`) or the project's main workspace (`runId` null). */
export const ComposePreviewEnvironment = z.object({
  runId: z.string().nullable(),
  ticketId: z.string().nullable(),
  /** The compose project (`-p`) the stack runs under, one per worktree. */
  project: z.string(),
  state: ComposeEnvironmentState,
  /** The host port allocated from the docker preview range; null once stopped. */
  port: z.number().int().nullable(),
  url: z.string().nullable(),
  error: z.string().nullable(),
  /** The end of the build or container output (untrusted): set on `failed`. */
  logs: z.string().nullable(),
});
export type ComposePreviewEnvironment = z.infer<typeof ComposePreviewEnvironment>;

/** `/api/preview-password`: one password for the previews of all projects. Off until it is set. */
export const PreviewPasswordStatus = z.object({
  on: z.boolean(),
  /** The runner asks for it; false while it cannot, and then no preview starts. */
  guarded: z.boolean(),
  /** Preview ports that another program in the runner holds: whatever answers there has no password. */
  openPorts: z.array(z.number().int()),
});
export type PreviewPasswordStatus = z.infer<typeof PreviewPasswordStatus>;

export const MIN_PREVIEW_PASSWORD_LENGTH = 8;
/** Null turns it off. Turning it on or off stops the previews that run. */
export const SetPreviewPasswordBody = z.object({
  password: z.string().min(MIN_PREVIEW_PASSWORD_LENGTH).max(200).nullable(),
});
export type SetPreviewPasswordBody = z.infer<typeof SetPreviewPasswordBody>;

/** `GET /api/projects/:id/container-preview/environments`: every compose stack of the project's worktrees. */
export const ComposePreviewEnvironmentsResponse = z.object({
  ports: z.object({ first: z.number().int(), last: z.number().int() }),
  limits: ComposePreviewLimits,
  environments: z.array(ComposePreviewEnvironment),
});
export type ComposePreviewEnvironmentsResponse = z.infer<typeof ComposePreviewEnvironmentsResponse>;
