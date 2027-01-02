/** API contracts: projects & AI factory metadata. */
import { z } from 'zod';
import { GitBranchName } from './common.js';
import { HostKeyDetails, SshKeyChoice, SshRemoteProblem } from './ssh-keys.js';
import {
  MATERIALS_MAX_FILES,
  PlannedMaterialSummary,
  ProjectMaterialInfo,
  ProjectMaterialInput,
  REFERENCE_URLS_MAX,
  ReferenceUrl,
} from './project-materials.js';
import { AgentPersona } from './personas.js';
import { ProjectChoices } from '../presets/types.js';

export const ProjectAppType = z.enum([
  'web_saas',
  'fullstack',
  'api_service',
  'ai_agents',
  'cli_tool',
  'mobile_desktop',
  'embedded_iot',
  'library',
  'game_interactive',
  'static_site',
  'custom',
]);
export type ProjectAppType = z.infer<typeof ProjectAppType>;

export const ProjectTechStack = z.object({
  language: z.string().max(200).default(''),
  frontend: z.string().max(200).default(''),
  backend: z.string().max(200).default(''),
  database: z.string().max(200).default(''),
  styling: z.string().max(200).default(''),
  testing: z.string().max(200).default(''),
  versionPolicy: z.string().max(200).optional(),
});
export type ProjectTechStack = z.infer<typeof ProjectTechStack>;

/** https://, ssh:// or scp-style git@host:path. Never starts with "-" (no git option injection). */
const RepoUrl = z
  .string()
  .trim()
  .max(2048)
  .regex(/^(https?:\/\/|ssh:\/\/|git@)[^\s]+$/, 'must be an https://, ssh:// or git@ URL');

/**
 * Where a project's folder came from: Emberline created it (`new`), cloned it (`url`), or
 * registered the user's existing folder in place (`folder`). Removing a `folder` project keeps
 * its files unless the delete asks for them explicitly.
 */
export const ProjectImportSource = z.enum(['folder', 'url', 'new']);
export type ProjectImportSource = z.infer<typeof ProjectImportSource>;

export const Project = z.object({
  id: z.string(),
  name: z.string(),
  slug: z.string(),
  repoUrl: z.string().nullable(),
  defaultBranch: z.string(),
  path: z.string(),
  appType: ProjectAppType,
  description: z.string(),
  techStack: ProjectTechStack.nullable(),
  createdAt: z.string(),
  /** Unknown (null or absent) for projects created before it was recorded. */
  importSource: ProjectImportSource.nullable().optional(),
  /**
   * An import from an address whose clone core has not seen finish (it waits for its own key, runs,
   * or failed): only then does the web read its import status (which finishes the import).
   */
  importUnfinished: z.boolean().optional(),
  /**
   * The project's folder is not on the server: `missing`, or `cloning` once a person let it be cloned
   * again (it runs, or failed). Its import status then tells how that goes. Absent while it is there.
   */
  folder: z.enum(['missing', 'cloning']).optional(),
  /** When a person put it away: it is hidden, and nothing starts in it. Null or absent: in use. */
  archivedAt: z.string().nullable().optional(),
});
export type Project = z.infer<typeof Project>;

export const ArchiveProjectBody = z.object({ archived: z.boolean() });
export type ArchiveProjectBody = z.infer<typeof ArchiveProjectBody>;

/** A direct child of the workspaces directory: one path segment, no separators, `..` or NUL. */
const FolderName = z
  .string()
  .trim()
  .min(1)
  .max(255)
  .refine((f) => !/[/\\\0]/.test(f) && f !== '.' && f !== '..', 'must be a single folder name');

export const ProjectSource = z.enum(['new', 'import_url', 'import_folder']);
export type ProjectSource = z.infer<typeof ProjectSource>;

/** Per-project gate overrides. An absent key inherits the global factory setting. */
export const ProjectGateOverrides = z
  .object({
    selfHealingBuildGate: z.boolean().optional(),
    holdUncheckedWork: z.boolean().optional(),
    antiSlopGate: z.boolean().optional(),
    secretGuardGate: z.boolean().optional(),
    crossProviderCritic: z.boolean().optional(),
    mergeWhenChecksPass: z.boolean().optional(),
    requireCompletionSignal: z.boolean().optional(),
  })
  .strict();
export type ProjectGateOverrides = z.infer<typeof ProjectGateOverrides>;

const CreateProjectFields = z.object({
  name: z.string().trim().min(1).max(80),
  mode: z.enum(['manual', 'wizard']).default('manual'),
  repoUrl: RepoUrl.optional().or(z.literal('').transform(() => undefined)),
  /**
   * The branch runs merge into. Absent: `main` for a new project; for `import_url`, the branch the
   * clone checks out (the repository's default). Given for `import_url`, it is the branch cloned.
   */
  defaultBranch: GitBranchName.optional(),
  appType: ProjectAppType.default('custom'),
  description: z.string().trim().max(4000).default(''),
  techStack: ProjectTechStack.optional(),
  architectureNotes: z.string().trim().max(20_000).optional(),
  referenceDocs: z.string().trim().max(40_000).optional(),
  initGit: z.boolean().optional(),
  seedStarterTickets: z.boolean().default(false),
  /** v2 wizard fields; all optional so old payloads parse unchanged. */
  source: ProjectSource.optional(),
  presetId: z.string().min(1).max(100).optional(),
  choices: ProjectChoices.optional(),
  gates: ProjectGateOverrides.optional(),
  startFactory: z.boolean().optional(),
  vision: z.string().trim().max(4000).optional(),
  /** `import_folder`: name of a direct child of the workspaces directory. */
  folder: FolderName.optional(),
  /**
   * `import_url` with an ssh address: the key the project uses (default `shared`). `own` creates the
   * project with its own key and starts no clone (`awaiting_key`) until `POST …/import-clone`.
   */
  sshKeyChoice: SshKeyChoice.optional(),
  /** Wizard (new project) only: files committed to docs/reference/ and links listed in PROJECT.md. */
  materials: z
    .array(ProjectMaterialInput)
    .max(MATERIALS_MAX_FILES, `Attach at most ${MATERIALS_MAX_FILES} files.`)
    .optional(),
  referenceUrls: z
    .array(ReferenceUrl)
    .max(REFERENCE_URLS_MAX, `Add at most ${REFERENCE_URLS_MAX} links.`)
    .optional(),
});

type SourceFields = { source?: ProjectSource; folder?: string; repoUrl?: string };
const hasFolder = (b: SourceFields) => b.source !== 'import_folder' || b.folder !== undefined;
const hasRepoUrl = (b: SourceFields) => b.source !== 'import_url' || b.repoUrl !== undefined;
const FOLDER_RULE = { path: ['folder'], message: 'folder is required for import_folder' };
const REPO_URL_RULE = { path: ['repoUrl'], message: 'repoUrl is required for import_url' };

export const CreateProjectBody = CreateProjectFields.refine(hasFolder, FOLDER_RULE).refine(
  hasRepoUrl,
  REPO_URL_RULE,
);
export type CreateProjectBody = z.input<typeof CreateProjectBody>;

/** `error` codes of a 409 from `POST /api/projects` that the wizard tells apart. */
export const PROJECT_CONFLICT = {
  /** A project already has this name's slug. */
  nameTaken: 'name_taken',
  /** A create for this slug (or this folder) is running right now. */
  beingCreated: 'being_created',
  /** The slug's directory exists in the workspaces directory (e.g. a leftover folder). */
  directoryExists: 'directory_exists',
} as const;

/** A project's own public key as the wizard shows it, to add as a deploy key before the clone. */
export const ImportSshKey = z.object({ publicKey: z.string(), fingerprint: z.string() });
export type ImportSshKey = z.infer<typeof ImportSshKey>;

export const CreateProjectResponse = z.object({
  project: Project,
  /** Terminal running `git clone`, when a repo URL was given (null while `awaiting_key`). */
  terminalId: z.string().nullable(),
  /** An import with its own key: created, no clone yet; the key to add on the forge. */
  importStatus: z.literal('awaiting_key').optional(),
  sshKey: ImportSshKey.optional(),
  /** The project exists but a later step failed (e.g. its tickets); shown to the person. */
  warning: z.string().optional(),
});
export type CreateProjectResponse = z.infer<typeof CreateProjectResponse>;

/** `POST /api/projects/preview` takes the creation body with each file's name, type and size instead of its bytes. Writes nothing. */
export const ProjectPreviewBody = CreateProjectFields.extend({
  materials: z
    .array(ProjectMaterialInfo)
    .max(MATERIALS_MAX_FILES, `Attach at most ${MATERIALS_MAX_FILES} files.`)
    .optional(),
})
  .refine(hasFolder, FOLDER_RULE)
  .refine(hasRepoUrl, REPO_URL_RULE);
export type ProjectPreviewBody = z.input<typeof ProjectPreviewBody>;

export const ProjectPreviewResponse = z.object({
  projectMd: z.string(),
  claudeMd: z.string(),
  worktreeYml: z.string(),
  starterFiles: z.array(z.string()),
  tickets: z.array(
    z.object({
      /** Stable id within the preview ('bootstrap', 'deploy', 'factory'); `dependsOn` refers to it. */
      key: z.string(),
      title: z.string(),
      persona: AgentPersona,
      /** Keys of the tickets this one depends on. */
      dependsOn: z.array(z.string()),
    }),
  ),
  gates: ProjectGateOverrides,
  /** Notes for the summary, e.g. that the Docker engine would preview the container. */
  notes: z.array(z.string()),
  /** Where each file of the body's `materials` is committed, in the body's order. */
  materials: z.array(PlannedMaterialSummary).default([]),
});
export type ProjectPreviewResponse = z.infer<typeof ProjectPreviewResponse>;

export const ImportStatusResponse = z.object({
  /** `awaiting_key`: an import with its own key, not cloned yet (`POST …/import-clone` starts it). */
  status: z.enum(['awaiting_key', 'cloning', 'ready', 'failed']),
  /** Clone process exit code once finished. */
  exitCode: z.number().int().nullable(),
  terminalId: z.string().nullable(),
  /** Tail of the clone terminal output. */
  tail: z.string(),
  /** Why a clone failed, in a plain sentence, when core can tell (a tag, a missing branch, no commit). */
  reason: z.string().optional(),
  /** The git gateway's reason for an ssh clone that failed in a way the wizard offers a fix for. */
  code: SshRemoteProblem.optional(),
  /** host_key_unknown / host_key_changed: the key the server offered (absent when it offered no known type). */
  hostKey: HostKeyDetails.optional(),
  /** `awaiting_key`: the project's own public key (null once it was deleted). */
  sshKey: ImportSshKey.nullable().optional(),
});
export type ImportStatusResponse = z.infer<typeof ImportStatusResponse>;

/**
 * `POST /api/projects/:id/import-clone`: the clone terminal it started. For an import that was never
 * cloned, and for a project whose folder is gone.
 */
export const ImportCloneResponse = z.object({ terminalId: z.string() });
export type ImportCloneResponse = z.infer<typeof ImportCloneResponse>;

const DetectedService = z.object({ name: z.string(), command: z.string(), preview: z.boolean().optional() });

/** Largest `.emberline/worktree.yml` detection reads and an import may approve. */
export const MAX_WORKTREE_YML_BYTES = 64 * 1024;

/** A repo's own `.emberline/worktree.yml`: `content` is the blob committed in HEAD. */
export const ExistingWorktreeYml = z.object({
  /** HEAD's blob; null when it is not committed or cannot be used (link, not a file, too large). */
  content: z.string().nullable(),
  /** sha256 of `content`; adopt's `worktreeYmlSha256` must match it to approve the file. */
  sha256: z.string().nullable(),
  /** Read or schema errors; a file with errors can never be approved. */
  errors: z.array(z.string()),
  /** The file exists only in the working tree; only HEAD's committed version can be approved. */
  notCommitted: z.boolean(),
  /** The working tree's copy is not HEAD's (edited, deleted or unreadable); `content` is HEAD's. */
  workingTreeDiffers: z.boolean(),
});
export type ExistingWorktreeYml = z.infer<typeof ExistingWorktreeYml>;

export const ProjectDetectResponse = z.object({
  detected: z.object({
    /** Best-effort project type, used to scope the choices. */
    appType: ProjectAppType,
    choices: ProjectChoices,
    commands: z.object({
      setup: z.array(z.string()),
      build: z.string().optional(),
      test: z.string().optional(),
      lint: z.string().optional(),
      services: z.array(DetectedService),
    }),
    files: z.object({
      projectMd: z.boolean(),
      claudeMd: z.boolean(),
      agentsMd: z.boolean(),
      worktreeYml: z.boolean(),
    }),
    /** Present when the repo has a `.emberline/worktree.yml`. */
    worktreeYml: ExistingWorktreeYml.nullable(),
    /**
     * The repository's .gitignore ignores the file (git check-ignore): adopt would force it into
     * the repository, so the wizard leaves it unticked. Absent from cores before 0.8.0.
     */
    ignored: z
      .object({ projectMd: z.boolean(), claudeMd: z.boolean(), worktreeYml: z.boolean() })
      .default({ projectMd: false, claudeMd: false, worktreeYml: false }),
  }),
  /** Generated content, only for files the repo does not have. */
  suggestions: z.object({
    projectMd: z.string().optional(),
    claudeMd: z.string().optional(),
    worktreeYml: z.string().optional(),
  }),
});
export type ProjectDetectResponse = z.infer<typeof ProjectDetectResponse>;

export const AdoptWriteFile = z.enum(['projectMd', 'claudeMd', 'worktreeYml']);
export type AdoptWriteFile = z.infer<typeof AdoptWriteFile>;

export const AdoptProjectBody = z
  .object({
    /** Detected (or corrected) project type; the project row keeps its type when absent. */
    appType: ProjectAppType.optional(),
    choices: ProjectChoices.default({}),
    gates: ProjectGateOverrides.default({}),
    /** Missing files to write and commit; existing files are never overwritten. */
    write: z.array(AdoptWriteFile).max(3).default([]),
    startFactory: z.boolean().default(false),
    vision: z.string().trim().max(4000).default(''),
    /** The person ticked the repo's own worktree.yml on the summary: store it as approved. */
    approveWorktreeYml: z.boolean().default(false),
    /** sha256 of the worktree.yml content the person reviewed (from detection). */
    worktreeYmlSha256: z
      .string()
      .regex(/^[0-9a-f]{64}$/)
      .optional(),
  })
  .refine((b) => !b.approveWorktreeYml || b.worktreeYmlSha256 !== undefined, {
    path: ['worktreeYmlSha256'],
    message: "approving the repo's worktree.yml needs the sha256 of the reviewed content",
  })
  .refine((b) => !(b.approveWorktreeYml && b.write.includes('worktreeYml')), {
    path: ['approveWorktreeYml'],
    message: "approve the repo's worktree.yml or write a new one, not both",
  })
  .refine((b) => !b.startFactory || b.vision.length > 0, {
    path: ['vision'],
    message: 'starting the factory needs a vision',
  });
export type AdoptProjectBody = z.input<typeof AdoptProjectBody>;

/** Path of each adopt file in the repository. */
export const ADOPT_FILE_PATHS = {
  projectMd: 'PROJECT.md',
  claudeMd: 'CLAUDE.md',
  worktreeYml: '.emberline/worktree.yml',
} as const satisfies Record<AdoptWriteFile, string>;

export const ADOPT_COMMIT_MESSAGE = 'chore: add Emberline project files';

/** `POST /api/projects/:id/adopt/preview`: what adopt would write and commit. No side effects. */
export const AdoptPreviewResponse = z.object({
  /** Repository path -> content, for the ticked missing files. */
  files: z.record(z.string(), z.string()),
  /** Null when nothing is written. */
  commitMessage: z.string().nullable(),
  /** Which worktree.yml runs will use after adopt: Emberline's, the repo's (ticked) or none. */
  worktreeConfig: z.enum(['generated', 'existing']).nullable(),
  /** Paths of `files` the repository ignores: committing them forces them into the repository. */
  ignored: z.array(z.string()).default([]),
});
export type AdoptPreviewResponse = z.infer<typeof AdoptPreviewResponse>;

/** What the wizard says next to a file the repository ignores. */
export const IGNORED_FILE_NOTE = 'ignored by .gitignore — committing it forces it into the repository';

export const AdoptProjectResponse = AdoptPreviewResponse.extend({
  project: Project,
  /** The commit on the checked-out branch, when files were written. Never pushed. */
  commitSha: z.string().nullable(),
  /** The `[Factory]` ticket, when `startFactory` was set. */
  factoryTicketId: z.string().nullable(),
  /** The files were committed but a later step failed (e.g. the ticket); shown to the person. */
  warning: z.string().optional(),
});
export type AdoptProjectResponse = z.infer<typeof AdoptProjectResponse>;

export const WorkspaceFolder = z.object({
  name: z.string(),
  path: z.string(),
  isGitRepo: z.boolean(),
  hasRemote: z.boolean(),
});
export type WorkspaceFolder = z.infer<typeof WorkspaceFolder>;

/** What the first saved version of a folder without version history would take in. */
export const FirstVersion = z.object({
  /** The first of them. */
  files: z.array(z.string()),
  fileCount: z.number(),
  bytes: z.number(),
  /** Files for keys and passwords, and folders (with a `/`) that have a history of their own. */
  leftOut: z.array(z.string()),
  /** Files that go in, although something in them looks like a key. */
  withKeys: z.array(z.string()),
  /** Says which files these are, for {@link FirstVersionBody}. */
  seen: z.string(),
});
export type FirstVersion = z.infer<typeof FirstVersion>;
export const FirstVersionBody = z.object({ seen: z.string().max(100) });

export const WorkspaceFoldersResponse = z.object({ folders: z.array(WorkspaceFolder) });
export type WorkspaceFoldersResponse = z.infer<typeof WorkspaceFoldersResponse>;

/** The gates a project may override, in display order. */
export const PROJECT_GATE_KEYS = [
  'selfHealingBuildGate',
  'holdUncheckedWork',
  'antiSlopGate',
  'secretGuardGate',
  'crossProviderCritic',
  'mergeWhenChecksPass',
  'requireCompletionSignal',
] as const;
export type ProjectGateKey = (typeof PROJECT_GATE_KEYS)[number];

/** `true`/`false` sets an override; `null` removes it (inherit the global value). */
export const ProjectGateUpdates = z
  .object({
    selfHealingBuildGate: z.boolean().nullable().optional(),
    holdUncheckedWork: z.boolean().nullable().optional(),
    antiSlopGate: z.boolean().nullable().optional(),
    secretGuardGate: z.boolean().nullable().optional(),
    crossProviderCritic: z.boolean().nullable().optional(),
    mergeWhenChecksPass: z.boolean().nullable().optional(),
    requireCompletionSignal: z.boolean().nullable().optional(),
  })
  .strict();

export const UpdateProjectSettingsBody = z
  .object({
    gates: ProjectGateUpdates.optional(),
    /** Only models on the user's own servers may work on this project. */
    localOnly: z.boolean().optional(),
    /** Its agents, builds and checks may use the Docker engine, which all projects share. */
    docker: z.boolean().optional(),
    notificationsMuted: z.boolean().optional(),
  })
  .strict()
  .refine((body) => Object.values(body).some((value) => value !== undefined), 'nothing to change');
export type UpdateProjectSettingsBody = z.input<typeof UpdateProjectSettingsBody>;

const GateValues = z.object({
  selfHealingBuildGate: z.boolean(),
  holdUncheckedWork: z.boolean(),
  antiSlopGate: z.boolean(),
  secretGuardGate: z.boolean(),
  crossProviderCritic: z.boolean(),
  mergeWhenChecksPass: z.boolean(),
  requireCompletionSignal: z.boolean(),
});

/** A project's gate overrides, the values its runs use, and the global values they inherit. */
export const ProjectSettingsResponse = z.object({
  /** No agent, review, suggestion or planning step of this project uses a model in the cloud. */
  localOnly: z.boolean(),
  docker: z.boolean(),
  /** There is a Docker engine here at all. */
  dockerEngine: z.boolean(),
  /** Nothing about this project is sent to a phone, ntfy or a webhook. */
  notificationsMuted: z.boolean(),
  gates: ProjectGateOverrides,
  effective: GateValues,
  global: GateValues,
});
export type ProjectSettingsResponse = z.infer<typeof ProjectSettingsResponse>;

export const ProjectBlueprintResponse = z.object({
  projectId: z.string(),
  exists: z.boolean(),
  content: z.string(),
  path: z.string(),
});
export type ProjectBlueprintResponse = z.infer<typeof ProjectBlueprintResponse>;

export const UpdateProjectBlueprintBody = z.object({
  content: z.string().max(200_000),
});
export type UpdateProjectBlueprintBody = z.input<typeof UpdateProjectBlueprintBody>;

export const ActiveProjectPreference = z.object({
  activeProjectId: z.string().nullable(),
});
export type ActiveProjectPreference = z.infer<typeof ActiveProjectPreference>;

/** Claude Code `--permission-mode`. `bypassPermissions` is only sane inside the isolated runner. */
/**
 * `auto` and `bypassPermissions` run unattended (pre-approved tools, no prompts). `default` and
 * `acceptEdits` keep the CLI's approval prompts for commands; `plan` never edits.
 */
export const PermissionMode = z.enum(['default', 'acceptEdits', 'auto', 'plan', 'bypassPermissions']);
export type PermissionMode = z.infer<typeof PermissionMode>;
