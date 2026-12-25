import { createHash, randomUUID } from 'node:crypto';
import { localReviewer } from '../factory/rival-critic.js';
import { CHECK_FILES_ACCEPTED } from '../tickets/browser-check.js';
import {
  compareProjectSummary,
  projectSummary,
  readProjectSummary,
  writeProjectSummary,
} from '../tickets/project-summary.js';
import { groupContext } from '../project-groups/context.js';
import { planningProject } from '../project-groups/plan.js';
import { edgesToDrop, getGroup } from '../project-groups/store.js';
import { projectIsLocalOnly } from '../endpoints/local-only.js';
import { refuseContender } from '../runs/contender.js';
import { routingTag } from '../runs/route.js';
import { startCheck } from '../tickets/start-check.js';
import { existsSync } from 'node:fs';
import { mkdir, readdir, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import {
  isBrowserCheck,
  ActiveProjectPreference,
  MATERIALS_ERROR_CODE,
  PROJECT_CONFLICT,
  AgentCreateTicketsPayload,
  AgentId,
  AutoGenerateRoadmapBody,
  type AutoGenerateRoadmapResponse,
  BrainstormRequestBody,
  type BrainstormResponse,
  type BrowserUrlResponse,
  BrowserActionBody,
  type BrowserViewportSnapshot,
  BuildDemoBody,
  type BuildDemoResponse,
  type ClaudeUsageTelemetry,
  CreateMilestoneBody,
  CreateProjectBody,
  type CreateProjectResponse,
  type ImportCloneResponse,
  CreateRoadmapItemBody,
  type CrossCriticResult,
  DispatchRoadmapItemsBody,
  type DispatchRoadmapItemsResponse,
  type DockerEngineStatus,
  CreateTaskBody,
  type CreateTaskResponse,
  type StartCheck,
  StartCheckQuery,
  type FactorySettings,
  type MainPreviewStatus,
  StartMainPreviewBody,
  type Project,
  type ProjectAppType,
  ProjectPreviewBody,
  type ProjectPreviewResponse,
  type ProjectBlueprintResponse,
  type ProjectRoadmapState,
  type ProjectStatusSummary,
  type ProjectTechStack,
  PROVIDER_REGISTRY,
  ProviderLoginBody,
  type ProviderLoginResponse,
  RunCrossCriticBody,
  type RunTelemetry,
  CustomSdkInput,
  SdkActionBody,
  type SdkActionResponse,
  type SlopAuditReport,
  SetProjectAutoStartBody,
  SyncWorktreeBody,
  type SyncWorktreeResponse,
  type TaskTemplate,
  type Ticket,
  ToolchainActionBody,
  type ToolchainActionResponse,
  type ToolchainStatusResponse,
  TokenLimitSettings,
  UndoWorkspaceFileOperationBody,
  UpdateFactorySettingsBody,
  UpdateProjectSettingsBody,
  UpdateProjectSummaryBody,
  type ProjectSettingsResponse,
  type ProjectSummaryResponse,
  UpdateProjectBlueprintBody,
  UpdateRoadmapItemBody,
  UploadWorkspaceFilesBody,
  type UploadWorkspaceFilesResponse,
  type WorkspaceFileContentResponse,
  type WorkspaceFileListResponse,
  WorkspaceFileOperationBody,
  type WorkspaceFileOperationResponse,
  WriteWorkspaceFileBody,
  type ProjectUsageResponse,
  isWorktreeYmlPath,
  WORKTREE_CONFIG_CODES,
  WORKTREE_YML_EDIT_IN_SETTINGS,
} from '@emberline/protocol';
import { asc, eq, inArray } from 'drizzle-orm';
import type { FastifyBaseLogger, FastifyInstance, FastifyReply } from 'fastify';
import { RUNNER_BIN } from '../command-exec.js';
import {
  cloneGitEnv,
  execGitFile,
  HARDENED_GIT_ARGS,
  NO_SUBMODULES,
  REMOTE_PROTOCOL_ARGS,
} from '../git-exec.js';
import { projects, projectSettings, projectWorktreeConfig, settings } from '../db/schema.js';
import { BEING_DELETED, badRequest, conflict, HttpError, notFound } from '../errors.js';
import {
  factoryWorkingBranch,
  type ImportClone,
  readImportClone,
  readImportSource,
  readImportUnfinished,
  readProjectFolder,
  writeProjectSettings,
  writeWizardTickets,
} from '../db/project-settings.js';
import { openBlockingCount } from '../review/blocking.js';
import { gitCredentialForRemote } from '../forge/account-store.js';
import { gatewayCredentialFor, isSshAddress, sshKeyMissing } from '../ssh-keys/remote.js';
import { generateKey } from '../ssh-keys/store.js';
import { remoteUrlForDisplay } from '../forge/hosts.js';
import type { GatewayCredential } from '../git-gateway/gateway.js';
import { gatewayCloneArgs } from '../git-gateway/remote-git.js';

import {
  browserFilesFor,
  isBrowsableUrl,
  RUNNER_BROWSER_DIR,
  runnerBrowserDaemon,
  withRunActivity,
} from '../factory/browser-daemon.js';
import { saveFactorySettings } from '../factory/save-settings.js';
import { hasNonEmptyAntigravitySecrets } from '../factory/settings.js';
import { AntigravityQuotaReader } from '../usage/antigravity-quota.js';
import { claudeUsageTelemetry, RUNNER_HOME } from '../usage/claude-usage.js';
import { projectPasswordMask } from '../test-accounts/store.js';
import { readTokenLimit, writeTokenLimit } from '../usage/token-limit.js';
import { type BrowserTabOptions, ProjectBrowserTabs } from '../factory/project-browser-tabs.js';
import {
  addRoadmapItem,
  addRoadmapMilestone,
  autoGenerateProjectRoadmap,
  deleteRoadmapItem,
  deleteRoadmapMilestone,
  dispatchRoadmapItems,
  getProjectRoadmap,
  runProjectBrainstorm,
  updateRoadmapItem,
} from '../factory/roadmap.js';
import {
  auditWorktreeSlop,
  buildDemoTarget,
  isDemoBuildRunning,
  captureBrowserViewportSnapshot,
  computeProjectStatusSummary,
  exportProjectTarGz,
  generateClaudeInstructions,
  generateProjectBlueprint,
  effectiveFactorySettings,
  getCommitIdentity,
  getFactorySettings,
  readProjectGates,
  getSavedCrossCriticResult,
  initLocalGitRepository,
  listWorkspaceFilesFlat,
  readProjectBlueprint,
  readWorkspaceFileContent,
  readWorkspaceFileRaw,
  runCrossProviderCritic,
  runSetAside,
  seedStarterTickets,
  serveWorkspaceDemoAsset,
  syncWorktreeToMainWorkspace,
  TASK_TEMPLATES,
  updateFactorySettings,
  uploadWorkspaceFiles,
  writeProjectBlueprint,
  writeWorkspaceFileContent,
} from '../factory/service.js';
import { FileOperations } from '../factory/file-operations.js';
import {
  importStatus,
  inspectImportFolder,
  lacksBranch,
  resolveWorkspaceFolder,
} from '../factory/project-import.js';
import { opsBridgeOf } from '../ptyd-bridge.js';
import { homeOf } from '../sign-ins.js';
import { decodeMaterials, writeMaterials } from '../factory/materials.js';
import { isWizardCreate, planNewProject, plannedTickets } from '../factory/project-plan.js';
import { DemoTokens, demoBasePath, UI_DEMO_TOKEN_TTL_MS } from '../demo-token.js';
import {
  contentDisposition,
  EDITOR_BODY_LIMIT,
  PROJECT_CREATE_BODY_LIMIT,
  UNTRUSTED_CONTENT_CSP,
  UPLOAD_BODY_LIMIT,
} from '../security-headers.js';
import type { CoreDeps } from '../server.js';
import { readDemoBuilds } from '../factory/demo-builds.js';
import type { PostMergeJobs } from '../factory/post-merge.js';
import {
  assertSupportedRemote,
  PASSWORD_GIT_WOULD_SHOW,
  passwordGitWouldShow,
  validateRepositoryUrl,
} from '../repository/git.js';
import { mergeUndone } from '../git-page/merge-line.js';
import type { GitPageService } from '../git-page/service.js';
import { agentDemoUrl as sharedAgentDemoUrl, demoWorkspacePath } from '../factory/demo-target.js';
import { runCommit } from '../factory/commit-identity.js';
import { resolveBrowserUrl, runningPreviewUrl } from '../runs/browser-url.js';
import type { ToolchainService } from '../toolchain/service.js';

/** `sshKeyChoice: 'own'` with an http(s) address. */
const OWN_KEY_SSH_ONLY =
  "A project's own SSH key is only for an ssh address (such as git@host:owner/repo.git); an https address uses a forge account or none.";

type ProjectRow = typeof projects.$inferSelect;

const ACTIVE_PROJECT_KEY = 'ui.activeProjectId';

export const toProject = (row: ProjectRow): Project => ({
  id: row.id,
  name: row.name,
  slug: row.slug,
  repoUrl: row.repoUrl,
  defaultBranch: row.defaultBranch,
  path: row.path,
  appType: (row.appType as ProjectAppType) ?? 'custom',
  description: row.description ?? '',
  techStack: (row.techStack as ProjectTechStack | null) ?? null,
  createdAt: row.createdAt.toISOString(),
});

/** A Project as the API returns it: repoUrl without user info, query or fragment (as origin is shown). */
export const redactedProject = (project: Project): Project => ({
  ...project,
  repoUrl: project.repoUrl === null ? null : remoteUrlForDisplay(project.repoUrl).display,
});
export const projectResponse = (row: ProjectRow): Project => redactedProject(toProject(row));

/** Letters NFKD does not decompose into ASCII base + combining mark. */
const TRANSLITERATE: Record<string, string> = {
  ı: 'i',
  ß: 'ss',
  ø: 'o',
  æ: 'ae',
  œ: 'oe',
  ł: 'l',
  đ: 'd',
  þ: 'th',
};

export function slugify(name: string): string {
  return name
    .toLowerCase()
    .replace(/[ıßøæœłđþ]/g, (ch) => TRANSLITERATE[ch] ?? ch)
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48);
}

/** A run in one of these has not finished its turn, so its work cannot be merged yet. */
const UNFINISHED_STATES: ReadonlySet<string> = new Set([
  'queued',
  'starting',
  'working',
  'waiting_input',
  'rate_limited',
]);

export function registerProjectRoutes(
  app: FastifyInstance,
  {
    db,
    config,
    ptyd,
    opsPtyd,
    tickets,
    runs,
    scheduler,
    postMerge,
    gitPage,
    toolchain,
    onDeleted,
  }: CoreDeps & {
    postMerge: PostMergeJobs;
    gitPage?: GitPageService;
    toolchain: ToolchainService;
    onDeleted?: () => void;
  },
): void {
  // The import clone holds a capability: it runs in the ops container, out of the agents' sight (the
  // runner in the dev stack, which has none).
  const clones = opsBridgeOf({ ptyd, opsPtyd });
  const saveActiveProjectId = (activeProjectId: string | null) => {
    db.insert(settings)
      .values({ key: ACTIVE_PROJECT_KEY, value: { activeProjectId } })
      .onConflictDoUpdate({
        target: settings.key,
        set: { value: { activeProjectId } },
      })
      .run();
  };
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
          { config, runPreviewStatus: (id) => runs.previewStatus(id), mainPreviews: runs.mainPreviews },
          projectId,
          targetId,
        ),
      follow: act.size === 1 && act.has(projectId),
      agentHere: act.has(projectId),
      agentUrl: act.get(projectId)?.lastUrl ?? null,
    };
  };

  app.get('/api/projects', async (): Promise<Project[]> =>
    db
      .select()
      .from(projects)
      .orderBy(asc(projects.createdAt))
      .all()
      .map((row) => ({
        ...projectResponse(row),
        importSource: readImportSource(db, row.id),
        importUnfinished: readImportUnfinished(db, row.id),
        folder: readProjectFolder(db, row),
      })),
  );

  app.get('/api/projects/active', async (): Promise<ActiveProjectPreference> => {
    const row = db.select().from(settings).where(eq(settings.key, ACTIVE_PROJECT_KEY)).get();
    const savedId =
      row && typeof row.value === 'object' && row.value && 'activeProjectId' in row.value
        ? ((row.value as { activeProjectId: string | null }).activeProjectId ?? null)
        : null;
    if (savedId && db.select().from(projects).where(eq(projects.id, savedId)).get()) {
      return { activeProjectId: savedId };
    }
    const first = db.select().from(projects).orderBy(asc(projects.createdAt)).get();
    return { activeProjectId: first?.id ?? null };
  });

  app.put('/api/projects/active', async (request): Promise<ActiveProjectPreference> => {
    const body = ActiveProjectPreference.parse(request.body);
    if (body.activeProjectId) {
      const exists = db.select().from(projects).where(eq(projects.id, body.activeProjectId)).get();
      if (!exists) throw notFound('no such project');
    }
    saveActiveProjectId(body.activeProjectId);
    return { activeProjectId: body.activeProjectId };
  });

  app.get('/api/factory/templates', async (): Promise<readonly TaskTemplate[]> => TASK_TEMPLATES);

  /** Slugs a wizard create is writing right now. */
  const creating = new Set<string>();
  /** Import projects whose clone `import-clone` is starting right now. */
  const startingClone = new Set<string>();

  /**
   * Starts an import's clone in a terminal on ops; returns its id. Through the gateway (an account,
   * or an SSH key) the PTY's git clones from a one-time gateway URL: the token or key stays in core.
   * `branch`: the one checked out; without one the remote's default branch is, and import-status
   * records it.
   */
  const startClone = async (clone: {
    id: string;
    name: string;
    repoUrl: string;
    projectPath: string;
    branch: string | null;
    credential: GatewayCredential | null;
  }): Promise<string> => {
    const { id, repoUrl, projectPath, branch, credential } = clone;
    const args = credential
      ? gatewayCloneArgs(
          { gateway: runs.gitGateway, projectId: id, url: repoUrl, credential },
          projectPath,
          branch,
        )
      : [
          // The same hardening execGitFile applies, plus the remote-transport restriction, since
          // the clone runs in a ptyd terminal rather than through execGitFile.
          ...HARDENED_GIT_ARGS,
          ...REMOTE_PROTOCOL_ARGS,
          ...NO_SUBMODULES,
          'clone',
          '--progress',
          '--no-recurse-submodules',
          ...(branch ? ['--branch', branch] : []),
          '--',
          repoUrl,
          projectPath,
        ];
    try {
      const session = await clones.get().spawn({
        // The image's own git, with only the hardened env (system PATH, no global/system config,
        // no prompt, no askpass) and nothing of the runner's; LC_ALL=C with a branch so
        // import-status can read git's English "Remote branch … not found".
        file: RUNNER_BIN.git,
        args,
        cwd: config.workspacesDir,
        env: cloneGitEnv(Boolean(branch)),
        inheritEnv: false,
        // `noLog`: a runner of 0.16.0 or older, which logs terminals to disk, keeps no log of the clone,
        // so a token a server echoes into the terminal is never stored. The live view stays raw, unstored.
        meta: { kind: 'clone', noLog: '1', projectId: id, title: `git clone · ${clone.name}` },
      });
      return session.id;
    } catch (error) {
      runs.gitGateway.forgetClone(id);
      throw error;
    }
  };

  /**
   * Whether the Docker engine answers (bounded wait right after boot): the wizard previews compose
   * then; otherwise its note says why from `engine`.
   */
  const dockerEngine = async (): Promise<{ dockerEngine: boolean; engine: DockerEngineStatus }> => {
    await runs.docker.ready();
    const engine = runs.docker.status;
    return { dockerEngine: engine.available, engine };
  };

  /** What creating a new project would write and create. No side effects. */
  app.post('/api/projects/preview', async (request): Promise<ProjectPreviewResponse> => {
    const plan = planNewProject(ProjectPreviewBody.parse(request.body), await dockerEngine());
    return {
      projectMd: plan.projectMd,
      claudeMd: plan.claudeMd,
      worktreeYml: plan.worktreeYml,
      starterFiles: Object.keys(plan.starter).sort(),
      tickets: plannedTickets(plan),
      gates: plan.gates,
      notes: plan.notes,
      materials: plan.materials.map(({ name, path: p, kind, mimeType, sizeBytes }) => ({
        name,
        path: p,
        kind,
        mimeType,
        sizeBytes,
      })),
    };
  });

  /** Preset-driven creation: files, git commit, approved worktree.yml, gates, then the tickets. */
  async function createNewProject(
    body: ReturnType<typeof CreateProjectBody.parse>,
    decoded: ReturnType<typeof decodeMaterials>,
    slug: string,
    reply: FastifyReply,
    log: FastifyBaseLogger,
  ): Promise<CreateProjectResponse> {
    // The plan gets the decoded sizes, as the preview sends them.
    const plan = planNewProject(
      { ...body, materials: decoded.map(({ name, mimeType, sizeBytes }) => ({ name, mimeType, sizeBytes })) },
      await dockerEngine(),
    );
    const projectPath = path.join(config.workspacesDir, slug);
    if (existsSync(projectPath) && (await readdir(projectPath)).length > 0) {
      throw conflict(
        `directory already exists and is not empty: ${projectPath}`,
        PROJECT_CONFLICT.directoryExists,
      );
    }
    const row: ProjectRow = {
      id: randomUUID(),
      name: body.name,
      slug,
      repoUrl: null,
      defaultBranch: body.defaultBranch ?? 'main',
      path: projectPath,
      appType: plan.appType,
      description: plan.vision,
      techStack: plan.techStack,
      createdAt: new Date(),
      sshKeyChoice: 'shared',
    };
    try {
      await mkdir(path.join(projectPath, '.emberline'), { recursive: true });
      const files: Record<string, string> = {
        'PROJECT.md': plan.projectMd,
        'CLAUDE.md': plan.claudeMd,
        '.emberline/worktree.yml': plan.worktreeYml,
        ...plan.starter,
      };
      for (const [rel, content] of Object.entries(files)) {
        await writeFile(path.join(projectPath, rel), content, 'utf8');
      }
      // Committed with the first commit, so every run worktree has them.
      await writeMaterials(projectPath, plan.materials, decoded);
      if (body.initGit ?? true) {
        await initLocalGitRepository(projectPath, body.defaultBranch ?? 'main', getCommitIdentity(db));
        // initLocalGitRepository swallows errors; runs need the commit, so a missing one fails the create.
        await execGitFile(['rev-parse', '--verify', 'HEAD'], { cwd: projectPath }).catch(() => {
          throw new Error('git init failed');
        });
      }
      db.transaction((tx) => {
        tx.insert(projects).values(row).run();
        // The wizard's own file counts as approved: runs use this content until a person approves a change.
        tx.insert(projectWorktreeConfig)
          .values({
            projectId: row.id,
            content: plan.worktreeYml,
            sha256: createHash('sha256').update(plan.worktreeYml).digest('hex'),
            approvedAt: row.createdAt,
            approvedBy: 'wizard',
          })
          .run();
        tx.insert(projectSettings)
          .values({
            projectId: row.id,
            settings: {
              importSource: 'new',
              ...(Object.keys(plan.gates).length > 0 ? { gates: plan.gates } : {}),
            },
          })
          .run();
      });
    } catch (err) {
      await rm(projectPath, { recursive: true, force: true }).catch(() => undefined);
      const code = (err as NodeJS.ErrnoException).code;
      if (code && /^E[A-Z]+$/.test(code)) {
        throw new HttpError(
          500,
          'project_write_failed',
          `The project folder could not be written (${code}). Nothing was created.`,
        );
      }
      throw err;
    }
    const project: Project = { ...projectResponse(row), importSource: 'new' };
    saveActiveProjectId(project.id);

    reply.code(201);
    try {
      const created = new Map<string, Ticket>();
      for (const spec of plan.tickets) {
        created.set(spec.key, tickets.create(project.id, { ...spec, status: 'ready' }));
      }
      const bootstrap = created.get('bootstrap');
      if (plan.startFactory && plan.vision && bootstrap) {
        created.set(
          'factory',
          tickets.createFactoryTicket(project.id, plan.vision, {
            autoDispatch: true,
            attachmentContext: plan.materialsText,
          }),
        );
      }
      for (const spec of [...plan.tickets, { key: 'factory', dependsOn: ['bootstrap'] }]) {
        const ticket = created.get(spec.key);
        const dependsOn = spec.dependsOn.flatMap((k) => created.get(k)?.key ?? []);
        if (ticket && dependsOn.length > 0) tickets.update(ticket.id, { dependsOn });
      }
      if (bootstrap) {
        const deploy = created.get('deploy');
        const factory = created.get('factory');
        writeWizardTickets(db, project.id, {
          bootstrap: bootstrap.id,
          ...(deploy ? { deploy: deploy.id } : {}),
          ...(factory ? { factory: factory.id } : {}),
          bootstrapWritesWorktree: plan.bootstrapWritesWorktree,
        });
      }
    } catch (err) {
      // The project is committed and registered: say so instead of failing a create that happened.
      log.error({ err, projectId: project.id }, 'wizard: creating the project tickets failed');
      return {
        project,
        terminalId: null,
        warning: 'The project was created, but its tickets could not be created. Add them from the board.',
      };
    }
    if (plan.startFactory) {
      // Chaining starts Bootstrap now and carries on with the PO and Deploy once it is merged.
      tickets.setAutoChain(project.id, true);
      void tickets.dispatchNextReadyTicket(project.id).catch((err: unknown) => {
        log.warn({ err, projectId: project.id }, 'wizard: starting the factory failed');
      });
    }
    return { project, terminalId: null };
  }

  /** Registers an existing repository in the workspaces directory where it is: no copy, no new files. */
  async function importFolderProject(
    body: ReturnType<typeof CreateProjectBody.parse>,
    folder: string,
    slug: string,
    reply: FastifyReply,
  ): Promise<CreateProjectResponse> {
    // A wizard create is writing into this folder right now: it is not an existing repository.
    const beingCreated = () => {
      if (creating.has(folder))
        throw conflict(`"${folder}" is being created by the wizard`, PROJECT_CONFLICT.beingCreated);
    };
    beingCreated();
    const projectPath = await resolveWorkspaceFolder(config.workspacesDir, folder);
    const isProject = () =>
      db
        .select({ path: projects.path })
        .from(projects)
        .all()
        .some((r) => path.resolve(r.path) === path.resolve(projectPath));
    if (isProject()) throw conflict(`"${folder}" is already a project`);
    const { branch } = await inspectImportFolder(projectPath);
    // Checked again after the awaits, right before the insert (no await in between).
    beingCreated();
    if (isProject()) throw conflict(`"${folder}" is already a project`);
    if (db.select().from(projects).where(eq(projects.slug, slug)).get()) {
      throw conflict(`a project with slug "${slug}" already exists`, PROJECT_CONFLICT.nameTaken);
    }
    const row: ProjectRow = {
      id: randomUUID(),
      name: body.name,
      slug,
      repoUrl: null,
      // Runs are merged into the branch the folder has checked out.
      defaultBranch: branch ?? body.defaultBranch ?? 'main',
      path: projectPath,
      appType: body.appType,
      description: (body.vision ?? body.description).trim(),
      techStack: null,
      createdAt: new Date(),
      sshKeyChoice: 'shared',
    };
    db.transaction((tx) => {
      tx.insert(projects).values(row).run();
      // The folder is the user's own repository: removing the project keeps it (see the delete route).
      tx.insert(projectSettings)
        .values({ projectId: row.id, settings: { importSource: 'folder' } })
        .run();
    });
    const project: Project = { ...projectResponse(row), importSource: 'folder' };
    saveActiveProjectId(project.id);
    reply.code(201);
    return { project, terminalId: null };
  }

  app.post(
    '/api/projects',
    { bodyLimit: PROJECT_CREATE_BODY_LIMIT },
    async (request, reply): Promise<CreateProjectResponse> => {
      const body = CreateProjectBody.parse(request.body);
      const slug = slugify(body.name);
      if (!slug) throw badRequest('name must contain at least one letter or digit');
      if (db.select().from(projects).where(eq(projects.slug, slug)).get()) {
        throw conflict(`a project with slug "${slug}" already exists`, PROJECT_CONFLICT.nameTaken);
      }
      if (
        !isWizardCreate(body) &&
        ((body.materials?.length ?? 0) > 0 || (body.referenceUrls?.length ?? 0) > 0)
      ) {
        throw new HttpError(
          400,
          MATERIALS_ERROR_CODE,
          'Reference files and links are only accepted when the wizard creates a new project.',
        );
      }
      if (body.source === 'import_folder' && body.folder !== undefined) {
        return importFolderProject(body, body.folder, slug, reply);
      }
      if (isWizardCreate(body)) {
        if (body.repoUrl) throw badRequest('a new project cannot have a repoUrl; use source "import_url"');
        // A double submit must not write twice into the same directory.
        if (creating.has(slug))
          throw conflict(`a project with slug "${slug}" is being created`, PROJECT_CONFLICT.beingCreated);
        creating.add(slug);
        try {
          // Refused before the disk is touched. Once decoded, the parsed body and the request body drop
          // their `materials` (the base64 strings, up to 40 MB), so before the first await nothing here
          // references them; the decoded Buffers go to createNewProject.
          const decoded = decodeMaterials(body.materials ?? []);
          body.materials = undefined;
          (request.body as { materials?: unknown }).materials = undefined;
          return await createNewProject(body, decoded, slug, reply, request.log);
        } finally {
          creating.delete(slug);
        }
      }

      const id = randomUUID();
      const projectPath = path.join(config.workspacesDir, slug);
      let terminalId: string | null = null;
      /** An import with its own SSH key: created with the key, cloned once it is on the forge. */
      let awaitingKey = false;
      let cloneBranch: string | null = null;

      if (body.repoUrl) {
        if (existsSync(projectPath))
          throw conflict(`directory already exists: ${projectPath}`, PROJECT_CONFLICT.directoryExists);
        // With an account the URL must be one Connect accepts (no query or fragment), so both entry
        // points bind capabilities to, and store, the same URL shapes.
        if (gitCredentialForRemote(db, body.repoUrl)) validateRepositoryUrl(body.repoUrl);
        else {
          // git reaches only https/ssh; a local path or file:// would run that repository's hooks.
          assertSupportedRemote(body.repoUrl);
          // A password git would print in the clone's terminal is refused before it shows.
          if (passwordGitWouldShow(body.repoUrl)) throw badRequest(PASSWORD_GIT_WOULD_SHOW);
        }
        // An ssh address goes through the gateway too: the same URL shapes as Connect.
        if (isSshAddress(body.repoUrl)) validateRepositoryUrl(body.repoUrl);
        // A branch given is the one checked out; without one the remote's default branch is, and
        // import-status records it.
        cloneBranch = body.defaultBranch ?? null;
        if (body.sshKeyChoice === 'own') {
          if (!isSshAddress(body.repoUrl)) throw badRequest(OWN_KEY_SSH_ONLY);
          // Only the address is checked (one the gateway cannot reach is refused); the key is made
          // with the project, and the clone waits until it is on the forge (import-clone).
          gatewayCredentialFor(db, { id, sshKeyChoice: 'own' }, body.repoUrl);
          awaitingKey = true;
        } else {
          // A new project uses the shared key for an ssh address: none, and nothing runs.
          const credential = gatewayCredentialFor(db, { id, sshKeyChoice: 'shared' }, body.repoUrl);
          if (credential === 'ssh_key_missing') throw sshKeyMissing();
          terminalId = await startClone({
            id,
            name: body.name,
            repoUrl: body.repoUrl,
            projectPath,
            branch: cloneBranch,
            credential,
          });
        }
      } else {
        // Never write blueprint files or `git init` into someone's existing folder.
        if (existsSync(projectPath) && (await readdir(projectPath)).length > 0) {
          throw conflict(
            `directory already exists and is not empty: ${projectPath}`,
            PROJECT_CONFLICT.directoryExists,
          );
        }
        // An empty folder of the person's own is kept on failure, as empty as it was.
        const existed = existsSync(projectPath);
        try {
          await mkdir(projectPath, { recursive: true });
          const shouldWriteBlueprint =
            body.mode === 'wizard' ||
            Boolean(body.description.trim()) ||
            Boolean(body.techStack) ||
            Boolean(body.architectureNotes?.trim()) ||
            Boolean(body.referenceDocs?.trim());
          if (shouldWriteBlueprint) {
            const blueprintContent = generateProjectBlueprint({
              name: body.name,
              appType: body.appType,
              description: body.description,
              techStack: body.techStack ?? null,
              architectureNotes: body.architectureNotes,
              referenceDocs: body.referenceDocs,
            });
            await writeFile(path.join(projectPath, 'PROJECT.md'), blueprintContent, 'utf8');
            await writeFile(
              path.join(projectPath, 'CLAUDE.md'),
              generateClaudeInstructions(body.name),
              'utf8',
            );
          }
          // Runs need git for worktree isolation, review and merge, so new projects get a repository
          // unless the caller opts out. The runner or ops not able to run it fails the create.
          const shouldInitGit = body.initGit ?? true;
          if (shouldInitGit) {
            await initLocalGitRepository(projectPath, body.defaultBranch ?? 'main', getCommitIdentity(db));
          }
        } catch (err) {
          const leftovers = existed
            ? (await readdir(projectPath).catch(() => [])).map((e) => path.join(projectPath, e))
            : [projectPath];
          for (const entry of leftovers)
            await rm(entry, { recursive: true, force: true }).catch(() => undefined);
          throw err;
        }
      }

      const row: ProjectRow = {
        id,
        name: body.name,
        slug,
        // Without credentials: a token typed into the URL stays in origin (the clone needs it), never in the database.
        repoUrl: body.repoUrl ? remoteUrlForDisplay(body.repoUrl).url : null,
        defaultBranch: body.defaultBranch ?? 'main',
        path: projectPath,
        appType: body.appType,
        description: body.description,
        techStack: body.techStack ?? null,
        createdAt: new Date(),
        sshKeyChoice: awaitingKey ? 'own' : 'shared',
      };
      const importSource = body.repoUrl ? 'url' : 'new';
      const importClone: ImportClone | undefined = body.repoUrl
        ? { branch: cloneBranch, awaitingKey }
        : undefined;
      db.transaction((tx) => {
        tx.insert(projects).values(row).run();
        tx.insert(projectSettings)
          .values({ projectId: id, settings: { importSource, ...(importClone ? { importClone } : {}) } })
          .run();
      });
      const project: Project = {
        ...projectResponse(row),
        importSource,
        importUnfinished: importClone !== undefined,
      };
      const ownKey = awaitingKey ? generateKey(db, { projectId: id, slug }) : null;

      saveActiveProjectId(project.id);

      if (body.seedStarterTickets) {
        seedStarterTickets(project, tickets);
      }

      reply.code(201);
      return ownKey
        ? {
            project,
            terminalId,
            importStatus: 'awaiting_key',
            sshKey: { publicKey: ownKey.publicKey, fingerprint: ownKey.fingerprint },
          }
        : { project, terminalId };
    },
  );

  /**
   * Starts, or starts again, the clone of an import that has no successful clone yet (it waits for
   * its own key, or its clone failed), keeping the project and its SSH key (Ruling 21). The same
   * checks as the create's clone: a missing key, and nothing runs. Any project whose folder is gone
   * is cloned again the same way, from the repository it is connected to.
   */
  app.post<{ Params: { id: string } }>(
    '/api/projects/:id/import-clone',
    async (request): Promise<ImportCloneResponse> => {
      const row = db.select().from(projects).where(eq(projects.id, request.params.id)).get();
      if (!row) throw notFound('no such project');
      if (runs.isBeingDeleted(row.id)) throw conflict(BEING_DELETED, 'project_deleting');
      const folder = readProjectFolder(db, row);
      if (folder && !row.repoUrl)
        throw conflict(
          'This project has no Git address, so there is nothing to clone it from.',
          'no_address',
        );
      if ((readImportSource(db, row.id) !== 'url' && !folder) || !row.repoUrl)
        throw conflict('This project was not imported from a repository address.', 'not_an_import');
      if (startingClone.has(row.id)) throw conflict('The clone is being started.', 'clone_running');
      startingClone.add(row.id);
      try {
        const state = readImportClone(db, row.id);
        let branch = folder === 'missing' ? row.defaultBranch : (state?.branch ?? null);
        if (!state?.awaitingKey) {
          const current = await importStatus(clones, toProject(row), folder !== undefined);
          if (current.status === 'cloning')
            throw conflict('The repository is still being cloned.', 'clone_running');
          if (current.status === 'ready')
            throw conflict('The repository is already cloned.', 'already_cloned');
          if (folder === 'cloning' && lacksBranch(current)) branch = null;
        }
        // What a failed clone left (a tag checked out, say) is never cloned into or removed.
        if (existsSync(row.path) && (await readdir(row.path)).length > 0)
          throw conflict(
            `directory already exists and is not empty: ${row.path}`,
            PROJECT_CONFLICT.directoryExists,
          );
        const credential = gatewayCredentialFor(db, row, row.repoUrl);
        if (credential === 'ssh_key_missing') throw sshKeyMissing();
        runs.gitGateway.forgetClone(row.id); // an earlier clone's capability, if still held
        const terminalId = await startClone({
          id: row.id,
          name: row.name,
          repoUrl: row.repoUrl,
          projectPath: row.path,
          branch,
          credential,
        });
        writeProjectSettings(db, row.id, {
          importClone: { branch, awaitingKey: false, ...(folder ? { again: true } : {}) },
        });
        return { terminalId };
      } finally {
        startingClone.delete(row.id);
      }
    },
  );

  app.get<{ Params: { id: string } }>(
    '/api/projects/:id/blueprint',
    async (request): Promise<ProjectBlueprintResponse> => {
      const row = db.select().from(projects).where(eq(projects.id, request.params.id)).get();
      if (!row) throw notFound('no such project');
      return readProjectBlueprint(toProject(row));
    },
  );

  app.put<{ Params: { id: string } }>(
    '/api/projects/:id/blueprint',
    { bodyLimit: EDITOR_BODY_LIMIT },
    async (request): Promise<ProjectBlueprintResponse> => {
      const row = db.select().from(projects).where(eq(projects.id, request.params.id)).get();
      if (!row) throw notFound('no such project');
      const body = UpdateProjectBlueprintBody.parse(request.body);
      await mkdir(row.path, { recursive: true });
      return writeProjectBlueprint(toProject(row), body.content);
    },
  );

  app.post<{ Params: { id: string } }>(
    '/api/projects/:id/seed-tickets',
    async (request): Promise<Ticket[]> => {
      const row = db.select().from(projects).where(eq(projects.id, request.params.id)).get();
      if (!row) throw notFound('no such project');
      return seedStarterTickets(toProject(row), tickets);
    },
  );

  app.get<{ Params: { id: string } }>(
    '/api/projects/:id/status',
    async (request): Promise<ProjectStatusSummary> => {
      const row = db.select().from(projects).where(eq(projects.id, request.params.id)).get();
      if (!row) throw notFound('no such project');
      const project = toProject(row);
      const projectTickets = tickets.list(project.id);
      const projectRuns = runs.list().filter((r) => r.projectId === project.id);
      return computeProjectStatusSummary({
        project,
        tickets: projectTickets,
        runs: projectRuns,
        autoChainActive: tickets.isAutoChainActive(project.id),
        demoBuilds: readDemoBuilds(db, project.id),
        isBuilding: (targetId, workspacePath) =>
          isDemoBuildRunning(workspacePath) || (targetId === 'main' && postMerge.isRebuilding(project.id)),
      });
    },
  );

  app.post<{ Params: { id: string } }>(
    '/api/projects/:id/tasks',
    { bodyLimit: UPLOAD_BODY_LIMIT },
    async (request, reply): Promise<CreateTaskResponse> => {
      const result = await tickets.createTask(request.params.id, CreateTaskBody.parse(request.body));
      reply.code(201);
      return result;
    },
  );

  /** What a task started now would run on, and what would keep it waiting. */
  app.get('/api/start-check', async (request): Promise<StartCheck> => {
    const query = StartCheckQuery.parse(request.query ?? {});
    const tag = query.ticketId && !query.agent ? routingTag(tickets.get(query.ticketId).body) : undefined;
    if (query.groupId) query.projectId = planningProject(db, getGroup(db, query.groupId));
    return startCheck(db, scheduler, toolchain, { ...query, ...(tag as Partial<StartCheckQuery>) });
  });

  app.post<{ Params: { id: string } }>(
    '/api/projects/:id/delegate-tickets',
    async (request, reply): Promise<Ticket[]> => {
      const body = AgentCreateTicketsPayload.parse(request.body);
      const created = await tickets.createDelegatedTickets(request.params.id, body);
      reply.code(201);
      return created;
    },
  );

  /** Whether ready tasks of the project start by themselves. */
  app.get<{ Params: { id: string } }>('/api/projects/:id/auto-start', async (request) =>
    tickets.autoStart(request.params.id),
  );

  app.put<{ Params: { id: string } }>('/api/projects/:id/auto-start', async (request) =>
    tickets.switchAutoStart(request.params.id, SetProjectAutoStartBody.parse(request.body).enabled),
  );

  app.post<{ Params: { id: string } }>(
    '/api/projects/:id/sync-worktree',
    async (request): Promise<SyncWorktreeResponse> => {
      const row = db.select().from(projects).where(eq(projects.id, request.params.id)).get();
      if (!row) throw notFound('no such project');
      const project = toProject(row);
      const body = SyncWorktreeBody.parse(request.body);
      const run = runs.get(body.runId);
      if (!run || run.projectId !== project.id) throw notFound('no such run for this project');
      refuseContender(run);
      const ticket = run.ticketId ? tickets.get(run.ticketId) : null;
      // Match origin replaced the history this run's work is based on: the person may still move the
      // ticket on without a merge, or start it again (the merge asks again under the lock).
      if (runs.wasSetAside(run.id))
        throw new HttpError(409, 'run_set_aside', runSetAside(ticket?.key ?? run.id.slice(0, 8)).message, {
          ticketId: ticket?.id ?? null,
        });
      // Open blocking review comments keep the gate closed for a person too, unless they say otherwise.
      const blocking = openBlockingCount(db, run.id);
      const commit = runCommit(db, run, ticket);
      const merge = () =>
        syncWorktreeToMainWorkspace({
          worktreePath: run.worktreePath,
          mainWorkspacePath: project.path,
          ticketKey: ticket?.key ?? null,
          runId: run.id,
          branch: run.branch,
          ...commit,
          workingBranch: () => factoryWorkingBranch(db, project.id, row.defaultBranch),
          setAside: () => runs.wasSetAside(run.id),
          undone: () => mergeUndone(db, project.path, run.id),
          // A person's request is answered now, not after a release on main has finished.
          refuseWhileHeld: true,
          // A check of the app is asked to change nothing: what it changed anyway is named first.
          ...(isBrowserCheck(run)
            ? {
                reviewFiles: (files: string[]) => {
                  if (files.length === 0) return;
                  // Noted before the merge: one that conflicts goes on without asking again.
                  if (body.acceptFiles) return runs.note(run.id, CHECK_FILES_ACCEPTED, {});
                  throw new HttpError(
                    409,
                    'check_left_files',
                    `This check of the app changed files: ${files.join(', ')}. Look at them before you merge.`,
                    { files },
                  );
                },
              }
            : {}),
          // Only work that is not in main yet is held back: a no-op merge needs no override.
          beforeMerge: () => {
            // Half of a turn is not a result: the diff a person looked at would not be what is merged.
            // Asked under the lock, so a turn that started meanwhile counts too.
            if (UNFINISHED_STATES.has(runs.getRun(run.id).state))
              throw new HttpError(
                409,
                'run_unfinished',
                'The agent has not finished. Wait for it, or stop it first.',
              );
            if (blocking > 0 && !body.force) {
              throw new HttpError(
                409,
                'review_blocked',
                `${blocking} blocking review comment${blocking === 1 ? ' is' : 's are'} still open`,
                { blocking },
              );
            }
          },
        }).catch((error: unknown) => {
          // The person may still move the ticket on without a merge: say which ticket.
          if (
            error instanceof HttpError &&
            ['worktree_missing', 'run_set_aside', 'run_undone'].includes(error.code)
          ) {
            throw new HttpError(409, error.code, error.message, { ticketId: ticket?.id ?? null });
          }
          throw error;
        });
      let result = await merge();
      // A conflict takes the pipeline's ladder (M5): heal, the run's agent, a resolver run, a person.
      if (!result.ok && result.conflicts.length > 0) {
        const laddered = await tickets.conflictLadder.afterPersonMerge({
          run,
          first: result,
          project,
          ticketKey: ticket?.key ?? null,
          merge,
        });
        result = { ...laddered.result, resolution: laddered.resolution };
      }
      // A person merged the ticket's work (the Board's drag to Done): the issue write-back and
      // closeOnDone hear of it like of the pipeline's merge, and it ends an earlier hold. Work that
      // was already in main is no new merge (its sha would be main's HEAD, not this merge).
      if (result.ok && !result.alreadyMerged && blocking > 0)
        runs.note(run.id, 'review_blocking_overridden', { count: blocking });
      if (result.ok && !result.alreadyMerged) {
        runs.note(run.id, 'merged_by_person', {
          ...(result.commitSha ? { commitSha: result.commitSha } : {}),
          ...(result.commitOid ? { commitOid: result.commitOid } : {}),
          ...(result.commitUnverified ? { commitUnverified: true } : {}),
        });
      }
      if (result.ok) runs.resolve(run.id, 'merged');
      const {
        commitOid: _commitOid,
        commitUnverified: _commitUnverified,
        mainHead: _mainHead,
        ...response
      } = result;
      return response;
    },
  );

  app.post<{ Params: { id: string } }>(
    '/api/projects/:id/build-demo',
    async (request): Promise<BuildDemoResponse> => {
      const row = db.select().from(projects).where(eq(projects.id, request.params.id)).get();
      if (!row) throw notFound('no such project');
      const body = BuildDemoBody.parse(request.body ?? {});
      return buildDemoTarget({ db, runs }, toProject(row), body.targetId);
    },
  );

  // The container preview of the project's main workspace (compose; same shape as a run's preview).
  app.get<{ Params: { id: string } }>(
    '/api/projects/:id/preview',
    async (request): Promise<MainPreviewStatus> => runs.mainPreviews.status(request.params.id, request.host),
  );

  app.post<{ Params: { id: string } }>(
    '/api/projects/:id/preview/framing',
    async (request): Promise<MainPreviewStatus> =>
      runs.mainPreviews.recheckFraming(request.params.id, request.host),
  );

  app.post<{ Params: { id: string } }>(
    '/api/projects/:id/preview/start',
    async (request): Promise<MainPreviewStatus> => {
      const body = StartMainPreviewBody.parse(request.body ?? {});
      return runs.mainPreviews.start(request.params.id, request.host, body);
    },
  );

  app.post<{ Params: { id: string } }>(
    '/api/projects/:id/preview/restart',
    async (request): Promise<MainPreviewStatus> => runs.mainPreviews.restart(request.params.id, request.host),
  );

  app.post<{ Params: { id: string } }>(
    '/api/projects/:id/preview/stop',
    async (request): Promise<MainPreviewStatus> => runs.mainPreviews.stop(request.params.id, request.host),
  );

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

  if (process.env.NODE_ENV === 'production') {
    void toolchain.startupTools();
  }

  app.get('/api/toolchain/status', async (): Promise<ToolchainStatusResponse> => toolchain.getStatus());

  app.post<{ Params: { provider: string } }>(
    '/api/toolchain/:provider/action',
    async (request): Promise<ToolchainActionResponse> => {
      const provider = AgentId.parse(request.params.provider);
      const body = ToolchainActionBody.parse(request.body ?? {});
      try {
        return await toolchain.executeAction(provider, body);
      } catch (err) {
        throw badRequest((err as Error).message);
      }
    },
  );

  app.post<{ Params: { id: string } }>(
    '/api/toolchain/sdk/:id/action',
    async (request): Promise<SdkActionResponse> =>
      toolchain.executeSdkAction(request.params.id, SdkActionBody.parse(request.body ?? {})),
  );

  // An SDK Emberline does not know: added here, then installed with the action above.
  app.post('/api/toolchain/custom-sdks', async (request): Promise<ToolchainStatusResponse> => {
    const sdk = CustomSdkInput.safeParse(request.body);
    if (!sdk.success) throw badRequest(sdk.error.issues[0]?.message ?? 'invalid SDK');
    toolchain.addCustomSdk(sdk.data);
    return toolchain.getStatus();
  });
  app.delete<{ Params: { id: string } }>(
    '/api/toolchain/custom-sdks/:id',
    async (request): Promise<ToolchainStatusResponse> => {
      await toolchain.removeCustomSdk(request.params.id);
      return toolchain.getStatus();
    },
  );
  app.delete<{ Params: { id: string } }>(
    '/api/toolchain/suggested-sdks/:id',
    async (request): Promise<ToolchainStatusResponse> => {
      await toolchain.dismissSuggestedSdk(request.params.id);
      return toolchain.getStatus();
    },
  );

  app.post('/api/toolchain/update-all', async () => {
    const res = await toolchain.updateAllInstalled();
    const status = await toolchain.getStatus();
    return { ...res, status };
  });

  app.get('/api/factory/settings', async (): Promise<FactorySettings> => getFactorySettings(db));

  const gateValues = (s: FactorySettings) => ({
    selfHealingBuildGate: s.selfHealingBuildGate,
    holdUncheckedWork: s.holdUncheckedWork,
    antiSlopGate: s.antiSlopGate,
    secretGuardGate: s.secretGuardGate,
    crossProviderCritic: s.crossProviderCritic,
    mergeWhenChecksPass: s.mergeWhenChecksPass,
    requireCompletionSignal: s.requireCompletionSignal,
  });
  const projectSettingsResponse = (projectId: string): ProjectSettingsResponse => ({
    localOnly: projectIsLocalOnly(db, projectId),
    gates: readProjectGates(db, projectId),
    effective: gateValues(effectiveFactorySettings(db, projectId)),
    global: gateValues(getFactorySettings(db)),
  });

  app.get<{ Params: { id: string } }>(
    '/api/projects/:id/settings',
    async (request): Promise<ProjectSettingsResponse> => {
      const row = db.select().from(projects).where(eq(projects.id, request.params.id)).get();
      if (!row) throw notFound('no such project');
      return projectSettingsResponse(row.id);
    },
  );

  app.patch<{ Params: { id: string } }>(
    '/api/projects/:id/settings',
    async (request): Promise<ProjectSettingsResponse> => {
      const row = db.select().from(projects).where(eq(projects.id, request.params.id)).get();
      if (!row) throw notFound('no such project');
      const body = UpdateProjectSettingsBody.safeParse(request.body ?? {});
      if (!body.success)
        throw badRequest(
          'send { gates: { <gate>: true | false | null }, localOnly: true | false } with known gate names only',
        );
      const gates: Record<string, boolean> = { ...readProjectGates(db, row.id) };
      for (const [key, value] of Object.entries(body.data.gates ?? {})) {
        if (value === null) delete gates[key];
        else if (value !== undefined) gates[key] = value;
      }
      const { localOnly } = body.data;
      writeProjectSettings(db, row.id, { gates, ...(localOnly === undefined ? {} : { localOnly }) });
      return projectSettingsResponse(row.id);
    },
  );

  app.get<{ Params: { id: string }; Querystring: { days?: string } }>(
    '/api/projects/:id/usage',
    async (request): Promise<ProjectUsageResponse> => {
      const row = db.select().from(projects).where(eq(projects.id, request.params.id)).get();
      if (!row) throw notFound('no such project');
      const days = Math.min(90, Math.max(1, Number(request.query.days ?? 7) || 7));
      const fSettings = getFactorySettings(db);
      return {
        projectId: row.id,
        days: runs.usageByDay(row.id, days),
        runsLast24h: tickets.runsLast24h(row.id),
        maxAutoRunsPerProjectPerDay: fSettings.maxAutoRunsPerProjectPerDay,
        maxTicketDepth: fSettings.maxTicketDepth,
        budgetExhausted: tickets.dailyBudgetExhausted(row.id, fSettings.maxAutoRunsPerProjectPerDay),
      };
    },
  );

  const summaryResponse = (projectId: string): ProjectSummaryResponse => {
    const text = [projectSummary(db, projectId), groupContext(db, projectId, { memory: true })]
      .filter(Boolean)
      .join('\n\n');
    return {
      ...readProjectSummary(db, projectId),
      text,
      estimatedTokens: Math.ceil(text.length / 4),
      comparison: compareProjectSummary(db, projectId, (id) => runs.getTelemetry(id)),
    };
  };

  app.get<{ Params: { id: string } }>(
    '/api/projects/:id/summary',
    async (request): Promise<ProjectSummaryResponse> => {
      const row = db.select().from(projects).where(eq(projects.id, request.params.id)).get();
      if (!row) throw notFound('no such project');
      return summaryResponse(row.id);
    },
  );

  app.patch<{ Params: { id: string } }>(
    '/api/projects/:id/summary',
    async (request): Promise<ProjectSummaryResponse> => {
      const row = db.select().from(projects).where(eq(projects.id, request.params.id)).get();
      if (!row) throw notFound('no such project');
      writeProjectSummary(db, row.id, UpdateProjectSummaryBody.parse(request.body ?? {}));
      return summaryResponse(row.id);
    },
  );

  app.get<{ Params: { id: string } }>(
    '/api/projects/:id/token-limit',
    async (request): Promise<TokenLimitSettings> => {
      const row = db.select().from(projects).where(eq(projects.id, request.params.id)).get();
      if (!row) throw notFound('no such project');
      return readTokenLimit(db, row.id);
    },
  );

  app.put<{ Params: { id: string } }>(
    '/api/projects/:id/token-limit',
    async (request): Promise<TokenLimitSettings> => {
      const row = db.select().from(projects).where(eq(projects.id, request.params.id)).get();
      if (!row) throw notFound('no such project');
      writeTokenLimit(db, row.id, TokenLimitSettings.parse(request.body ?? {}));
      return readTokenLimit(db, row.id);
    },
  );

  app.patch('/api/factory/settings', async (request): Promise<FactorySettings> =>
    saveFactorySettings(
      { db, runs, scheduler, toolchain },
      UpdateFactorySettingsBody.parse(request.body ?? {}),
    ),
  );

  app.post('/api/factory/provider-login', async (request, reply): Promise<ProviderLoginResponse> => {
    const body = ProviderLoginBody.parse(request.body ?? {});
    const provider = body.provider;
    const entry = PROVIDER_REGISTRY[provider];

    // Automatically enable this provider so it appears in routing selectors immediately
    const current = getFactorySettings(db);
    if (!current.enabledProviders.includes(provider)) {
      updateFactorySettings(db, {
        enabledProviders: [...current.enabledProviders, provider],
      });
    }

    const toolStatus = await toolchain.getToolStatus(provider);
    const autoInstallStep = !toolStatus.installed
      ? `printf "\\033[1;33m${entry.shortLabel} CLI not yet installed in /opt/ai-tools — installing latest version now...\\033[0m\\n"; ${toolStatus.installCommand}`
      : '';

    const loginSpecs: Record<typeof provider, { cmd: string; instructions: string }> = {
      claude: {
        cmd: 'claude login',
        instructions:
          'Follow the Anthropic OAuth URL in the terminal to sign in with your Claude subscription.',
      },
      antigravity: {
        cmd: 'agy login',
        instructions:
          'Open the URL in your browser, sign in with your Google account, and paste the code it shows into the terminal. If the CLI asks how to sign in first, choose Google OAuth.',
      },
      // Device code flows: the browser flows wait for a redirect to localhost, which is the runner
      // container, not the machine the browser runs on.
      codex: {
        cmd: 'codex login --device-auth',
        instructions:
          'Open the URL in your browser and enter the code shown in the terminal. If OpenAI refuses the code, turn on device code sign-in for Codex in your ChatGPT security settings first.',
      },
      copilot: {
        cmd: 'copilot login --device-code',
        instructions: 'Open the URL in your browser and enter the code shown in the terminal.',
      },
      aider: {
        cmd: 'aider --version',
        instructions: 'Aider uses your configured Anthropic, OpenAI, or Gemini credentials.',
      },
      opencode: {
        cmd: 'opencode --version',
        instructions: 'OpenCode uses the models of your own servers and needs no sign-in.',
      },
    };

    const spec = loginSpecs[provider];
    const shellScript = [
      `printf "\\033[1;36m=== ${entry.label} — Interactive Account Login ===\\033[0m\\n"`,
      `printf "${spec.instructions}\\n\\n"`,
      autoInstallStep,
      spec.cmd,
      `exec ${RUNNER_BIN.bash} -i`,
    ]
      .filter(Boolean)
      .join('; ');

    // The image's bash by its path: the runner's PATH starts with a directory agents can write.
    const session = await ptyd.get().spawn({
      file: RUNNER_BIN.bash,
      args: ['-c', shellScript],
      cwd: config.workspacesDir,
      signIn: 'all',
      meta: {
        kind: 'shell',
        title: `Sign in to ${entry.shortLabel}`,
      },
    });

    reply.code(201);
    return {
      provider,
      terminal: {
        id: session.id,
        title: session.meta.title ?? `Sign in to ${entry.shortLabel}`,
        kind: 'shell',
        projectId: null,
        runId: null,
        status: session.status,
        exitCode: session.exitCode,
        createdAt: session.createdAt,
      },
      command: spec.cmd,
      instructions: spec.instructions,
    };
  });

  const antigravityQuota = new AntigravityQuotaReader({
    client: () =>
      ptyd.status === 'connected' &&
      ptyd.available &&
      getFactorySettings(db).enabledProviders.includes('antigravity') &&
      hasNonEmptyAntigravitySecrets(homeOf('antigravity', RUNNER_HOME))
        ? ptyd.get()
        : null,
    runnerHome: RUNNER_HOME,
    toolsDir: process.env.EMBERLINE_TOOLS_DIR ?? '/opt/ai-tools',
  });

  app.get<{ Querystring: { refresh?: string } }>(
    '/api/factory/claude-usage',
    async (request): Promise<ClaudeUsageTelemetry> => {
      // Core reads the runner home itself (the runner-home volume, mounted read-only).
      const opts = { forceRefresh: request.query.refresh === '1', timeZone: config.timeZone };
      const [usage, quota] = await Promise.all([
        claudeUsageTelemetry(RUNNER_HOME, opts),
        antigravityQuota.read(opts),
      ]);
      return { ...usage, antigravityQuota: quota };
    },
  );

  const fileOperations = new FileOperations(config.workspacesDir);
  app.addHook('onListen', async () => fileOperations.start());
  app.addHook('onClose', async () => fileOperations.stop());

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
    const run = runs.get(targetId);
    if (!run || run.projectId !== project.id) throw notFound('no such run target for this project');
    return { project, workspacePath: run.worktreePath };
  };

  app.get<{ Params: { id: string }; Querystring: { targetId?: string } }>(
    '/api/projects/:id/files',
    async (request): Promise<WorkspaceFileListResponse> => {
      const targetId = request.query.targetId ?? 'main';
      const { workspacePath } = resolveProjectTargetPath(request.params.id, targetId);
      const entries = await listWorkspaceFilesFlat(workspacePath);
      return {
        targetId,
        workspacePath,
        entries,
      };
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
        return await writeWorkspaceFileContent(workspacePath, body.targetId, body.path, body.content);
      } catch (err) {
        throw badRequest((err as Error).message);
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
          .send(raw.buffer);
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
        return await uploadWorkspaceFiles(workspacePath, body.targetId, body.files);
      } catch (err) {
        throw badRequest((err as Error).message);
      }
    },
  );

  app.get<{ Params: { id: string } }>('/api/projects/:id/export.tar.gz', async (request, reply) => {
    const row = db.select().from(projects).where(eq(projects.id, request.params.id)).get();
    if (!row) throw notFound('no such project');
    const archive = await exportProjectTarGz(row.path);
    return reply
      .header('content-type', 'application/gzip')
      .header('content-disposition', contentDisposition('attachment', `${row.slug}.tar.gz`))
      .send(archive);
  });

  /** Steps noted before a test account was saved, and those of scripts, may still show its password. */
  const withoutPasswords = (projectId: string, snap: BrowserViewportSnapshot): BrowserViewportSnapshot => {
    const mask = projectPasswordMask(db, projectId);
    return {
      ...snap,
      agentActions: snap.agentActions?.map((a) => ({ ...a, summary: mask(a.summary) })),
    };
  };

  app.get<{ Params: { id: string }; Querystring: { targetId?: string; run?: string } }>(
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
      if (runnerSnap)
        return withoutPasswords(project.id, withRunActivity(runnerSnap, agentActions, agentActive));
      const fallback = await captureBrowserViewportSnapshot({ targetUrl: demoUrl });
      return withoutPasswords(project.id, { ...fallback, agentActions, agentActive });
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
      if (runnerSnap)
        return withoutPasswords(project.id, withRunActivity(runnerSnap, agentActions, agentActive));
      const fallback = await captureBrowserViewportSnapshot({
        targetUrl: body.url ?? demoUrl,
      });
      return withoutPasswords(project.id, { ...fallback, agentActions, agentActive });
    },
  );

  // --- Interactive Roadmap, Milestones & AI Brainstorming Studio ---

  app.get<{ Params: { id: string } }>(
    '/api/projects/:id/roadmap',
    async (request): Promise<ProjectRoadmapState> => {
      const row = db.select().from(projects).where(eq(projects.id, request.params.id)).get();
      if (!row) throw notFound('no such project');
      return getProjectRoadmap(toProject(row), tickets);
    },
  );

  app.post<{ Params: { id: string } }>(
    '/api/projects/:id/roadmap/auto-generate',
    async (request): Promise<AutoGenerateRoadmapResponse> => {
      const row = db.select().from(projects).where(eq(projects.id, request.params.id)).get();
      if (!row) throw notFound('no such project');
      const body = AutoGenerateRoadmapBody.parse(request.body ?? {});
      return autoGenerateProjectRoadmap(toProject(row), tickets, body);
    },
  );

  app.post<{ Params: { id: string } }>(
    '/api/projects/:id/roadmap/milestones',
    async (request, reply): Promise<ProjectRoadmapState> => {
      const row = db.select().from(projects).where(eq(projects.id, request.params.id)).get();
      if (!row) throw notFound('no such project');
      const body = CreateMilestoneBody.parse(request.body ?? {});
      const state = await addRoadmapMilestone(toProject(row), tickets, body);
      reply.code(201);
      return state;
    },
  );

  app.delete<{ Params: { id: string; milestoneId: string } }>(
    '/api/projects/:id/roadmap/milestones/:milestoneId',
    async (request): Promise<ProjectRoadmapState> => {
      const row = db.select().from(projects).where(eq(projects.id, request.params.id)).get();
      if (!row) throw notFound('no such project');
      try {
        return await deleteRoadmapMilestone(toProject(row), tickets, request.params.milestoneId);
      } catch (err) {
        throw badRequest((err as Error).message);
      }
    },
  );

  app.post<{ Params: { id: string } }>(
    '/api/projects/:id/roadmap/items',
    async (request, reply): Promise<ProjectRoadmapState> => {
      const row = db.select().from(projects).where(eq(projects.id, request.params.id)).get();
      if (!row) throw notFound('no such project');
      const body = CreateRoadmapItemBody.parse(request.body ?? {});
      try {
        const state = await addRoadmapItem(toProject(row), tickets, body);
        reply.code(201);
        return state;
      } catch (err) {
        throw badRequest((err as Error).message);
      }
    },
  );

  app.patch<{ Params: { id: string; itemId: string } }>(
    '/api/projects/:id/roadmap/items/:itemId',
    async (request): Promise<ProjectRoadmapState> => {
      const row = db.select().from(projects).where(eq(projects.id, request.params.id)).get();
      if (!row) throw notFound('no such project');
      const body = UpdateRoadmapItemBody.parse(request.body ?? {});
      try {
        return await updateRoadmapItem(toProject(row), tickets, request.params.itemId, body);
      } catch (err) {
        throw notFound((err as Error).message);
      }
    },
  );

  app.delete<{ Params: { id: string; itemId: string } }>(
    '/api/projects/:id/roadmap/items/:itemId',
    async (request): Promise<ProjectRoadmapState> => {
      const row = db.select().from(projects).where(eq(projects.id, request.params.id)).get();
      if (!row) throw notFound('no such project');
      return deleteRoadmapItem(toProject(row), tickets, request.params.itemId);
    },
  );

  app.post<{ Params: { id: string } }>(
    '/api/projects/:id/roadmap/brainstorm',
    async (request): Promise<BrainstormResponse> => {
      const row = db.select().from(projects).where(eq(projects.id, request.params.id)).get();
      if (!row) throw notFound('no such project');
      const body = BrainstormRequestBody.parse(request.body ?? {});
      return runProjectBrainstorm(toProject(row), tickets, body);
    },
  );

  app.post<{ Params: { id: string } }>(
    '/api/projects/:id/roadmap/dispatch',
    async (request): Promise<DispatchRoadmapItemsResponse> => {
      const row = db.select().from(projects).where(eq(projects.id, request.params.id)).get();
      if (!row) throw notFound('no such project');
      const body = DispatchRoadmapItemsBody.parse(request.body ?? {});
      return dispatchRoadmapItems(toProject(row), tickets, body);
    },
  );

  app.post<{ Params: { id: string } }>('/api/projects/:id/cleanup-worktrees', async (request) => {
    const row = db.select().from(projects).where(eq(projects.id, request.params.id)).get();
    if (!row) throw notFound('no such project');
    return runs.garbageCollect({
      projectId: row.id,
      keepRecent: 0,
      includeFailed: true,
      pruneWorktrees: true,
    });
  });

  app.delete<{ Params: { id: string }; Querystring: { deleteFiles?: string; dropWaits?: string } }>(
    '/api/projects/:id',
    async (request) => {
      const projectId = request.params.id;
      const row = db.select().from(projects).where(eq(projects.id, projectId)).get();
      if (!row) throw notFound('no such project');
      // Tasks of other projects may wait for one of this project's: asked before anything stops.
      edgesToDrop(db, [projectId], { agreed: request.query.dropWaits === '1', deleted: true });
      // Another device may start a task meanwhile, or delete the project too.
      const deletionEnded = await runs.deletionBegins(projectId, row.path);
      try {
        tickets.setAutoChain(projectId, false);
        runs.gitGateway.forgetClone(projectId);
        // Live runs stop first (a run in setup gets its setup command killed): a teardown must not
        // take services down under a working agent.
        for (const run of runs.list()) {
          if (run.projectId === projectId && !run.endedAt) {
            await runs.stop(run.id, { reason: 'project removed' }).catch(() => undefined);
          }
        }
        // worktree.yml teardown (e.g. `docker compose down`) before the worktrees go; best effort,
        // waited for a bounded time.
        const teardown = await runs.teardownProjectWorktrees(projectId).catch((err: unknown) => {
          request.log.warn({ err, projectId }, 'worktree.yml teardown before deleting the project failed');
          return {
            finished: true,
            settled: Promise.resolve(),
            composeDownDone: false,
            failedDowns: new Set<string>(),
          };
        });
        try {
          // A teardown that finished took the compose projects down already, and one still running
          // takes them all down itself: not a second time beside it. Only a finished one's failed downs are retried.
          const composeDone = teardown.composeDownDone || !teardown.finished;
          const failedDowns = teardown.finished ? teardown.failedDowns : new Set<string>();
          for (const run of runs.list()) {
            if (run.projectId === projectId) {
              await runs.remove(run.id, { composeDone, failedDowns }).catch(() => {});
            }
          }

          // A pull's heal or a release's checks a crash left: their teardown and compose project
          // first, while the worktrees and the project are still there.
          await gitPage?.sweepLeftovers(projectId).catch(() => undefined);
          // Never pull the worktrees out from under a teardown that still runs: they go once it ended.
          const worktreeSlugDir = path.join(config.workspacesDir, '.worktrees', row.slug);
          // Files the Docker engine's containers left may need handing back first (runs.removeTree).
          const removeWorktrees = () => runs.removeTree(worktreeSlugDir);
          if (teardown.finished) await removeWorktrees();
          else void teardown.settled.then(removeWorktrees);

          // A folder registered in place is the user's own repository: only an explicit request deletes it.
          const flag = request.query.deleteFiles;
          const shouldDeleteFiles =
            readImportSource(db, projectId) === 'folder'
              ? flag === '1' || flag === 'true'
              : flag !== '0' && flag !== 'false';
          const resolvedWorkspace = path.resolve(row.path);
          const resolvedRoot = path.resolve(config.workspacesDir);
          if (
            shouldDeleteFiles &&
            resolvedWorkspace.startsWith(resolvedRoot + path.sep) &&
            resolvedWorkspace !== resolvedRoot
          ) {
            // The worktrees point into this `.git`: a teardown still running may need it.
            if (teardown.finished) await runs.removeTree(resolvedWorkspace);
            else void teardown.settled.then(() => runs.removeTree(resolvedWorkspace));
          }

          // Archived build outputs go with the project (rows and files).
          await runs.outputs.removeProject(projectId).catch((err: unknown) => {
            request.log.warn(
              { err, projectId },
              'removing the archived build outputs of a deleted project failed',
            );
          });
          await fileOperations.removeProject(projectId).catch((err: unknown) => {
            request.log.warn({ err, projectId }, 'removing the deleted files of a deleted project failed');
          });
          const waited = edgesToDrop(db, [projectId], { agreed: true, deleted: true }).map((e) => e.ticketId);
          db.delete(projects).where(eq(projects.id, projectId)).run();
          void browserTabs.forget(projectId).catch(() => undefined);
          tickets.forgetProject(projectId);
          onDeleted?.();
          tickets.publishTickets([...new Set(waited)]);
        } catch (err) {
          // The project stays: its main preview must not be treated as a deleted project's (now, or
          // once a teardown still running gets to it).
          const cancel = () => runs.mainPreviews.cancelRemove(projectId);
          cancel();
          void teardown.settled.then(cancel);
          throw err;
        }

        const nextFirst = db.select().from(projects).orderBy(asc(projects.createdAt)).get();
        saveActiveProjectId(nextFirst?.id ?? null);

        return { ok: true, deletedProjectId: projectId, nextActiveProjectId: nextFirst?.id ?? null };
      } finally {
        deletionEnded();
      }
    },
  );

  // --- F12: Anti-AI-Slop Diff Hygiene Audit & Cross-Provider AI Critic -------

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
