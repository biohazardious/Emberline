/** API contracts: unified factory settings, theme, code explorer, checkpoints & browser (F7-F11). */
import { z } from 'zod';
import { BROWSER_PICK_UP_MAX, BrowserPickedElement } from './browser-pick.js';
import { CommitIdentity, DEFAULT_COMMIT_IDENTITY } from './commit-identity.js';
import { AgentPersona, Persona } from './personas.js';
import { TerminalInfo } from './terminals.js';
import { AgentId } from './runs.js';
import { PersonaRouteMap, QuotaPolicy, QuotaPolicyPatch } from './routing.js';
import { DEFAULT_LANGUAGE, Language } from '../i18n/translate.js';

/** `system`: whatever the device it is shown on uses. */
export const ThemeMode = z.enum(['dark', 'light', 'system']);
export type ThemeMode = z.infer<typeof ThemeMode>;

export const ProviderAuthStatus = z.object({
  authenticated: z.boolean(),
  method: z.enum(['oauth_cli', 'api_key', 'host_auth', 'none']),
  label: z.string(),
  cliInstalled: z.boolean().default(true),
  loginCommandHint: z.string(),
  warning: z.string().optional(),
});
export type ProviderAuthStatus = z.infer<typeof ProviderAuthStatus>;

export const ProviderAuthStatusMap = z.object({
  claude: ProviderAuthStatus,
  antigravity: ProviderAuthStatus,
  codex: ProviderAuthStatus,
  copilot: ProviderAuthStatus,
  aider: ProviderAuthStatus,
  opencode: ProviderAuthStatus,
});
export type ProviderAuthStatusMap = z.infer<typeof ProviderAuthStatusMap>;

export const McpServerTransport = z.enum(['stdio', 'sse', 'http']);
export type McpServerTransport = z.infer<typeof McpServerTransport>;

/** What the API shows for a saved value of an MCP server's `env` or `headers`; sent back, it keeps the saved one. */
export const SAVED_VALUE = '••••••••';

export const McpServerEntry = z.object({
  id: z.string().trim().min(1).max(64),
  name: z.string().trim().min(1).max(120),
  description: z.string().max(500).default(''),
  icon: z.string().max(16).default('🔌'),
  transport: McpServerTransport.default('stdio'),
  command: z.string().max(300).default(''),
  args: z.array(z.string()).default([]),
  url: z.string().max(500).nullable().default(null),
  /** For the program of a `stdio` server. */
  env: z.record(z.string(), z.string()).default({}),
  /** Sent with every request to the address of an `sse` or `http` server. */
  headers: z.record(z.string(), z.string()).default({}),
  enabled: z.boolean().default(false),
  builtIn: z.boolean().default(false),
  /** Empty array means available to ALL personas; non-empty restricts to selected personas. */
  personas: z.array(AgentPersona).default([]),
  /** The projects whose agents get it, by id; empty: every project. */
  projects: z.array(z.string()).default([]),
});
export type McpServerEntry = z.infer<typeof McpServerEntry>;

export const SkillPluginCategory = z.enum(['ui_ux', 'architecture', 'security', 'qa', 'workflow', 'custom']);
export type SkillPluginCategory = z.infer<typeof SkillPluginCategory>;

export const SkillPluginEntry = z.object({
  id: z.string().trim().min(1).max(64),
  name: z.string().trim().min(1).max(120),
  description: z.string().max(500).default(''),
  icon: z.string().max(16).default('🧩'),
  category: SkillPluginCategory.default('workflow'),
  instructions: z.string().min(1).max(10_000),
  enabled: z.boolean().default(true),
  builtIn: z.boolean().default(false),
  /** Empty array means injected for ALL personas; non-empty restricts to selected personas. */
  personas: z.array(AgentPersona).default([]),
  /** The projects whose agents get it, by id; empty: every project. */
  projects: z.array(z.string()).default([]),
});
export type SkillPluginEntry = z.infer<typeof SkillPluginEntry>;

/**
 * Servers Emberline came with once and no longer offers. Whoever turned one on keeps it as their own.
 */
export const FORMER_MCP_SERVERS: readonly string[] = ['filesystem-inspector', 'postgres'];

export const DEFAULT_MCP_SERVERS: McpServerEntry[] = [
  {
    id: 'playwright',
    name: 'Playwright Live Browser (CDP)',
    description:
      'Connects agents to the shared Chromium CDP instance (127.0.0.1:9222) for live visual QA, DOM snapshots, and interactive click/type testing.',
    icon: '🌐',
    transport: 'stdio',
    command: 'playwright-mcp',
    args: ['--cdp-endpoint', 'http://127.0.0.1:9222', '--output-dir', './artifacts'],
    url: null,
    env: {},
    headers: {},
    enabled: true,
    builtIn: true,
    personas: ['ui_ux', 'qa', 'coder'],
    projects: [],
  },
  {
    id: 'context7',
    name: 'Context7 Live Library Docs',
    description:
      'Fetches up-to-date, version-accurate official documentation and code examples for npm/PyPI/Crate packages to eliminate hallucinated APIs.',
    icon: '📚',
    transport: 'stdio',
    command: 'npx',
    args: ['-y', '@upstash/context7-mcp'],
    url: null,
    env: {},
    headers: {},
    enabled: false,
    builtIn: true,
    personas: ['architect', 'coder', 'ui_ux', 'dba'],
    projects: [],
  },
  {
    id: 'sequential-thinking',
    name: 'Sequential Thinking & Deep Planner',
    description:
      'Provides structured multi-step reasoning and hypothesis revision tools for complex system architecture and root-cause debugging.',
    icon: '🧠',
    transport: 'stdio',
    command: 'npx',
    args: ['-y', '@modelcontextprotocol/server-sequential-thinking'],
    url: null,
    env: {},
    headers: {},
    enabled: false,
    builtIn: true,
    personas: ['product_owner', 'architect', 'security'],
    projects: [],
  },

  {
    id: 'github',
    name: 'GitHub Repository & PR MCP',
    description:
      'Queries GitHub issues, pull requests, workflow runs, and code search via GITHUB_PERSONAL_ACCESS_TOKEN.',
    icon: '🐙',
    transport: 'stdio',
    command: 'npx',
    args: ['-y', '@modelcontextprotocol/server-github'],
    url: null,
    env: {},
    headers: {},
    enabled: false,
    builtIn: true,
    personas: ['product_owner', 'architect', 'qa'],
    projects: [],
  },
];

export const DEFAULT_SKILL_PLUGINS: SkillPluginEntry[] = [
  {
    id: 'modern-ui-craft',
    name: 'High-Craft UI & Design Systems Skill',
    description:
      'Enforces intentional design tokens, tabular numerals, keyboard navigation, responsive density, and bans generic AI purple-gradient templates.',
    icon: '🎨',
    category: 'ui_ux',
    instructions:
      'DESIGN SYSTEM SKILL: Build interfaces with Linear/Raycast/Stripe-level craft. Always reuse existing CSS custom properties (`var(--...)`), support keyboard shortcuts/focus rings, align numeric columns with `font-variant-numeric: tabular-nums`, and design explicit empty, loading, and error states.',
    enabled: true,
    builtIn: true,
    projects: [],
    personas: ['ui_ux', 'coder'],
  },
  {
    id: 'strict-typescript-zod',
    name: 'Strict Type-Safety & Boundary Validation Skill',
    description:
      'For projects that use TypeScript: mandates end-to-end type inference, Zod schema validation at API/IO boundaries, discriminated unions, and zero `any` casts.',
    icon: '🛡️',
    category: 'architecture',
    instructions:
      'STRICT TYPE-SAFETY SKILL: Validate all external inputs (HTTP bodies, query params, JSON files, env vars) with Zod schemas or explicit type guards at the boundary. Prefer discriminated unions for state machines and never use `any` or `@ts-ignore`.',
    enabled: true,
    builtIn: true,
    projects: [],
    personas: ['architect', 'coder', 'dba'],
  },
  {
    id: 'owasp-security-hardening',
    name: 'OWASP & Secret-Zero Security Skill',
    description:
      'Enforces parameterized queries, path-traversal prevention, CSRF/auth checks, and blocks hardcoded credentials.',
    icon: '🔒',
    category: 'security',
    instructions:
      'SECURITY HARDENING SKILL: Never hardcode secrets or tokens. Always normalize and validate file paths against the workspace root to prevent path traversal, use parameterized queries, and sanitize untrusted HTML/Markdown before rendering.',
    enabled: true,
    builtIn: true,
    projects: [],
    personas: ['security', 'coder', 'dba'],
  },
  {
    id: 'playwright-visual-qa',
    name: 'Playwright Live Browser Verification Skill',
    description:
      'Guides QA and UI engineers to verify rendered DOM states, console errors, and interactive flows in the live browser.',
    icon: '🧪',
    category: 'qa',
    instructions:
      'LIVE BROWSER QA SKILL: After building the project, verify both unit/integration tests and the rendered UI. Check browser console logs for runtime errors or unhandled promise rejections before marking work complete.',
    enabled: true,
    builtIn: true,
    projects: [],
    personas: ['qa', 'ui_ux'],
  },
];

export const FactorySettings = z.object({
  theme: ThemeMode.default('dark'),
  /** Of the interface where a browser has not picked its own, and of notifications. */
  language: Language.default(DEFAULT_LANGUAGE),
  defaultAgent: AgentId.default('claude'),
  enabledProviders: z.array(AgentId).default(['claude']),
  /**
   * The admin accepted that Google does not support Antigravity consumer logins inside third-party
   * tools and may suspend the account. Required to enable Antigravity; installs that already had it
   * enabled keep running without it.
   */
  antigravityTermsAcknowledged: z.boolean().default(false),
  /** The introduction was opened once, on any device: a new install does not open it by itself again. */
  introSeen: z.boolean().default(false),
  /** Per persona: the route to use first and the fallbacks after it. */
  personaRoutes: PersonaRouteMap,
  /** Every persona, deleted ones too; changed through `/api/personas`. */
  personas: z.array(Persona).default([]),
  quotaPolicy: QuotaPolicy.default({ newRuns: 'wait', inFlight: 'wait', failed: 'wait' }),
  autoPickupReady: z.boolean().default(true),
  autoPickupBacklog: z.boolean().default(false),
  mergeWhenChecksPass: z.boolean().default(true),
  selfHealingBuildGate: z.boolean().default(true),
  /** Work that changed code no build, lint or test looked at waits for a person instead of merging by itself. */
  holdUncheckedWork: z.boolean().default(true),
  antiSlopGate: z.boolean().default(true),
  secretGuardGate: z.boolean().default(true),
  crossProviderCritic: z.boolean().default(false),
  /**
   * Guardrails against runaway factories (S16): how many generations of agent-created tickets
   * may follow a human ticket, and how many runs auto-dispatch may start per project per 24 h
   * (0 = unlimited).
   */
  maxTicketDepth: z.number().int().min(1).max(10).default(3),
  maxAutoRunsPerProjectPerDay: z.number().int().min(0).max(1000).default(40),
  /** Tickets of one project that may run at the same time. */
  maxParallelTicketsPerProject: z.number().int().min(1).max(4).default(2),
  /** A merge conflict made only of additive hunks (both sides only added lines) is resolved by union. */
  autoResolveAdditiveConflicts: z.boolean().default(true),
  /** A ready ticket whose claimed files overlap a busy ticket's waits until that ticket is merged. */
  serializeOverlappingTickets: z.boolean().default(true),
  /** Archive quota for run build outputs, per project, in GB. */
  buildOutputsQuotaGb: z.number().min(0.5).max(1000).default(5),
  /** A Claude factory run moves its ticket on only after the agent called `ticket_complete`. */
  requireCompletionSignal: z.boolean().default(true),
  /**
   * Who Emberline's commits (merges, snapshots, adopt) and the agents' own commits in a run are
   * made as; a project may override it under Project settings → Repository.
   */
  commitIdentity: CommitIdentity.default({ ...DEFAULT_COMMIT_IDENTITY }),
  mcpServers: z.array(McpServerEntry).default(DEFAULT_MCP_SERVERS),
  skillPlugins: z.array(SkillPluginEntry).default(DEFAULT_SKILL_PLUGINS),
  anthropicKeyConfigured: z.boolean().default(false),
  openaiKeyConfigured: z.boolean().default(false),
  geminiKeyConfigured: z.boolean().default(false),
  /** Keys saved in Settings (not from the environment): only these make an API-key route usable. */
  anthropicKeyStored: z.boolean().default(false),
  openaiKeyStored: z.boolean().default(false),
  geminiKeyStored: z.boolean().default(false),
  providerAuth: ProviderAuthStatusMap.optional(),
});
export type FactorySettings = z.infer<typeof FactorySettings>;

export const ProviderLoginBody = z.object({
  provider: AgentId,
});
export type ProviderLoginBody = z.input<typeof ProviderLoginBody>;

export const ProviderLoginResponse = z.object({
  provider: AgentId,
  terminal: TerminalInfo,
  command: z.string(),
  instructions: z.string(),
});
export type ProviderLoginResponse = z.infer<typeof ProviderLoginResponse>;

export const UpdateFactorySettingsBody = z
  .object({
    theme: ThemeMode,
    language: Language,
    defaultAgent: AgentId,
    enabledProviders: z.array(AgentId).min(1),
    antigravityTermsAcknowledged: z.boolean(),
    introSeen: z.boolean(),
    personaRoutes: PersonaRouteMap,
    quotaPolicy: QuotaPolicyPatch,
    autoPickupReady: z.boolean(),
    autoPickupBacklog: z.boolean(),
    mergeWhenChecksPass: z.boolean(),
    selfHealingBuildGate: z.boolean(),
    holdUncheckedWork: z.boolean(),
    antiSlopGate: z.boolean(),
    secretGuardGate: z.boolean(),
    crossProviderCritic: z.boolean(),
    maxTicketDepth: z.number().int().min(1).max(10),
    maxAutoRunsPerProjectPerDay: z.number().int().min(0).max(1000),
    maxParallelTicketsPerProject: z.number().int().min(1).max(4),
    autoResolveAdditiveConflicts: z.boolean(),
    serializeOverlappingTickets: z.boolean(),
    buildOutputsQuotaGb: z.number().min(0.5).max(1000),
    requireCompletionSignal: z.boolean(),
    commitIdentity: CommitIdentity,
    mcpServers: z.array(McpServerEntry),
    skillPlugins: z.array(SkillPluginEntry),
    anthropicApiKey: z.string().trim().max(500).nullable(),
    openaiApiKey: z.string().trim().max(500).nullable(),
    geminiApiKey: z.string().trim().max(500).nullable(),
  })
  .partial();
export type UpdateFactorySettingsBody = z.input<typeof UpdateFactorySettingsBody>;

export const WorkspaceFileEntry = z.object({
  path: z.string(),
  name: z.string(),
  kind: z.enum(['file', 'directory']),
  sizeBytes: z.number().int().nonnegative(),
  mtime: z.string(),
});
export type WorkspaceFileEntry = z.infer<typeof WorkspaceFileEntry>;

export const WorkspaceFileListResponse = z.object({
  targetId: z.string(),
  workspacePath: z.string(),
  entries: z.array(WorkspaceFileEntry),
  /** Stands for the whole list; sent back as `have`. */
  version: z.string().optional(),
});
export type WorkspaceFileListResponse = z.infer<typeof WorkspaceFileListResponse>;
/** The list, unless it is still the one the reader has (`have`). */
export type WorkspaceFileListUpdate = WorkspaceFileListResponse | { unchanged: true };

/** At least this much is needed to look for a text inside the files. */
export const FILE_TEXT_SEARCH_MIN = 2;
export const FILE_TEXT_SEARCH_MAX = 200;
/** A line that holds the text, the first place in it. */
export interface WorkspaceTextHit {
  path: string;
  /** From 1, as the editor counts. */
  line: number;
  column: number;
  /** The line, or the part of a long one around the text. */
  text: string;
  /** Where in `text` it is. */
  at: number;
  length: number;
}
export interface WorkspaceTextSearchResponse {
  hits: WorkspaceTextHit[];
  /** Not all there is: too many were found, or looking took too long. */
  more: boolean;
}

export const WorkspaceFileContentResponse = z.object({
  targetId: z.string(),
  path: z.string(),
  content: z.string(),
  binary: z.boolean(),
  sizeBytes: z.number().int().nonnegative(),
  /** Stands for what the file holds; a save sends it back. Missing for a file that is not shown as text. */
  version: z.string().optional(),
});
export type WorkspaceFileContentResponse = z.infer<typeof WorkspaceFileContentResponse>;

export const WriteWorkspaceFileBody = z.object({
  targetId: z.string().default('main'),
  path: z.string().trim().min(1).max(1024),
  content: z.string().max(2_000_000),
  /** What the text was made from: the save is refused when the file holds something else by now. */
  version: z.string().max(128).optional(),
});
export type WriteWorkspaceFileBody = z.input<typeof WriteWorkspaceFileBody>;

const WorkspacePath = z.string().min(1).max(1024);
/** As many entries as the explorer lists at most. */
const WorkspacePaths = z.array(WorkspacePath).min(1).max(2500);

/** Why a save of a file was refused: something else is in it than the person saw, or it is gone. */
export const FILE_CHANGED_CODES = { changed: 'file_changed', gone: 'file_gone' } as const;

/** What the explorer does with files and folders, besides writing a file's content. */
export const WorkspaceFileOperation = z.discriminatedUnion('action', [
  z.object({ action: z.literal('create'), kind: z.enum(['file', 'directory']), path: WorkspacePath }),
  z.object({ action: z.literal('rename'), path: WorkspacePath, name: z.string().min(1).max(255) }),
  z.object({
    action: z.enum(['copy', 'move']),
    paths: WorkspacePaths,
    /** The folder they go to, made when it is missing; empty for the top of the project, null for each one's own. */
    to: z.string().max(1024).nullable(),
    /** For names that are taken there. `ask` changes nothing and answers with them. */
    onConflict: z.enum(['ask', 'replace', 'keep_both', 'skip']).default('ask'),
  }),
  z.object({ action: z.literal('delete'), paths: WorkspacePaths }),
]);
export type WorkspaceFileOperation = z.input<typeof WorkspaceFileOperation>;

export const WorkspaceFileOperationBody = z.object({
  targetId: z.string().default('main'),
  operation: WorkspaceFileOperation,
});
export type WorkspaceFileOperationBody = z.input<typeof WorkspaceFileOperationBody>;

export const UndoWorkspaceFileOperationBody = z.object({
  targetId: z.string().default('main'),
  undoId: z.string().min(1).max(100),
});
export type UndoWorkspaceFileOperationBody = z.input<typeof UndoWorkspaceFileOperationBody>;

export const WorkspaceFileOperationResponse = z.object({
  targetId: z.string(),
  /** In the order they happened. Without `from` the path is new; without `to` it is gone. */
  changes: z.array(z.object({ from: z.string().nullable(), to: z.string().nullable() })),
  /** Paths that are taken: nothing was changed, and the request needs another `onConflict`. */
  conflicts: z.array(z.string()),
  /** Paths an undo had to leave as they are. */
  left: z.array(z.string()),
  /** Takes the change back, for a day or until core restarts. */
  undoId: z.string().nullable(),
});
export type WorkspaceFileOperationResponse = z.infer<typeof WorkspaceFileOperationResponse>;

export const UploadWorkspaceFileItem = z.object({
  path: z.string().trim().min(1).max(1024),
  dataBase64: z.string().min(0),
});
export type UploadWorkspaceFileItem = z.infer<typeof UploadWorkspaceFileItem>;

export const UploadWorkspaceFilesBody = z.object({
  targetId: z.string().default('main'),
  files: z.array(UploadWorkspaceFileItem).min(1).max(50),
  /** For names that are taken. `ask` uploads nothing and answers with them. */
  onConflict: z.enum(['ask', 'replace', 'keep_both']).default('ask'),
});
export type UploadWorkspaceFilesBody = z.input<typeof UploadWorkspaceFilesBody>;

export const UploadWorkspaceFilesResponse = z.object({
  targetId: z.string(),
  uploadedPaths: z.array(z.string()),
  /** The names that are taken: nothing was uploaded. */
  conflicts: z.array(z.string()),
});
export type UploadWorkspaceFilesResponse = z.infer<typeof UploadWorkspaceFilesResponse>;

export const BrowserTabInfo = z.object({
  id: z.string(),
  title: z.string(),
  url: z.string(),
  active: z.boolean(),
});
export type BrowserTabInfo = z.infer<typeof BrowserTabInfo>;

export const BrowserConsoleEntry = z.object({
  level: z.enum(['log', 'info', 'warn', 'error']),
  text: z.string(),
  timestamp: z.string(),
});
export type BrowserConsoleEntry = z.infer<typeof BrowserConsoleEntry>;

export const BrowserAgentAction = z.object({
  id: z.number(),
  runId: z.string(),
  runTitle: z.string().nullable(),
  persona: AgentPersona,
  toolName: z.string(),
  summary: z.string(),
  timestamp: z.string(),
});
export type BrowserAgentAction = z.infer<typeof BrowserAgentAction>;

/** The browser daemon's answer when another project's Auto-Interact keeps this one from starting or stopping it. */
export const PLAYTEST_HELD_MESSAGE = 'Auto-Interact is running for another project.';

/** A size of the live browser's page. */
export const BrowserDevice = z.enum(['desktop', 'tablet', 'mobile']);
export type BrowserDevice = z.infer<typeof BrowserDevice>;

/** How a playtest ended. It looks for errors only: whether the app does what it should is the QA check's. */
export const PlaytestResult = z.object({
  end: z.enum(['finished', 'stopped', 'tab_closed']),
  /** The controls it used; 0: it tried nothing. */
  used: z.number().int(),
  errorCount: z.number().int(),
  /** The first different ones. */
  errors: z.array(z.string()),
  endedAt: z.string(),
});
export type PlaytestResult = z.infer<typeof PlaytestResult>;

export const BrowserViewportSnapshot = z.object({
  available: z.boolean(),
  source: z.enum(['cdp_live', 'x11', 'headless_browser', 'none']),
  targetUrl: z.string().nullable(),
  pageTitle: z.string().nullable().optional(),
  activeTabId: z.string().nullable().optional(),
  tabs: z.array(BrowserTabInfo).optional(),
  consoleLogs: z.array(BrowserConsoleEntry).optional(),
  agentActions: z.array(BrowserAgentAction).optional(),
  agentActive: z.boolean().optional(),
  playtestActive: z.boolean().optional(),
  /** The project's last one, until the next starts. Absent from a daemon older than this field. */
  playtestResult: PlaytestResult.nullable().optional(),
  /** Auto-Interact runs for another project; this one cannot start it now. */
  playtestElsewhere: z.boolean().optional(),
  /** This start or stop was refused: another project's Auto-Interact runs ({@link PLAYTEST_HELD_MESSAGE}). */
  playtestHeldByOther: z.boolean().optional(),
  /**
   * Why a Start Auto-Interact did not start: the view shows an agent's own browser (`agent_browser`),
   * or no tab of the project was shown: core opened one (`no_tab`) or found the project's tab again
   * (`tab_not_shown`, set by core). Absent from a daemon older than this field.
   */
  playtestNotStarted: z.enum(['agent_browser', 'no_tab', 'tab_not_shown']).optional(),
  /**
   * The view shows an agent's browser tab (its own Playwright Chromium or the tab it drives), not the
   * project's tab.
   */
  following: z.boolean().optional(),
  /** The shown page is surely that of the run asked for (`?run=`); absent when it can't be told apart. */
  ofRun: z.boolean().optional(),
  /**
   * The project's agent is using a browser, but the view stays on the project's tab because the
   * person chose it; the `follow_agent` action shows the agent's tab again.
   */
  canFollow: z.boolean().optional(),
  /**
   * Where the shown page was last clicked or typed into by an agent or the playtest: x and y are
   * fractions of the viewport. Absent from a daemon older than this field.
   */
  pointer: z
    .object({
      kind: z.enum(['click', 'type']),
      label: z.string(),
      x: z.number(),
      y: z.number(),
      at: z.string(),
    })
    .nullable()
    .optional(),
  /**
   * The answer to `inspect`: the element at that place, null when there is none. Absent from a daemon
   * older than this action.
   */
  picked: BrowserPickedElement.nullable().optional(),
  /** The size the shown page was given; absent when it is the usual one. */
  device: BrowserDevice.optional().catch(undefined),
  imageDataUrl: z.string().nullable(),
  /** Names the picture. Asked with `?have=`, the same one is not sent again: see `pictureSame`. */
  pictureId: z.string().optional(),
  /** The picture is still the one named by `have`, so `imageDataUrl` is left out. */
  pictureSame: z.boolean().optional(),
  capturedAt: z.string(),
  message: z.string().nullable(),
});
export type BrowserViewportSnapshot = z.infer<typeof BrowserViewportSnapshot>;

/** One key, by its DOM name (`Delete`, `ArrowUp`) or its character, with the modifiers held down for it. */
export const BrowserKeyPress = z.object({
  key: z.string().min(1).max(20),
  ctrl: z.boolean().optional(),
  alt: z.boolean().optional(),
  shift: z.boolean().optional(),
});
export type BrowserKeyPress = z.infer<typeof BrowserKeyPress>;

export const BrowserActionBody = z.object({
  action: z.enum([
    'navigate',
    'reload',
    'back',
    'forward',
    'click',
    'type',
    'key',
    'select_tab',
    'new_tab',
    'close_tab',
    'start_playtest',
    'stop_playtest',
    'follow_agent',
    // Turns the wheel by dx and dy at x and y.
    'scroll',
    // Describes the element at x and y without clicking it.
    'inspect',
    // Gives the project's own page the size of `device`.
    'resize',
  ]),
  device: BrowserDevice.optional(),
  url: z.string().optional(),
  tabId: z.string().optional(),
  /** The place of a click, a scroll or an inspected element, in pixels of the screenshot. */
  x: z.number().optional(),
  y: z.number().optional(),
  /** How far to scroll, in pixels of the screenshot. */
  dx: z.number().optional(),
  dy: z.number().optional(),
  /** With `inspect`: this many larger elements around the one at that place. */
  up: z.number().int().min(0).max(BROWSER_PICK_UP_MAX).optional(),
  button: z.enum(['left', 'right']).optional(),
  text: z.string().optional(),
  submit: z.boolean().optional(),
  key: z.string().optional(),
  /** Several key presses in order, in place of `key`. */
  keys: z.array(BrowserKeyPress).max(50).optional(),
  targetId: z.string().optional(),
});
export type BrowserActionBody = z.input<typeof BrowserActionBody>;

export const ProjectUsageDay = z.object({
  /** Local date (core's time zone), YYYY-MM-DD. */
  date: z.string(),
  runs: z.number().int(),
  inputTokens: z.number().int(),
  outputTokens: z.number().int(),
  cachedTokens: z.number().int(),
  toolCalls: z.number().int(),
  durationSec: z.number().int(),
  /** Runs whose token counts are estimated because no transcript usage was available. */
  estimatedRuns: z.number().int(),
});
export type ProjectUsageDay = z.infer<typeof ProjectUsageDay>;

export const ProjectUsageResponse = z.object({
  projectId: z.string(),
  days: z.array(ProjectUsageDay),
  /** Runs created in the last 24 h, against `maxAutoRunsPerProjectPerDay`. */
  runsLast24h: z.number().int(),
  maxAutoRunsPerProjectPerDay: z.number().int(),
  maxTicketDepth: z.number().int(),
  /** Auto-dispatch is paused for this project because the daily run budget is used up. */
  budgetExhausted: z.boolean(),
});
export type ProjectUsageResponse = z.infer<typeof ProjectUsageResponse>;
