import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { stripAnsi } from '@emberline/adapter-sdk';
import {
  type AgentId,
  type CliInstallMethod,
  type CliToolStatus,
  PROVIDER_REGISTRY,
  type CustomSdk,
  customSdkId,
  sdkBeside,
  type SdkActionBody,
  type SdkActionResponse,
  SdkId,
  VersionedSdk,
  type SdkStatus,
  type TerminalInfo,
  type ToolchainActionBody,
  type ToolchainActionResponse,
  type ToolchainStatusResponse,
} from '@emberline/protocol';
import { type Db, getSetting, setSetting } from '../db/index.js';
import { badRequest, conflict, HttpError, notFound } from '../errors.js';
import { KeyedMutex } from '../keyed-mutex.js';
import { getFactorySettings } from '../factory/service.js';
import { shellQuote } from '../factory/toolchains.js';
import type { PtydBridge } from '../ptyd-bridge.js';
import { installedAgyVersion } from './agy-version.js';
import {
  addCustomSdk,
  CUSTOM_SDK_PREFIX,
  customSdkInstalled,
  customSdks,
  findCustomSdk,
  forgetCustomSdk,
  suggestedSdks,
} from './custom-sdks.js';
import { besideIds, installedSdkVersion, newerSdk, sdkReleases, USUAL_MAJOR } from './sdk-releases.js';

/** How long an install Emberline starts by itself waits for the one that runs. */
const INSTALL_WAIT_MS = 30 * 60_000;

interface ToolSpec {
  provider: AgentId;
  binaryName: string;
  installMethod: CliInstallMethod;
  npmPackage?: string;
  installCommand: string;
  updateCommand: string;
  uninstallCommand: string;
}

const TOOL_SPECS: Record<AgentId, ToolSpec> = {
  claude: {
    provider: 'claude',
    binaryName: 'claude',
    installMethod: 'npm',
    npmPackage: '@anthropic-ai/claude-code',
    installCommand:
      'npm install -g --allow-scripts=@anthropic-ai/claude-code @anthropic-ai/claude-code@latest',
    updateCommand:
      'npm install -g --allow-scripts=@anthropic-ai/claude-code @anthropic-ai/claude-code@latest',
    uninstallCommand: 'npm uninstall -g @anthropic-ai/claude-code',
  },
  antigravity: {
    provider: 'antigravity',
    binaryName: 'agy',
    installMethod: 'script',
    installCommand:
      // Run only once it is here as a whole; it checks the SHA-512 of what it downloads.
      'f=$(mktemp) && curl -fsSL https://antigravity.google/cli/install.sh -o "$f" && bash "$f" --dir /opt/ai-tools/bin',
    // The installer changes nothing when agy is already there.
    updateCommand: 'agy update',
    // An update can leave the previous binary beside it, for sessions that still run it.
    uninstallCommand: 'rm -f /opt/ai-tools/bin/agy /opt/ai-tools/bin/agy.*.old',
  },
  codex: {
    provider: 'codex',
    binaryName: 'codex',
    installMethod: 'npm',
    npmPackage: '@openai/codex',
    installCommand: 'npm install -g --allow-scripts=@openai/codex @openai/codex@latest',
    updateCommand: 'npm install -g --allow-scripts=@openai/codex @openai/codex@latest',
    uninstallCommand: 'npm uninstall -g @openai/codex',
  },
  copilot: {
    provider: 'copilot',
    binaryName: 'copilot',
    installMethod: 'npm',
    npmPackage: '@github/copilot',
    installCommand: 'npm install -g --allow-scripts=@github/copilot @github/copilot@latest',
    updateCommand: 'npm install -g --allow-scripts=@github/copilot @github/copilot@latest',
    uninstallCommand: 'npm uninstall -g @github/copilot',
  },
  aider: {
    provider: 'aider',
    binaryName: 'aider',
    installMethod: 'pipx',
    // aider-chat does not support the runner's Python (3.14); pipx fetches a standalone 3.12.
    installCommand: 'pipx install --force --python 3.12 --fetch-missing-python aider-chat',
    updateCommand:
      'pipx upgrade aider-chat || pipx install --force --python 3.12 --fetch-missing-python aider-chat',
    uninstallCommand: 'pipx uninstall aider-chat',
  },
  // Its major version is the one Emberline was checked with: the CLI's configuration and its event
  // log changed between majors.
  opencode: {
    provider: 'opencode',
    binaryName: 'opencode',
    installMethod: 'npm',
    npmPackage: '@opencode/cli',
    installCommand: 'npm install -g --allow-scripts=@opencode/cli @opencode/cli@2',
    updateCommand: 'npm install -g --allow-scripts=@opencode/cli @opencode/cli@2',
    uninstallCommand: 'npm uninstall -g @opencode/cli',
  },
};

const SDK_SPECS: Record<SdkId, Pick<SdkStatus, 'label' | 'description' | 'sizeHint'>> = {
  java: {
    label: 'Java 21 + Maven',
    description: 'Java and Kotlin projects with Maven or Gradle, such as Spring Boot services (java, mvn).',
    sizeHint: '~350 MB, plus the packages of each project',
  },
  dotnet: {
    label: '.NET 10 SDK',
    description: 'C#, F# and Visual Basic: services, libraries and tests (dotnet).',
    sizeHint: '~650 MB, plus the packages of each project',
  },
  platformio: {
    label: 'PlatformIO',
    description: 'Firmware builds, uploads and serial monitor for ESP32, Arduino, STM32 and RP2040 (pio).',
    sizeHint: '~100 MB, plus each board platform on first build',
  },
  android: {
    label: 'Android SDK + JDK 21',
    description: 'APK builds for Android, Capacitor, React Native / Expo and Flutter projects (gradle, adb).',
    sizeHint: '~800 MB; Gradle adds the NDK and other platforms on demand (up to ~3 GB)',
  },
  flutter: {
    label: 'Flutter',
    description: 'Flutter and Dart for web, Linux desktop and (with the Android SDK) APK builds.',
    sizeHint: '~2.5 GB',
  },
  'esp-qemu': {
    label: 'ESP32 QEMU',
    description:
      "Espressif's QEMU: run, flash and read ESP32 / ESP32-S3 / ESP32-C3 firmware without a board.",
    sizeHint: '~150 MB',
  },
};

/** What the page says of an SDK Emberline knows, or of another version beside it. */
export function sdkSpec(id: string): (typeof SDK_SPECS)[SdkId] {
  const beside = sdkBeside(id);
  if (!beside) return SDK_SPECS[id as SdkId];
  const { sdk, major } = beside;
  return { ...SDK_SPECS[sdk], label: sdk === 'java' ? `Java ${major}` : `.NET ${major} SDK` };
}

/** Where each CLI is published, for update checks: its npm package or PyPI project. */
export const CLI_PACKAGES: Record<AgentId, { npm?: string; pypi?: string }> = Object.fromEntries(
  (Object.keys(TOOL_SPECS) as AgentId[]).map((id) => [
    id,
    TOOL_SPECS[id].npmPackage
      ? { npm: TOOL_SPECS[id].npmPackage }
      : id === 'aider'
        ? { pypi: 'aider-chat' }
        : {},
  ]),
) as Record<AgentId, { npm?: string; pypi?: string }>;

interface ToolRuntimeState {
  installing: boolean;
  lastAction: 'install' | 'update' | 'uninstall' | null;
  lastUpdatedAt: string | null;
  lastError: string | null;
  cachedVersion: string | null;
}

const GEMINI_REMOVED_KEY = 'toolchain.geminiRemoved';
const GEMINI_CLI_PACKAGE = '@google/gemini-cli';

export class ToolchainService {
  private readonly toolsDir: string;
  private readonly state = new Map<AgentId, ToolRuntimeState>();
  private readonly sdkActions = new KeyedMutex();
  /** What is being removed from the tools volume now. */
  private removing: string | null = null;
  private readonly sdkCommand = process.env.EMBERLINE_SDK_COMMAND ?? 'emberline-sdk';
  private readonly installedListeners = new Set<(provider: AgentId) => void>();

  constructor(
    private readonly db: Db,
    private readonly ptyd: PtydBridge,
    private readonly workspacesDir: string,
  ) {
    this.toolsDir = process.env.EMBERLINE_TOOLS_DIR ?? '/opt/ai-tools';
    for (const id of Object.keys(TOOL_SPECS) as AgentId[]) {
      this.state.set(id, {
        installing: false,
        lastAction: null,
        lastUpdatedAt: null,
        lastError: null,
        cachedVersion: null,
      });
    }
  }

  /**
   * Called after a CLI install or update Emberline ran succeeds (model discovery reads its models
   * again). One run in a terminal is not seen to end, so it calls nothing. Returns the unsubscribe.
   */
  onCliInstalled(listener: (provider: AgentId) => void): () => void {
    this.installedListeners.add(listener);
    return () => this.installedListeners.delete(listener);
  }

  /** Exports that point npm/pipx at the persistent runner-tools volume. */
  private toolsEnvSetup(): string {
    return [
      `mkdir -p "${this.toolsDir}/bin" "${this.toolsDir}/npm/bin" "${this.toolsDir}/npm/lib" "${this.toolsDir}/pipx"`,
      `export EMBERLINE_TOOLS_DIR="${this.toolsDir}"`,
      `export NPM_CONFIG_PREFIX="${path.join(this.toolsDir, 'npm')}"`,
      `export PIPX_HOME="${path.join(this.toolsDir, 'pipx')}"`,
      `export PIPX_BIN_DIR="${path.join(this.toolsDir, 'bin')}"`,
      `export PATH="${path.join(this.toolsDir, 'bin')}:${path.join(this.toolsDir, 'npm', 'bin')}:$PATH"`,
    ].join('; ');
  }

  /**
   * Runs a shell script in the runner (through ptyd) and waits for it to exit. Core never executes
   * anything from the runner-tools volume itself: agents can write there, and core holds the
   * database, tokens and API keys.
   */
  private async runInRunner(
    script: string,
    title: string,
    timeoutMs: number,
    /** Marks the session as one that changes the tools volume, so it is known after a restart. */
    cli?: string,
  ): Promise<{ exitCode: number | null; output: string }> {
    const client = this.ptyd.get();
    const session = await client.spawn({
      file: 'bash',
      args: ['-c', script],
      cwd: this.workspacesDir,
      cols: 200,
      meta: { kind: 'shell', title, ...(cli ? { cli } : {}) },
    });
    const deadline = Date.now() + timeoutMs;
    try {
      let exitCode: number | null = null;
      for (;;) {
        const info = (await client.list()).sessions.find((s) => s.id === session.id);
        if (!info || info.status === 'exited') {
          exitCode = info?.exitCode ?? null;
          break;
        }
        if (Date.now() > deadline) {
          await client.kill(session.id).catch(() => undefined);
          throw new Error(`timed out after ${Math.round(timeoutMs / 1000)}s`);
        }
        await new Promise((resolve) => setTimeout(resolve, 750));
      }
      const snapshot = await client.snapshot(session.id, 2_000).catch(() => null);
      return { exitCode, output: stripAnsi(snapshot?.data ?? '').trim() };
    } finally {
      await client.remove(session.id).catch(() => undefined);
    }
  }

  private readOsInfo(): string {
    try {
      if (existsSync('/etc/os-release')) {
        const raw = readFileSync('/etc/os-release', 'utf8');
        const match = raw.match(/^PRETTY_NAME="([^"]+)"/m);
        if (match?.[1]) return match[1];
      }
    } catch {
      // ignore
    }
    return `Linux (${process.arch})`;
  }

  private resolveBinaryPath(spec: ToolSpec): string | null {
    const candidates =
      spec.installMethod === 'npm'
        ? [
            path.join(this.toolsDir, 'npm', 'bin', spec.binaryName),
            path.join(this.toolsDir, 'bin', spec.binaryName),
          ]
        : [
            path.join(this.toolsDir, 'bin', spec.binaryName),
            path.join(this.toolsDir, 'npm', 'bin', spec.binaryName),
          ];
    for (const candidate of candidates) {
      if (existsSync(candidate)) return candidate;
    }
    return null;
  }

  private async detectVersion(spec: ToolSpec, binaryPath: string | null): Promise<string | null> {
    if (!binaryPath) return null;

    // Fast path for npm global packages: read package.json in /opt/ai-tools/npm/lib/node_modules/<pkg>
    if (spec.npmPackage) {
      const pkgJsonPath = path.join(
        this.toolsDir,
        'npm',
        'lib',
        'node_modules',
        spec.npmPackage,
        'package.json',
      );
      if (existsSync(pkgJsonPath)) {
        try {
          const parsed = JSON.parse(readFileSync(pkgJsonPath, 'utf8')) as { version?: string };
          if (typeof parsed.version === 'string' && parsed.version.trim()) {
            return parsed.version.trim();
          }
        } catch {
          // fallback to --version
        }
      }
    }

    if (spec.provider === 'antigravity') return (await installedAgyVersion(this.toolsDir)) ?? 'installed';

    // Never execute the binary from core (see runInRunner).
    return 'installed';
  }

  /** Whether the CLI is there, without asking it for its version. */
  presence(provider: AgentId): { installed: boolean; installing: boolean; error: string | null } {
    const rt = this.state.get(provider)!;
    return {
      installed: Boolean(this.resolveBinaryPath(TOOL_SPECS[provider])),
      installing: rt.installing,
      error: rt.lastError,
    };
  }

  async getToolStatus(provider: AgentId): Promise<CliToolStatus> {
    const spec = TOOL_SPECS[provider];
    const entry = PROVIDER_REGISTRY[provider];
    const rt = this.state.get(provider)!;
    const binaryPath = this.resolveBinaryPath(spec);
    const installed = Boolean(binaryPath);
    const version = installed ? await this.detectVersion(spec, binaryPath) : null;

    return {
      provider,
      label: entry.label,
      binaryName: spec.binaryName,
      installed,
      version,
      binaryPath,
      installMethod: spec.installMethod,
      installCommand: spec.installCommand,
      updateCommand: spec.updateCommand,
      uninstallCommand: spec.uninstallCommand,
      installing: rt.installing,
      lastAction: rt.lastAction,
      lastUpdatedAt: rt.lastUpdatedAt,
      lastError: rt.lastError,
    };
  }

  async getStatus(): Promise<ToolchainStatusResponse> {
    const providers = Object.keys(TOOL_SPECS) as AgentId[];
    const tools = await Promise.all(providers.map((p) => this.getToolStatus(p)));
    return {
      toolsDir: this.toolsDir,
      osInfo: this.readOsInfo(),
      nodeVersion: process.version,
      autoInstallEnabled: true,
      tools,
      sdks: await this.getSdkStatuses(),
      suggestedSdks: await suggestedSdks(this.db),
    };
  }

  async getSdkStatuses(): Promise<SdkStatus[]> {
    const sessions = this.ptyd.status === 'connected' ? (await this.ptyd.get().list()).sessions : [];
    const lastAction = (id: string) => {
      // The session names its SDK, so an install that runs is known after Emberline restarted.
      const session = sessions
        .filter((s) => s.meta.sdk === id)
        .sort((a, b) => a.createdAt.localeCompare(b.createdAt))
        .at(-1);
      return { installing: session?.status === 'running', terminalId: session?.id ?? null };
    };
    const releases = sdkReleases(this.db);
    const besides = besideIds(this.db, this.toolsDir);
    const ids = (Object.keys(SDK_SPECS) as SdkId[]).flatMap((id) => [
      id,
      ...besides.filter((beside) => sdkBeside(beside)?.sdk === id),
    ]);
    const line = (id: string): SdkStatus['line'] => {
      const usual = VersionedSdk.safeParse(id).data;
      const which = usual ? { sdk: usual, major: USUAL_MAJOR[usual] } : sdkBeside(id);
      return which && { ...which, ended: releases[id]?.ended ?? false };
    };
    const known = ids.map((id): SdkStatus => {
      const version = installedSdkVersion(this.toolsDir, id);
      const latest = releases[id]?.version ?? null;
      return {
        id,
        ...sdkSpec(id),
        installed: version !== null,
        version,
        latest: latest && (version === null || newerSdk(latest, version)) ? latest : null,
        line: line(id),
        ...lastAction(id),
        custom: null,
      };
    });
    const added = customSdks(this.db).map((custom): SdkStatus => {
      const id = `${CUSTOM_SDK_PREFIX}${customSdkId(custom.name)}`;
      return {
        id,
        label: custom.name,
        description: '',
        sizeHint: '',
        installed: customSdkInstalled(custom),
        version: null,
        latest: null,
        line: null,
        ...lastAction(id),
        custom,
      };
    });
    return [...known, ...added];
  }

  /** What `emberline-sdk` is called with for this SDK; what a person approved goes along as arguments. */
  private sdkCall(id: string, action: 'install' | 'update' | 'uninstall'): { label: string; args: string[] } {
    if (!id.startsWith(CUSTOM_SDK_PREFIX)) {
      const beside = sdkBeside(id) !== null;
      const known = beside ? id : SdkId.parse(id);
      const { label } = sdkSpec(known);
      if (action === 'uninstall') return { label, args: [action, known] };
      const release = sdkReleases(this.db)[known];
      if (release) return { label, args: ['install-release', known, ...release.parts] };
      if (beside) throw badRequest('Emberline knows no release of this SDK. Check for updates first.');
      return { label, args: [action, known] };
    }
    const customId = id.slice(CUSTOM_SDK_PREFIX.length);
    const { name, url, sha256, programs } = findCustomSdk(this.db, customId);
    return {
      label: name,
      args:
        action === 'uninstall'
          ? ['uninstall-custom', customId]
          : ['install-custom', customId, name, url, sha256, programs],
    };
  }

  /** Every CLI and SDK goes to the same volume: two installs at once could leave it half written. */
  private async assertNothingInstalls(): Promise<void> {
    if (this.removing) throw conflict(`"${this.removing}" is still running; wait for it to finish`);
    const busyCli = [...this.state.entries()].find(([, state]) => state.installing);
    if (busyCli)
      throw conflict(
        `${PROVIDER_REGISTRY[busyCli[0]].label.replace(/ CLI$/, '')} CLI ${busyCli[1].lastAction ?? 'install'} is still running; wait for it to finish`,
      );
    // One in a terminal, which goes on when Emberline restarts.
    const sessions = this.ptyd.status === 'connected' ? (await this.ptyd.get().list()).sessions : [];
    const inTerminal = sessions.find((s) => s.meta.cli && s.status === 'running');
    if (inTerminal)
      throw conflict(`"${inTerminal.meta.title ?? 'CLI install'}" is still running; wait for it to finish`);
    const busySdk = (await this.getSdkStatuses()).find((sdk) => sdk.installing);
    if (busySdk) throw conflict(`${busySdk.label} install is still running; wait for it to finish`);
  }

  /** Removes something from the volume while nothing else changes it. */
  private async removeAlone<T>(title: string, work: () => Promise<T>): Promise<T> {
    await this.sdkActions.run('sdk', async () => {
      await this.assertNothingInstalls();
      this.removing = title;
    });
    try {
      return await work();
    } finally {
      this.removing = null;
    }
  }

  /** Keeps an SDK Emberline does not know, as a person approved it. It is installed like any other. */
  addCustomSdk(sdk: CustomSdk): void {
    addCustomSdk(this.db, sdk);
  }

  /** Deletes the files of an SDK a person added, then forgets it. */
  async removeCustomSdk(customId: string): Promise<void> {
    const { name } = findCustomSdk(this.db, customId);
    await this.removeAlone(`SDK uninstall · ${name}`, () =>
      this.runSdkCommand(['uninstall-custom', customId], 'uninstall'),
    );
    forgetCustomSdk(this.db, customId);
  }

  /** Deletes what an agent asked for. */
  async dismissSuggestedSdk(customId: string): Promise<void> {
    if (!/^[a-z0-9-]+$/.test(customId)) throw notFound('no such SDK');
    await this.runSdkCommand(['dismiss', customId]);
  }

  private async runSdkCommand(args: string[], cli?: string): Promise<void> {
    const command = [this.sdkCommand, ...args].map(shellQuote).join(' ');
    const { exitCode, output } = await this.runInRunner(command, 'SDKs', 5 * 60_000, cli);
    if (exitCode !== 0) throw badRequest(output.split('\n').at(-1) || 'The runner could not do this.');
  }

  /**
   * Runs `emberline-sdk` for one SDK in a runner terminal and returns right away: downloads take
   * minutes, and the UI follows the terminal. Only one SDK or CLI action runs at a time.
   */
  executeSdkAction(id: string, body: SdkActionBody): Promise<SdkActionResponse> {
    // One after the other: a second press at the same moment sees that the first one runs.
    return this.sdkActions.run('sdk', () => this.startSdkAction(id, body));
  }

  private async startSdkAction(id: string, body: SdkActionBody): Promise<SdkActionResponse> {
    const action = body.action ?? 'install';
    const { label, args } = this.sdkCall(id, action);
    await this.assertNothingInstalls();
    const script = [
      [this.sdkCommand, ...args].map(shellQuote).join(' '),
      'STATUS=$?',
      `if [ $STATUS -eq 0 ]; then printf "\\n\\033[1;32m✓ ${label} ${action} finished.\\033[0m\\n"; else printf "\\n\\033[1;31m✗ ${label} ${action} failed (exit $STATUS).\\033[0m\\n"; fi`,
      'exit $STATUS',
    ].join('\n');
    const session = await this.ptyd.get().spawn({
      file: 'bash',
      args: ['-c', script],
      cwd: this.workspacesDir,
      cols: 160,
      meta: { kind: 'shell', title: `SDK ${action} · ${label}`, sdk: id },
    });
    const sdk = (await this.getSdkStatuses()).find((s) => s.id === id)!;
    return {
      sdk,
      terminal: {
        id: session.id,
        title: session.meta.title ?? `SDK ${action} · ${label}`,
        kind: 'shell',
        projectId: null,
        runId: null,
        status: session.status,
        exitCode: session.exitCode,
        createdAt: session.createdAt,
      },
    };
  }

  async executeAction(provider: AgentId, rawBody: ToolchainActionBody): Promise<ToolchainActionResponse> {
    const spec = TOOL_SPECS[provider];
    const entry = PROVIDER_REGISTRY[provider];
    const rt = this.state.get(provider)!;
    const action = rawBody.action ?? 'install';
    const defaultCmd =
      action === 'uninstall'
        ? spec.uninstallCommand
        : action === 'update'
          ? spec.updateCommand
          : spec.installCommand;
    const commandToRun = rawBody.customCommand?.trim() || defaultCmd;

    if (rawBody.spawnTerminal) {
      const envSetup = this.toolsEnvSetup();

      const shellScript = [
        envSetup,
        `printf "\\033[1;36m=== ${entry.label} — CLI ${action.toUpperCase()} ===\\033[0m\\n"`,
        `printf "\\033[0;90mTarget volume: ${this.toolsDir}\\nCommand: ${commandToRun.replace(/["$`\\]/g, '\\$&')}\\033[0m\\n\\n"`,
        commandToRun,
        `STATUS=$?`,
        `if [ $STATUS -eq 0 ]; then printf "\\n\\033[1;32m✓ ${entry.shortLabel} CLI ${action} completed successfully.\\033[0m\\n"; else printf "\\n\\033[1;31m✗ ${entry.shortLabel} CLI ${action} exited with code $STATUS.\\033[0m\\n"; fi`,
        // It ends with the install, which is how the next one knows that it may start.
        'exit $STATUS',
      ].join('; ');

      const session = await this.sdkActions.run('sdk', async () => {
        await this.assertNothingInstalls();
        return this.ptyd.get().spawn({
          file: 'bash',
          args: ['-c', shellScript],
          cwd: this.workspacesDir,
          meta: {
            kind: 'shell',
            title: `${action === 'update' ? 'Update' : 'Install'} ${entry.shortLabel}`,
            cli: provider,
          },
        });
      });

      rt.cachedVersion = null;
      rt.lastAction = action;
      rt.lastUpdatedAt = new Date().toISOString();

      const terminalInfo: TerminalInfo = {
        id: session.id,
        title: session.meta.title ?? entry.shortLabel,
        kind: 'shell',
        projectId: null,
        runId: null,
        status: session.status,
        exitCode: session.exitCode,
        createdAt: session.createdAt,
      };

      return {
        tool: await this.getToolStatus(provider),
        output: `Spawned interactive terminal for: ${commandToRun}`,
        terminal: terminalInfo,
      };
    }

    await this.sdkActions.run('sdk', async () => {
      await this.assertNothingInstalls();
      rt.installing = true;
      rt.lastAction = action;
    });
    rt.lastError = null;
    rt.cachedVersion = null;

    try {
      const { exitCode, output } = await this.runInRunner(
        `${this.toolsEnvSetup()}; ${commandToRun}`,
        `${action === 'update' ? 'Update' : 'Install'} ${entry.shortLabel}`,
        180_000,
        provider,
      );
      if (exitCode !== 0) {
        throw Object.assign(new Error(`exited with code ${exitCode ?? 'unknown'}`), {
          stdout: output.slice(-2000),
        });
      }
      rt.installing = false;
      rt.lastUpdatedAt = new Date().toISOString();
      if (action !== 'uninstall') for (const listener of this.installedListeners) listener(provider);
      return {
        tool: await this.getToolStatus(provider),
        output: output.slice(-4000) || `${entry.shortLabel} CLI ${action} completed.`,
        terminal: null,
      };
    } catch (err) {
      rt.installing = false;
      const execErr = err as Error & { stdout?: string; stderr?: string };
      const details = [execErr.stderr?.trim(), execErr.stdout?.trim(), execErr.message]
        .filter(Boolean)
        .join('\n')
        .slice(0, 2000);
      rt.lastError = details;
      throw new Error(`CLI ${action} failed for ${entry.label}: ${details}`);
    }
  }

  async updateAllInstalled(): Promise<{ updated: AgentId[]; errors: Record<string, string> }> {
    const status = await this.getStatus();
    const settings = getFactorySettings(this.db);
    const targets = status.tools.filter((t) => t.installed || settings.enabledProviders.includes(t.provider));
    const updated: AgentId[] = [];
    const errors: Record<string, string> = {};

    for (const t of targets) {
      try {
        await this.executeAction(t.provider, {
          action: t.installed ? 'update' : 'install',
          spawnTerminal: false,
        });
        updated.push(t.provider);
      } catch (err) {
        errors[t.provider] = (err as Error).message;
      }
    }
    return { updated, errors };
  }

  /** Does `work`, and again after a while as long as another install or removal runs. */
  private async afterOthers<T>(work: () => Promise<T>): Promise<T> {
    const until = Date.now() + INSTALL_WAIT_MS;
    for (;;) {
      try {
        return await work();
      } catch (error) {
        if (!(error instanceof HttpError && error.statusCode === 409 && Date.now() < until)) throw error;
        await new Promise((resolve) => setTimeout(resolve, 2_000).unref());
      }
    }
  }

  /**
   * Ensures all enabled providers from FactorySettings have their CLI installed in `/opt/ai-tools`.
   * Runs non-blockingly in the background on production startup and when providers are enabled.
   */
  ensureEnabledProvidersInstalled(providers?: AgentId[]): void {
    const enabled = providers ?? getFactorySettings(this.db).enabledProviders;
    void (async () => {
      for (const provider of enabled) {
        const spec = TOOL_SPECS[provider];
        if (!spec) continue;
        // Asked again after each wait: what ran meanwhile may have been this very install.
        await this.afterOthers(async () => {
          if (!this.resolveBinaryPath(spec))
            await this.executeAction(provider, { action: 'install', spawnTerminal: false });
        }).catch(() => undefined); // Recorded in rt.lastError for UI display
      }
    })();
  }

  /**
   * A production start's tool work: the retired tools go first, then missing CLIs are installed.
   * npm does not lock a global prefix, so an uninstall and an install on it at once could fail or
   * leave it half written. Never throws (both only log).
   */
  async startupTools(): Promise<void> {
    await this.removeRetiredTools();
    // Core is often up before its runner answers, and an install then would fail and not be tried again.
    await this.ptyd.waitUntilConnected(60_000).catch(() => undefined);
    this.ensureEnabledProvidersInstalled();
  }

  /**
   * Tools Emberline no longer offers are taken off the tools volume, once. Today that is the Gemini
   * CLI; the flag is set after the check whether or not anything was there, so a later manual
   * install is never undone. Waits for the runner; if it never connects the flag stays unset and
   * the next start tries again. Never throws: a failed uninstall only logs.
   */
  async removeRetiredTools(): Promise<void> {
    try {
      if (getSetting<boolean>(this.db, GEMINI_REMOVED_KEY) === true) return;
      const installed =
        existsSync(path.join(this.toolsDir, 'npm', 'lib', 'node_modules', GEMINI_CLI_PACKAGE)) ||
        existsSync(path.join(this.toolsDir, 'npm', 'bin', 'gemini'));
      if (installed) {
        await this.ptyd.waitUntilConnected(60_000);
        try {
          const { exitCode, output } = await this.afterOthers(() =>
            this.removeAlone('Uninstall Gemini CLI', () =>
              this.runInRunner(
                `${this.toolsEnvSetup()}; npm uninstall -g ${GEMINI_CLI_PACKAGE}`,
                'Uninstall Gemini CLI',
                180_000,
                'gemini',
              ),
            ),
          );
          if (exitCode === 0) console.info('Removed the retired Gemini CLI from the tools volume.');
          else
            console.warn(
              `Removing the retired Gemini CLI exited with code ${exitCode ?? 'unknown'}: ${output.slice(-500)}`,
            );
        } catch (err) {
          console.warn('Removing the retired Gemini CLI failed.', err);
        }
      }
      setSetting(this.db, GEMINI_REMOVED_KEY, true);
    } catch (err) {
      console.warn('Checking for retired tools failed.', err);
    }
  }
}
