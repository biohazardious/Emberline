/** API contracts: Dynamic AI CLI Toolchain Manager (/opt/ai-tools persistent volume). */
import { z } from 'zod';
import { TerminalInfo } from './terminals.js';
import { AgentId } from './runs.js';

export const CliInstallMethod = z.enum(['npm', 'script', 'pipx']);
export type CliInstallMethod = z.infer<typeof CliInstallMethod>;

export const CliToolStatus = z.object({
  provider: AgentId,
  label: z.string(),
  binaryName: z.string(),
  installed: z.boolean(),
  version: z.string().nullable(),
  binaryPath: z.string().nullable(),
  installMethod: CliInstallMethod,
  installCommand: z.string(),
  updateCommand: z.string(),
  uninstallCommand: z.string(),
  installing: z.boolean(),
  lastAction: z.enum(['install', 'update', 'uninstall']).nullable().default(null),
  lastUpdatedAt: z.string().nullable().default(null),
  lastError: z.string().nullable().default(null),
});
export type CliToolStatus = z.infer<typeof CliToolStatus>;

/** Large SDKs for non-web projects, installed by `emberline-sdk` into the runner-tools volume. */
export const SdkId = z.enum(['java', 'dotnet', 'platformio', 'android', 'flutter', 'esp-qemu']);
export type SdkId = z.infer<typeof SdkId>;

/** Another major version of .NET beside `dotnet`, such as `dotnet-11`. */
export const dotnetBesideMajor = (id: string): number | null => {
  const major = /^dotnet-([1-9]\d?)$/.exec(id)?.[1];
  return major === undefined ? null : Number(major);
};

/** Variables that would change every program in the runner, not only what uses the SDK. */
const RESERVED_VARIABLES = [
  'PATH|HOME|USER|LOGNAME|SHELL|LANG|TERM|TZ|TMPDIR|ENV|IFS|PWD|EDITOR|PAGER|CI|PORT|CLASSPATH',
  '(HTTP|HTTPS|ALL|NO)_PROXY|(JAVA|ANDROID)_HOME|ANDROID_SDK_ROOT|JAVA_TOOL_OPTIONS|(JDK)?_JAVA_OPTIONS|PROMPT_COMMAND|TESTCONTAINERS_.*|(MAVEN|GRADLE)_OPTS',
  // What a native module of any project is compiled with.
  'CC|CXX|CPP|LD|AR|AS|RANLIB|STRIP|(C|CXX|CPP|LD)FLAGS|RUSTFLAGS|RUSTC(_.*)?|RUBY(OPT|LIB)|(PYTHON|PERL5).*',
  '(LD|LC|DYLD|BASH|GIT|SSH|SSL|NODE|NPM|PNPM|PIP|PIPX|CURL|XDG|CMAKE|CARGO|DOTNET|DOCKER|PLAYWRIGHT)_.*',
  '(EMBERLINE|ANTHROPIC|CLAUDE|OPENAI|CODEX|GEMINI|GOOGLE|ANTIGRAVITY|COPILOT|GITHUB|GH|OPENCODE|AIDER|AWS)_.*',
];
const RESERVED_VARIABLE = new RegExp(`^(${RESERVED_VARIABLES.join('|')})$`, 'i');

/** What stands for the folder an SDK was unpacked to in the value of its variables. */
export const SDK_FOLDER = '{folder}';

export const SdkVariable = z.object({
  name: z
    .string()
    .trim()
    .max(100)
    .regex(/^[A-Za-z_][A-Za-z0-9_]*$/, 'Write the variable as NAME=value.')
    .refine((name) => !RESERVED_VARIABLE.test(name), 'An SDK cannot set this variable.'),
  value: z
    .string()
    .trim()
    .max(500)
    .regex(/^[^\p{Cc}]*$/u, 'Write the variable as NAME=value.'),
});
export type SdkVariable = z.infer<typeof SdkVariable>;

function isPlainHttpsAddress(text: string): boolean {
  if (!URL.canParse(text)) return false;
  const url = new URL(text);
  return url.protocol === 'https:' && !url.username && !url.password;
}

/** An SDK Emberline does not know: an archive a person (or an agent, for a person to approve) names. */
export const CustomSdkInput = z.object({
  name: z
    .string()
    .trim()
    .regex(/^[A-Za-z0-9][A-Za-z0-9 ._+-]{0,39}$/, 'Write a name of up to 40 letters, digits and spaces.'),
  url: z
    .string()
    .trim()
    .max(2000)
    .regex(/^[^\s\p{Cc}]*$/u, 'Write the address of the archive, beginning with https://.')
    .refine(isPlainHttpsAddress, 'Write the address of the archive, beginning with https://.'),
  sha256: z
    .string()
    .trim()
    .toLowerCase()
    .regex(/^[0-9a-f]{64}$/, 'A SHA-256 checksum has 64 characters, 0 to 9 and a to f.'),
  /** The folder in the archive that holds the programs; `.` for the archive's top folder. */
  programs: z
    .string()
    .trim()
    .max(200)
    .transform((folder) => folder.replace(/^(\.\/)+(?=.)|\/+$/g, '') || '.')
    .refine(
      (folder) => /^[A-Za-z0-9 ._+/-]+$/.test(folder) && !/^[/-]|(^|\/)\.\.(\/|$)/.test(folder),
      'Write the program folder as it is in the archive, such as bin.',
    ),
  variables: z.array(SdkVariable).max(20).default([]),
});
export type CustomSdkInput = z.input<typeof CustomSdkInput>;
export type CustomSdk = z.output<typeof CustomSdkInput>;

/** What an SDK a person added is called in ids and folders; empty when the name has nothing for one. */
export const customSdkId = (name: string): string =>
  name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');

export const SdkStatus = z.object({
  /** One of {@link SdkId}, a .NET beside it ({@link dotnetBesideMajor}), or `custom-` and the {@link customSdkId} of one a person added. */
  id: z.string(),
  label: z.string(),
  description: z.string(),
  /** Rough download and disk footprint, for the UI. */
  sizeHint: z.string(),
  installed: z.boolean(),
  /** Version recorded by the last successful install, or null. */
  version: z.string().nullable(),
  /** What an install or update would bring when that is newer than what is there; null when unknown. */
  latest: z.string().nullable().default(null),
  /** True while an install, update or uninstall session for it is still running in the runner. */
  installing: z.boolean(),
  /** The runner terminal of the last action, if it still exists. */
  terminalId: z.string().nullable().default(null),
  /** Set for an SDK a person added. */
  custom: CustomSdkInput.nullable().default(null),
});
export type SdkStatus = z.infer<typeof SdkStatus>;

/** Which .NET a project's agents, checks and app use; a version in its global.json comes first. */
export const ProjectDotnetResponse = z.object({
  /** The major version a person chose; null: the one its project files need, else the first installed. */
  major: z.number().int().nullable(),
  installed: z.array(z.object({ major: z.number().int(), version: z.string() })),
});
export type ProjectDotnetResponse = z.infer<typeof ProjectDotnetResponse>;

export const UpdateProjectDotnetBody = z.object({ major: z.number().int().min(1).max(99).nullable() });
export type UpdateProjectDotnetBody = z.infer<typeof UpdateProjectDotnetBody>;

export const ToolchainStatusResponse = z.object({
  toolsDir: z.string(),
  osInfo: z.string(),
  nodeVersion: z.string(),
  autoInstallEnabled: z.boolean().default(true),
  tools: z.array(CliToolStatus),
  sdks: z.array(SdkStatus).default([]),
  /** SDKs agents asked for, which nobody has added yet. */
  suggestedSdks: z.array(CustomSdkInput).default([]),
});
export type ToolchainStatusResponse = z.infer<typeof ToolchainStatusResponse>;

export const ToolchainActionBody = z.object({
  action: z.enum(['install', 'update', 'uninstall']).default('install'),
  spawnTerminal: z.boolean().default(false),
  customCommand: z.string().trim().max(1000).optional(),
});
export type ToolchainActionBody = z.input<typeof ToolchainActionBody>;

export const ToolchainActionResponse = z.object({
  tool: CliToolStatus,
  output: z.string(),
  terminal: TerminalInfo.nullable().default(null),
});
export type ToolchainActionResponse = z.infer<typeof ToolchainActionResponse>;

export const SdkActionBody = z.object({
  action: z.enum(['install', 'update', 'uninstall']).default('install'),
});
export type SdkActionBody = z.input<typeof SdkActionBody>;

/** SDK actions take minutes, so they always run in a runner terminal the UI can follow. */
export const SdkActionResponse = z.object({
  sdk: SdkStatus,
  terminal: TerminalInfo,
});
export type SdkActionResponse = z.infer<typeof SdkActionResponse>;
