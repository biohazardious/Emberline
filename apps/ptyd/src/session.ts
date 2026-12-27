import { chownSync } from 'node:fs';
import type { PtydParsedParams, ScreenSnapshot, SessionInfo } from '@emberline/protocol';
import serializePkg from '@xterm/addon-serialize';
import headlessPkg from '@xterm/headless';
import nodePty, { type IPty } from 'node-pty';
import { lookupUid, wrapForUser } from './drop.js';

// Both xterm packages ship CommonJS bundles; destructure from the default export.
const { Terminal } = headlessPkg;
const { SerializeAddon } = serializePkg;
type HeadlessTerminal = InstanceType<typeof Terminal>;
type Serializer = InstanceType<typeof SerializeAddon>;

/**
 * Environment variables inherited from ptyd; everything else must be passed explicitly. Besides the
 * basics, this carries the runner image's tool locations: npm/pipx install into the runner-tools
 * volume (which is on PATH) and the SDKs from `emberline-sdk` are found by their usual variables.
 */
const BASE_ENV_KEYS = [
  'PATH',
  'HOME',
  'USER',
  'LOGNAME',
  'SHELL',
  'LANG',
  'LC_ALL',
  'LC_CTYPE',
  'TZ',
  'TMPDIR',
  'EMBERLINE_TOOLS_DIR',
  'NPM_CONFIG_PREFIX',
  'PIPX_HOME',
  'PIPX_BIN_DIR',
  'JAVA_HOME',
  'ANDROID_HOME',
  'ANDROID_SDK_ROOT',
  'GRADLE_OPTS',
  'DOTNET_ROOT',
  'DOTNET_CLI_TELEMETRY_OPTOUT',
  'DOTNET_NOLOGO',
  'DOTNET_ROLL_FORWARD',
  'MSBUILDDISABLENODEREUSE',
  'UseSharedCompilation',
];

export interface SessionConfig {
  /** Scrollback lines kept by the headless terminal. */
  scrollback?: number;
  /** Where ptyd's log lines go. */
  log?: (message: string) => void;
}

export interface SessionListener {
  onOutput(data: string): void;
  onExit(exitCode: number | null, signal: number | null): void;
}

export const DEFAULT_SNAPSHOT_SCROLLBACK = 1000;
/** How long a removed session's program may take to end before it is made to. */
const KILL_AFTER_MS = 5_000;

/**
 * One PTY process plus a headless terminal mirroring its screen. Its output is kept in memory only,
 * for as long as the session exists: it can show a password, so it is never written to disk.
 *
 * Output is fanned out to listeners only after the headless terminal has parsed it, so a
 * snapshot taken at subscription time and the events that follow never overlap or leave gaps.
 */
export class PtySession {
  readonly id: string;
  readonly createdAt = new Date().toISOString();
  private readonly proc: IPty;
  private readonly term: HeadlessTerminal;
  private readonly serializer: Serializer;
  private readonly listeners = new Set<SessionListener>();
  private readonly spawnParams: PtydParsedParams<'spawn'>;
  private status: SessionInfo['status'] = 'running';
  private exitCode: number | null = null;
  private signal: number | null = null;
  private disposed = false;
  private readonly flushWaiters = new Set<{ reject: (error: Error) => void }>();

  /**
   * `user`: who the process runs as ({@link wrapForUser}); ptyd's own user when undefined. `lock`:
   * setpriv options that confine it (confineOptions); only with a `user`.
   */
  constructor(
    id: string,
    params: PtydParsedParams<'spawn'>,
    config: SessionConfig = {},
    user?: string,
    lock?: string[],
  ) {
    this.id = id;
    this.spawnParams = params;

    this.term = new Terminal({
      cols: params.cols,
      rows: params.rows,
      scrollback: config.scrollback ?? 5000,
      allowProposedApi: true,
    });
    this.serializer = new SerializeAddon();
    // The addon is typed against @xterm/xterm but works with the headless terminal.
    this.term.loadAddon(this.serializer as unknown as Parameters<HeadlessTerminal['loadAddon']>[0]);

    const env = {
      ...(params.inheritEnv ? pickBaseEnv() : {}),
      ...params.env,
      TERM: 'xterm-256color',
      COLORTERM: 'truecolor',
    };
    const command = wrapForUser(params.file, params.args, user, params.cwd, env, lock);
    this.proc = nodePty.spawn(command.file, command.args, {
      name: 'xterm-256color',
      cols: params.cols,
      rows: params.rows,
      cwd: command.cwd,
      env: command.env,
    });

    if (user !== undefined) this.giveTerminalTo(user, config);

    this.proc.onData((data) => {
      if (this.disposed) return;
      this.term.write(data, () => {
        for (const listener of this.listeners) listener.onOutput(data);
      });
    });

    this.proc.onExit(({ exitCode, signal }) => {
      this.status = 'exited';
      this.exitCode = exitCode;
      this.signal = signal ?? null;
      const notify = () => {
        for (const listener of this.listeners) listener.onExit(this.exitCode, this.signal);
      };
      // Flush pending output first so listeners see every byte before the exit event.
      if (this.disposed) notify();
      else this.term.write('', notify);
    });
  }

  /**
   * The terminal's device is created as ptyd's; the session's user gets it, so the session can open
   * its own terminal by name (`$(tty)`: screen, gpg's pinentry), as sessions could in 0.6, when they
   * ran as ptyd's own user. Done right after the spawn, while setpriv is still changing the user: in
   * practice before the command itself starts. Without CAP_CHOWN the session still runs on the
   * terminal it was given, and the log says why it cannot open it by name.
   */
  private giveTerminalTo(user: string, config: SessionConfig): void {
    const device = (this.proc as IPty & { ptsName?: string }).ptsName;
    const uid = lookupUid(user);
    try {
      if (!device || uid === undefined) throw new Error(`no terminal device or no uid for ${user}`);
      chownSync(device, uid, -1);
    } catch (error) {
      config.log?.(`session ${this.id}: cannot give its terminal to ${user}: ${(error as Error).message}`);
    }
  }

  get running(): boolean {
    return this.status === 'running';
  }

  info(): SessionInfo {
    return {
      id: this.id,
      pid: this.proc.pid,
      file: this.spawnParams.file,
      args: this.spawnParams.args,
      cwd: this.spawnParams.cwd,
      cols: this.term.cols,
      rows: this.term.rows,
      createdAt: this.createdAt,
      status: this.status,
      exitCode: this.exitCode,
      signal: this.signal,
      meta: this.spawnParams.meta,
    };
  }

  /**
   * Resolves once the emulator has processed everything written so far. Rejects when the session
   * is disposed first: xterm drops pending write callbacks on dispose, which used to leave
   * attach/snapshot requests unanswered forever (B21).
   */
  private flushed(): Promise<void> {
    this.assertNotDisposed();
    return new Promise((resolve, reject) => {
      const waiter = { reject };
      this.flushWaiters.add(waiter);
      this.term.write('', () => {
        this.flushWaiters.delete(waiter);
        resolve();
      });
    });
  }

  /** Registers a listener and returns the screen state at that exact point in the stream. */
  async subscribe(listener: SessionListener): Promise<{ snapshot: ScreenSnapshot; unsubscribe: () => void }> {
    await this.flushed();
    const snapshot = this.serialize(DEFAULT_SNAPSHOT_SCROLLBACK);
    this.listeners.add(listener);
    return { snapshot, unsubscribe: () => this.listeners.delete(listener) };
  }

  async snapshot(scrollback = DEFAULT_SNAPSHOT_SCROLLBACK): Promise<ScreenSnapshot> {
    await this.flushed();
    return this.serialize(scrollback);
  }

  write(data: string): void {
    if (!this.running) throw new Error(`session ${this.id} has exited`);
    this.proc.write(data);
  }

  resize(cols: number, rows: number): void {
    this.assertNotDisposed();
    this.term.resize(cols, rows);
    if (this.running) this.proc.resize(cols, rows);
  }

  kill(signal?: string): void {
    if (this.running) this.proc.kill(signal);
  }

  dispose(): void {
    if (this.disposed) return;
    this.kill();
    // The hangup asks; what ignores it would go on with nobody to see it.
    if (this.running) setTimeout(() => this.killGroup(), KILL_AFTER_MS).unref();
    this.disposed = true;
    for (const waiter of this.flushWaiters) waiter.reject(new Error(`session ${this.id} was removed`));
    this.flushWaiters.clear();
    this.listeners.clear();
    this.term.dispose();
  }

  private killGroup(): void {
    if (!this.running) return;
    try {
      process.kill(-this.proc.pid, 'SIGKILL');
    } catch {
      this.kill('SIGKILL');
    }
  }

  private serialize(scrollback: number): ScreenSnapshot {
    return { data: this.serializer.serialize({ scrollback }), cols: this.term.cols, rows: this.term.rows };
  }

  private assertNotDisposed(): void {
    if (this.disposed) throw new Error(`session ${this.id} is disposed`);
  }
}

export function pickBaseEnv(): Record<string, string> {
  const env: Record<string, string> = {};
  for (const key of BASE_ENV_KEYS) {
    const value = process.env[key];
    if (value !== undefined) env[key] = value;
  }
  return env;
}
