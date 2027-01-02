import { EventEmitter } from 'node:events';
import {
  type Confine,
  type PreviewGateSettings,
  PTYD_MIN_PROTOCOL_VERSION,
  type PtydMode,
} from '@emberline/protocol';
import { PtydClient } from '@emberline/ptyd/client';
import {
  type HttpError,
  opsMissing,
  RUNNER_NOT_REACHABLE,
  runnerNotSecured,
  runnerNotSeparated,
  runnerOutdated,
  unavailable,
} from './errors.js';
import { pnpmStoreEnv } from './pnpm-store.js';
import { projectHomeEnv } from './project-home.js';
import { confineToReading } from './plan-confine.js';
import { signInAccess, type SignInAccess } from './sign-ins.js';

/** How long core may go without reaching a ptyd before it says so (longer than a restart takes). */
export const NOT_ANSWERING_AFTER_MS = 10_000;

/**
 * Why core cannot use the runner while it cannot reach it ({@link PtydBridge.startProblem}):
 * `not_answering` once that has lasted longer than a restart takes ({@link NOT_ANSWERING_AFTER_MS}).
 */
export type RunnerStartProblem = 'not_answering';

export type PtydStatus = 'connecting' | 'connected' | 'disconnected';

/** A runner older than this core: it needs a security update before core uses it (fail closed). */
export const isOutdatedRunner = (protocolVersion: number | null | undefined): boolean =>
  (protocolVersion ?? 0) < PTYD_MIN_PROTOCOL_VERSION;

/** The ptyd methods that start or feed something in the runner: refused on a runner core does not trust. */
const STARTING_METHODS = new Set<PropertyKey>(['spawn', 'exec', 'write']);

/**
 * The client as an outdated or not secured runner may be used, or any runner while the ops service
 * is missing: reading `hello`, the session list and screens, attaching, resizing, stopping and
 * removing what already runs, but never starting a process or typing into one (`spawn`, `exec`,
 * `write` reject with `refusal`).
 */
function refusingStarts(client: RunnerClient, refusal: () => HttpError): RunnerClient {
  return new Proxy(client, {
    get(target, prop) {
      if (STARTING_METHODS.has(prop)) return () => Promise.reject(refusal());
      const value = Reflect.get(target, prop, target) as unknown;
      return typeof value === 'function' ? (value as (...a: unknown[]) => unknown).bind(target) : value;
    },
  });
}

/** What a process started in `cwd` with this sign-in is kept to; undefined: not confined. */
type ConfineFor = (cwd: string, signIn?: SignInAccess) => Confine | undefined;

/** With `signIn`, the process finds that agent's sign-in and may open it. Without, it gets none. */
type WithSignIn<P> = P & { signIn?: SignInAccess };

/** ptyd's client as core uses it. */
export type RunnerClient = PtydClient & {
  spawn(params: WithSignIn<Parameters<PtydClient['spawn']>[0]>): ReturnType<PtydClient['spawn']>;
  exec(params: WithSignIn<Parameters<PtydClient['exec']>[0]>): ReturnType<PtydClient['exec']>;
};

/**
 * The client with every `spawn` and `exec` confined by the folder it starts in, so no caller has to
 * think of it, and with the variables of the SDKs a person added. A service user's process is core's
 * own and is left alone; one that inherits nothing gets no variables.
 */
function confining(
  client: PtydClient,
  confineFor: ConfineFor,
  takesEffect: () => boolean,
  sdkEnv: (cwd: string) => Record<string, string>,
  runnerPath: string | undefined,
): RunnerClient {
  const confined = <
    P extends {
      cwd: string;
      runAs?: string;
      env?: Record<string, string>;
      inheritEnv?: boolean;
      confine?: Confine;
    },
  >({
    signIn,
    ...params
  }: WithSignIn<P>) => {
    if (params.runAs !== undefined) return params;
    // The caller may ask for a narrower one ({@link PtydBridge.confineToReading}).
    const confine = params.confine ?? confineFor(params.cwd, signIn);
    const env: Record<string, string> = {
      ...(params.inheritEnv === false ? {} : sdkEnv(params.cwd)),
      ...signInAccess(signIn).env,
      // Without the sandbox pnpm finds its store by itself.
      ...(confine && takesEffect() ? pnpmStoreEnv(confine, params.cwd) : {}),
      ...(confine && takesEffect() && params.inheritEnv !== false ? projectHomeEnv(confine, runnerPath) : {}),
      ...params.env,
    };
    // A project that may not use the Docker engine is not told of it either.
    if (env.DOCKER_CERT_PATH && confine?.closed?.includes(env.DOCKER_CERT_PATH))
      for (const name of ['DOCKER_HOST', 'DOCKER_TLS_VERIFY', 'DOCKER_CERT_PATH']) delete env[name];
    return { ...params, env, ...(confine ? { confine } : {}) };
  };
  const spawn = client.spawn.bind(client);
  const exec = client.exec.bind(client);
  const own: Pick<RunnerClient, 'spawn' | 'exec'> = {
    spawn: async (params) => spawn(confined(params)),
    exec: async (params) => exec(confined(params)),
  };
  return Object.assign(client, own);
}

/** The PATH that what starts in this ptyd inherits; undefined when it cannot be asked now. */
const pathOf = (client: PtydClient): Promise<string | undefined> =>
  client
    .exec({ file: '/usr/bin/printenv', args: ['PATH'], cwd: '/' })
    .then(({ exitCode, stdout }) => (exitCode === 0 ? stdout.trim() : undefined))
    .catch(() => undefined);

interface BridgeEvents {
  status: [status: PtydStatus];
}

export interface PtydBridgeOptions {
  /**
   * Which ptyd this is: the runner's (`runner`, beside the agents) or the `ops` container's (core's
   * own commands). A ptyd whose `hello` names the other mode is not used: it counts as missing.
   */
  mode?: PtydMode;
  /**
   * Start nothing in a current ptyd whose `hello` does not say `secured` ({@link unsecured}); off for
   * the dev stack and tests, whose ptyd runs as the agents' user.
   */
  requireSecured?: boolean;
  /**
   * The runner's bridge only: the ops bridge (null: none, the dev stack). While it is missing
   * ({@link PtydBridge.available} false), nothing starts in the runner either: core starts nothing anywhere.
   */
  ops?: PtydBridge | null;
  /** The runner's bridge: which folders each process may open ({@link confining}). */
  confineFor?: ConfineFor;
  /** The runner's bridge: a person agreed to agents that nothing keeps apart ({@link PtydBridge.cannotConfine}). */
  mayRunUnseparated?: () => boolean;
  /** The certificates a person added, as PEM: ptyd gets them before it is used, on every connection. */
  certificates?: () => string;
  /** The runner's bridge: the password in front of the previews; null: none. */
  previewGate?: () => PreviewGateSettings | null;
  /** The runner's bridge: the SDKs' variables, for what agents and checks start in a folder. */
  sdkEnv?: (cwd: string) => Record<string, string>;
}

/**
 * Keeps a control connection to ptyd alive (reconnecting with backoff) and hands out
 * dedicated viewer connections for terminal WebSockets.
 *
 * Each viewer gets its own socket so ptyd's per-connection attach ordering
 * (snapshot first, then output) is preserved without any fan-out logic in core.
 *
 * Core has two: the runner's (agents, terminals, workspace commands) and the ops container's (core's
 * own commands and the import clone). The ops one says every refusal as `ops_missing`.
 */
export class PtydBridge extends EventEmitter<BridgeEvents> {
  private client?: RunnerClient;
  private stopped = false;
  private _status: PtydStatus = 'connecting';
  private wake?: () => void;
  private _protocolVersion: number | null = null;
  private _ptraceScope: number | null | undefined = undefined;
  readonly mode: PtydMode;
  private readonly requireSecured: boolean;
  private readonly ops: PtydBridge | null;
  private readonly confineFor: ConfineFor | undefined;
  private readonly mayRunUnseparated: () => boolean;
  private readonly certificates: (() => string) | undefined;
  private readonly sdkEnv: (cwd: string) => Record<string, string>;
  /** The connected ptyd has the latest {@link PtydBridgeOptions.certificates}. */
  private _hasCertificates = false;
  private readonly previewGate: (() => PreviewGateSettings | null) | undefined;
  private _openPreviewPorts: number[] | null = null;
  private _confines: boolean | undefined;
  /** What the connected ptyd's `hello` says of itself (`secured`); undefined before it has said. */
  private _reportsSecured: boolean | undefined;
  /** The mode the socket last answered with when it was not {@link mode}; null once it answers right. */
  private _foundMode: PtydMode | null = null;
  /** Since when core has not been connected (Date.now()); null while connected or before start(). */
  private downSince: number | null = null;

  constructor(
    private readonly socketPath: string,
    {
      mode = 'runner',
      requireSecured = false,
      ops = null,
      confineFor,
      mayRunUnseparated = () => false,
      certificates,
      previewGate,
      sdkEnv = () => ({}),
    }: PtydBridgeOptions = {},
  ) {
    super();
    this.mode = mode;
    this.requireSecured = requireSecured;
    this.ops = ops;
    this.confineFor = confineFor;
    this.mayRunUnseparated = mayRunUnseparated;
    this.certificates = certificates;
    this.previewGate = previewGate;
    this.sdkEnv = sdkEnv;
  }

  get status(): PtydStatus {
    return this._status;
  }

  /** ptyd protocol version of the connected runner (1 = before the handshake existed). */
  get protocolVersion(): number | null {
    return this._protocolVersion;
  }

  /** The runner host's Yama `ptrace_scope` (null: no Yama), undefined while the runner has not said. */
  get ptraceScope(): number | null | undefined {
    return this._ptraceScope;
  }

  /** What the connected ptyd says of itself (`hello` `secured`); undefined when not connected or it does not say. */
  get secured(): boolean | undefined {
    return this.client ? this._reportsSecured : undefined;
  }

  /** What the connected runner says of confining sessions (`hello` `confines`); undefined when it does not. */
  get confines(): boolean | undefined {
    return this.client ? this._confines : undefined;
  }

  /** What starts there now trusts the certificates a person added; false while it is not connected. */
  get hasCertificates(): boolean {
    return this.client !== undefined && this._hasCertificates;
  }

  /** Tells the connected ptyd which certificates to trust; without one, the next connection does. */
  async sendCertificates(): Promise<void> {
    if (this.client) await this.giveCertificates(this.client);
  }

  /** A ptyd that cannot take them (before protocol 8) is used all the same: {@link hasCertificates} says so. */
  private async giveCertificates(client: PtydClient): Promise<void> {
    this._hasCertificates = await client.setCertificates(this.certificates?.() ?? '').then(
      () => true,
      () => false,
    );
  }

  /**
   * The preview ports that have no password though one is set, because another program holds them.
   * Null: the connected runner does not have the latest {@link PtydBridgeOptions.previewGate}.
   */
  get openPreviewPorts(): readonly number[] | null {
    return this.client ? this._openPreviewPorts : null;
  }

  /** Tells the connected runner of the previews' password; without one, the next connection does. */
  async sendPreviewGate(): Promise<void> {
    if (this.client) await this.givePreviewGate(this.client);
  }

  private async givePreviewGate(client: PtydClient): Promise<void> {
    if (!this.previewGate) return;
    this._openPreviewPorts = await client.setPreviewGate(this.previewGate()).then(
      ({ open }) => open,
      () => null,
    );
  }

  /** Someone at this address is signed in: the previews ask for no password there. */
  allowPreviews(address: string): void {
    void this.client?.allowPreviews(address).catch(() => undefined);
  }

  /**
   * The runner can keep no session inside its project: the host's kernel has no Landlock (`hello`
   * `confines`). A runner too old to say is one to update, and the dev stack's never can.
   */
  get cannotConfine(): boolean {
    return this.client !== undefined && this.requireSecured && this._confines === false;
  }

  /** The `confine` of a session that may change nothing in the project of its worktree. */
  confineToReading(worktree: string, signIn?: SignInAccess): Confine | undefined {
    const confine = this.confineFor?.(worktree, signIn);
    return confine && confineToReading(confine, worktree);
  }

  /**
   * The mode a ptyd on this socket answered with when it was not this bridge's: core does not use it
   * (a swapped socket or a `command:` of the wrong service). Null otherwise.
   */
  get foundMode(): PtydMode | null {
    return this._foundMode;
  }

  /** The connected runner is older than this core ({@link isOutdatedRunner}): nothing may start in it. */
  get outdated(): boolean {
    return this.client !== undefined && isOutdatedRunner(this.protocolVersion);
  }

  /**
   * A current ptyd that does not say it is secured (`hello` `secured`): it runs as the agents' own
   * user, or cannot start what it runs as them, so an agent could reach it. Nothing starts in it.
   */
  get unsecured(): boolean {
    return (
      this.client !== undefined && this.requireSecured && !this.outdated && this._reportsSecured !== true
    );
  }

  /**
   * Why core cannot use the runner though core cannot reach it: it has not answered for longer than a
   * restart takes (stopped, crashing, or started with a compose `user:`, which stops it at once).
   */
  get startProblem(): RunnerStartProblem | null {
    if (this.client) return null;
    return this.downSince !== null && Date.now() - this.downSince >= NOT_ANSWERING_AFTER_MS
      ? 'not_answering'
      : null;
  }

  /** Whether something may start here now: connected, current, secured, and (the runner) ops there. */
  get available(): boolean {
    return this.client !== undefined && !this.client.isClosed && this.startRefusal() === undefined;
  }

  /** The runner's bridge: `ops_missing` while the ops bridge is missing. */
  private opsRefusal(): HttpError | undefined {
    return this.ops && !this.ops.available ? opsMissing() : undefined;
  }

  /**
   * Why nothing may start in the connected ptyd now, if anything forbids it: the ops service is
   * missing (the runner's), or the ptyd is outdated, not secured or cannot keep agents apart. The ops bridge says each as `ops_missing`.
   */
  startRefusal(): HttpError | undefined {
    const gated = this.opsRefusal();
    if (gated) return gated;
    const own = this.outdated
      ? runnerOutdated()
      : this.unsecured
        ? runnerNotSecured()
        : this.confineFor && this.cannotConfine && !this.mayRunUnseparated()
          ? runnerNotSeparated()
          : undefined;
    return own && this.mode === 'ops' ? opsMissing() : own;
  }

  /** Not reachable: the runner's is `ptyd_unavailable`, the ops one's `ops_missing`. */
  private unreachable(): HttpError {
    return this.mode === 'ops' ? opsMissing() : unavailable('ptyd_unavailable', RUNNER_NOT_REACHABLE);
  }

  start(): void {
    this.downSince = Date.now();
    void this.loop();
  }

  stop(): void {
    this.stopped = true;
    this.wake?.();
    this.client?.close();
  }

  /**
   * Control client for list/spawn/kill. Throws 503 while ptyd is unreachable; when something forbids
   * starting ({@link startRefusal}) its `spawn`, `exec` and `write` reject with why ({@link refusingStarts}).
   */
  get(): RunnerClient {
    if (!this.client || this.client.isClosed) throw this.unreachable();
    const refusal = this.startRefusal();
    return refusal ? refusingStarts(this.client, () => this.startRefusal() ?? refusal) : this.client;
  }

  /**
   * Throws 503 unless something may start here now: reachable, current and secured, and for the
   * runner the ops service there (that refusal comes first: it is what to fix).
   */
  assertCanStart(): void {
    const gated = this.opsRefusal();
    if (gated) throw gated;
    this.get();
    const refusal = this.startRefusal();
    if (refusal) throw refusal;
  }

  /**
   * A fresh connection owned by the caller (close it when done). Refused while the bridge itself is
   * not connected (it may be reconnecting to a ptyd it has not checked yet). The viewer says `hello`
   * itself, and is held to its own answer and to the bridge's checks as {@link get} is: on a ptyd
   * that is outdated, not secured or of the other mode, it can watch but never type.
   */
  async openViewer(): Promise<PtydClient> {
    if (!this.client || this.client.isClosed) throw this.unreachable();
    let viewer: PtydClient;
    let hello: Awaited<ReturnType<PtydClient['hello']>>;
    try {
      viewer = await PtydClient.connect(this.socketPath);
    } catch {
      throw this.unreachable();
    }
    try {
      hello = await viewer.hello();
    } catch {
      viewer.close();
      throw this.unreachable();
    }
    if (isOutdatedRunner(hello.protocolVersion))
      return refusingStarts(viewer, this.mode === 'ops' ? opsMissing : runnerOutdated);
    if (hello.mode !== this.mode) {
      viewer.close();
      throw this.unreachable();
    }
    const refusal = this.startRefusal();
    return refusal ? refusingStarts(viewer, () => this.startRefusal() ?? refusal) : viewer;
  }

  /** Resolves once connected (or rejects after `timeoutMs`); used by tests and startup. */
  waitUntilConnected(timeoutMs = 5_000): Promise<void> {
    if (this._status === 'connected') return Promise.resolve();
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.off('status', onStatus);
        reject(new Error('timed out waiting for ptyd'));
      }, timeoutMs);
      const onStatus = (status: PtydStatus) => {
        if (status !== 'connected') return;
        clearTimeout(timer);
        this.off('status', onStatus);
        resolve();
      };
      this.on('status', onStatus);
    });
  }

  private setStatus(status: PtydStatus): void {
    if (status === 'connected') this.downSince = null;
    else this.downSince ??= Date.now();
    if (status === this._status) return;
    this._status = status;
    this.emit('status', status);
  }

  private async loop(): Promise<void> {
    let delay = 250;
    while (!this.stopped) {
      try {
        const client = await PtydClient.connect(this.socketPath).catch((error: unknown) => {
          // Nothing answers any more: no mode was found (the health check stops naming one).
          this._foundMode = null;
          throw error;
        });
        if (this.stopped) {
          client.close();
          break;
        }
        delay = 250;
        // Listened for from the start: a connection that ends while it is set up says so only once.
        const closed = new Promise<void>((resolve) => client.once('close', resolve));
        // Handed out only once its protocol and mode are known, so nothing starts in an outdated
        // ptyd, and a ptyd of the other mode is never used.
        const hello = await client.hello().catch(() => null);
        const version = hello?.protocolVersion ?? 1;
        if (!isOutdatedRunner(version) && hello?.mode !== this.mode) {
          this._foundMode = hello?.mode ?? null;
          client.close();
          throw new Error(`ptyd answers in ${hello?.mode ?? 'no'} mode`);
        }
        this._foundMode = null;
        this._protocolVersion = version;
        this._ptraceScope = hello?.ptraceScope;
        this._reportsSecured = hello?.secured;
        this._confines = hello?.confines;
        await this.giveCertificates(client);
        await this.givePreviewGate(client);
        if (client.isClosed) throw new Error('ptyd went away while the connection was set up');
        const runnerPath = this.confineFor && this._confines ? await pathOf(client) : undefined;
        this.client = this.confineFor
          ? confining(client, this.confineFor, () => this._confines === true, this.sdkEnv, runnerPath)
          : client;
        this.setStatus('connected');
        await closed;
      } catch {
        // Not reachable yet, or not the ptyd this bridge is for; retry below.
      }
      this.client = undefined;
      if (this.stopped) break;
      this.setStatus('disconnected');
      await new Promise<void>((resolve) => {
        const timer = setTimeout(resolve, delay);
        this.wake = () => {
          clearTimeout(timer);
          resolve();
        };
      });
      delay = Math.min(delay * 2, 5_000);
    }
  }
}

/** The bridge core's own work uses: the ops container's, or the runner's without one (the dev stack). */
export const opsBridgeOf = (deps: { ptyd: PtydBridge; opsPtyd?: PtydBridge }): PtydBridge =>
  deps.opsPtyd ?? deps.ptyd;
