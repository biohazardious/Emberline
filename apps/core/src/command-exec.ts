import { stripVTControlCharacters } from 'node:util';
import { spawn } from 'node:child_process';
import { MAX_EXEC_OUTPUT_BYTES, type PtydResult } from '@emberline/protocol';
import { PtydClientError } from '@emberline/ptyd/client';
import { HttpError, isCommandsUnavailable, unavailable } from './errors.js';
import { redactCapabilityUrls, withoutUrlCredentials } from './git-gateway/redact-text.js';
import { isOutdatedRunner, type PtydBridge } from './ptyd-bridge.js';
import type { SignIn } from './sign-ins.js';

/**
 * Where a command runs: `ops`, the ops container (core's own commands: git, the merge's file steps,
 * the Docker CLI, curl to the network), where no agent can see or trace them; `runner`, beside the
 * agents (workspace code, agent CLIs, localhost previews, the runner home). Without an ops service
 * (the dev stack) both run in the runner.
 */
export type CommandTarget = 'ops' | 'runner';

/**
 * Every process core starts for a workspace (git, package installs, builds, tests) runs through
 * this module. In production the executor is ptyd `exec` in the ops container or the runner (see
 * {@link CommandTarget}), so nothing an agent wrote — hooks, package scripts, git config — ever
 * executes in the core container (S6). Tests install a local executor (see `vitest.setup.ts`).
 */
export interface ExecRequest {
  /** Set by {@link systemCommand}, {@link dockerCommand} and {@link runnerSystemCommand}; `runner` for workspace commands. */
  target: CommandTarget;
  file: string;
  args: string[];
  cwd: string;
  /** Extra variables only; core's own environment is never forwarded. */
  env?: Record<string, string>;
  /**
   * false: the command gets only `env`, none of the runner's base environment (ptyd protocol 4; an
   * older runner ignores it, and the variables in `env` still win over its base). See {@link systemCommand}.
   */
  inheritEnv?: boolean;
  timeoutMs?: number;
  maxOutputBytes?: number;
  encoding?: 'utf8' | 'base64';
  /** Lets {@link cancelCommand} stop this command while it runs (unique while it runs). */
  execId?: string;
  /**
   * A runner service user to run as instead of the agents' (ptyd protocol 5, runner only): the
   * browser daemon is `browser`'s. ptyd refuses it in ops mode and for a user it was not given.
   */
  runAs?: 'browser';
  /** An agent's command (runner only): whose sign-in it finds and may open. Without it, none. */
  signIn?: SignIn;
  /** The folder of a project that the command may read but not change (runner only). */
  readOnly?: string;
  /** The only programs, or folders of them, that it and all it starts may run (ops only). */
  programs?: readonly string[];
}

/** What a caller adds to the command of an agent: how to stop it, and what it may not change. */
export type HowToRun = Pick<ExecRequest, 'execId' | 'readOnly'>;

/**
 * The runner's root-owned system directories. The runner's own PATH starts with directories the
 * agents' user owns (/opt/ai-tools/bin is the runner-tools volume), so a `git`, `ssh` or `cp` planted
 * there would run in place of the real one. A command core relies on is therefore started by its
 * absolute path ({@link RUNNER_BIN}), and whatever it starts in turn is looked up here only.
 */
export const SYSTEM_PATH = '/usr/bin:/bin:/usr/sbin:/sbin';

/** The runner image's own binaries (root-owned, 755) that core runs for itself. */
export const RUNNER_BIN = {
  git: '/usr/bin/git',
  ssh: '/usr/bin/ssh',
  sh: '/usr/bin/sh',
  bash: '/usr/bin/bash',
  rm: '/usr/bin/rm',
  cp: '/usr/bin/cp',
  dd: '/usr/bin/dd',
  head: '/usr/bin/head',
  curl: '/usr/bin/curl',
  unzip: '/usr/bin/unzip',
  pdftotext: '/usr/bin/pdftotext',
  node: '/usr/local/bin/node',
  docker: '/usr/local/bin/docker',
} as const;

/** A request before {@link systemCommand} or {@link runnerSystemCommand} says where it runs. */
export type UntargetedRequest = Omit<ExecRequest, 'target'>;

function hardened(request: UntargetedRequest): UntargetedRequest {
  if (!request.file.startsWith('/'))
    throw new Error(`a system command needs an absolute path: ${request.file}`);
  return { ...request, env: { ...request.env, PATH: SYSTEM_PATH }, inheritEnv: false };
}

/**
 * A command core relies on (git, the merge's file steps, its probes): started by its absolute path,
 * with only the variables given plus {@link SYSTEM_PATH}, and nothing from the runner's environment.
 * It runs in the ops container. Agents' and projects' own commands are not run this way: they keep
 * the runner's PATH.
 */
export function systemCommand(request: UntargetedRequest): ExecRequest {
  return { ...hardened(request), target: 'ops' };
}

/**
 * The same hardening as {@link systemCommand}, for a command of core's that must run beside the
 * agents (in the runner). Which call site runs where (the rule: whatever talks to something inside
 * the runner — localhost previews, the browser daemon, `/opt/ai-tools` CLIs, agent CLIs, the runner
 * home — runs there; everything else core relies on runs in ops):
 *
 * ops ({@link systemCommand} / {@link dockerCommand}):
 * - git-exec.ts: assertSafeGitConfig, execGitFile (every git command of core's)
 * - factory/merge.ts: the merge's file steps (sh/dd of git-dir files, rm, sh/cp of the index)
 * - docker/engine.ts: the engine probe (Docker CLI)
 * - docker/compose-config.ts: `compose config` of the main workspace (sh + Docker CLI, compose.ts's composeShell)
 * - docker/compose-preview.ts: compose up/ps/logs/down/images (Docker CLI) and the readiness curl to
 *   the engine's published port (curl to the network)
 * - routes/projects.ts: the import clone terminal (ptyd `spawn` of git, on the ops bridge)
 * - factory/project-import.ts, routes/project-import.ts, routes/container-preview.ts,
 *   routes/worktree-config.ts: the clone terminal's state, list and screen (ops bridge)
 * - routes/terminals.ts: a terminal whose id is a clone session of the ops bridge (list, remove, viewer)
 *
 * runner ({@link runnerSystemCommand}, or a workspace command with `target: 'runner'`):
 * - factory/rival-critic.ts: `head` of untracked files (read as the agents see them) and the reviewer's CLI
 * - factory/own-folder.ts: the reviewer's own folder (the image's node, `rm`)
 * - factory/demo.ts: the build gate's workspace commands and the headless Chromium screenshot of a preview
 * - runs/preview-framing.ts: curl to a preview (a command preview listens on the runner's localhost)
 * - runs/suggest.ts: the answer suggestion (agent CLI)
 * - worktree-config/lifecycle.ts: worktree.yml commands (workspace code)
 * - toolchain/agy-version.ts: `agy --version`
 * - updates/service.ts: clearing the npx cache in the runner home (not mounted in ops)
 * - factory/browser-daemon.ts: the browser daemon (the image's node and script, `runAs: 'browser'`)
 * - routes/projects.ts: the provider login terminal (agent CLIs); routes/terminals.ts: shell and agent
 *   terminals; toolchain/service.ts: tool installs (all ptyd `spawn` on the runner bridge)
 */
export function runnerSystemCommand(request: UntargetedRequest): ExecRequest {
  return { ...hardened(request), target: 'runner' };
}

/**
 * The Docker CLI's own settings on every command core runs with it ({@link dockerCommand}). Agents
 * can write the runner user's `~/.docker`: a `cli-plugins/docker-compose` or `docker-buildx` there
 * would run in place of the image's, its `config.json` sets proxies for every build and container,
 * and a builder defined in `buildx/instances` (one named `default` too) takes every build. So the CLI
 * gets the runner image's own directories, which are root's: an empty config directory (only the
 * plugins in /usr/local/lib/docker/cli-plugins run, no config applies) and a buildx directory whose
 * builders and defaults are empty and fixed; buildx may write only its lock, activity times and build
 * records there. No home: nothing else of the runner user's is read. Core uses no runner image
 * without them (an outdated ptyd, in the runner or ops, runs no command of core's: see PtydBridge).
 */
export const DOCKER_CLI_ENV: Readonly<Record<string, string>> = {
  HOME: '/nonexistent',
  DOCKER_CONFIG: '/opt/emberline/docker/config',
  BUILDX_CONFIG: '/opt/emberline/docker/buildx',
};

/** A Docker CLI command of core's (the CLI itself, or the image's `sh` that runs it): a {@link systemCommand} with {@link DOCKER_CLI_ENV}. */
export function dockerCommand(request: UntargetedRequest): ExecRequest {
  return systemCommand({ ...request, env: { ...request.env, ...DOCKER_CLI_ENV } });
}

/**
 * The command with `input` on its standard input, which ptyd's `exec` leaves empty. A shell reads it
 * from a variable that the command itself does not get, then becomes the command: the process, its
 * exit code and a timeout stay the command's own. `run`: how the shell ends, where that is not enough.
 */
export function withInput<T extends { file: string; args: string[]; env?: Record<string, string> }>(
  command: T,
  input: string,
  run = 'exec "$0" "$@"',
): T {
  return {
    ...command,
    file: '/bin/sh',
    args: [
      '-c',
      `exec <<INPUT\n$EMBERLINE_INPUT\nINPUT\nunset EMBERLINE_INPUT\n${run}`,
      command.file,
      ...command.args,
    ],
    env: { ...command.env, EMBERLINE_INPUT: input },
  };
}

/** As {@link withInput}, for input that is too long for a variable: from a file that the command's user can read. */
export function withInputFile<T extends { file: string; args: string[] }>(command: T, inputPath: string): T {
  return {
    ...command,
    file: '/bin/sh',
    args: ['-c', 'exec < "$1"; shift; exec "$0" "$@"', command.file, inputPath, ...command.args],
  };
}

export type ExecResult = PtydResult<'exec'>;
export type CommandExecutor = (request: ExecRequest) => Promise<ExecResult>;

const DEFAULT_TIMEOUT_MS = 60_000;

/** Stops a running command by its `execId`; resolves whether one was running. */
export type CommandCanceller = (execId: string) => Promise<boolean>;

let canceller: CommandCanceller = async () => false;

export function setCommandCanceller(next: CommandCanceller): void {
  canceller = next;
}

/** Kills the command started with this `execId` (its whole process group); never throws. */
export function cancelCommand(execId: string): Promise<boolean> {
  return canceller(execId).catch(() => false);
}

/** The two ptyds commands run in; `ops` null: none (the dev stack), its commands run in the runner. */
export interface CommandBridges {
  runner: PtydBridge;
  ops: PtydBridge | null;
}

/**
 * Cancels through ptyd `execCancel` on whichever side runs it (execIds are unique while they run);
 * an outdated ptyd runs nothing of core's, so nothing to cancel there.
 */
export function ptydCommandCanceller({ runner, ops }: CommandBridges): CommandCanceller {
  return async (execId) => {
    for (const bridge of ops ? [ops, runner] : [runner]) {
      if (bridge.status !== 'connected' || isOutdatedRunner(bridge.protocolVersion)) continue;
      const cancelled = await bridge
        .get()
        .execCancel(execId)
        .then((r) => r.cancelled)
        .catch(() => false);
      if (cancelled) return true;
    }
    return false;
  };
}

let executor: CommandExecutor = () =>
  Promise.reject(new Error('command execution is not configured; core runs commands through ptyd'));

export function setCommandExecutor(next: CommandExecutor): void {
  executor = next;
}

/** What a failed command said, in one line; Node ends a crash with its own version, which says nothing. */
export function lastWords(result: { stdout: string; stderr: string }): string {
  const plain = [result.stderr, result.stdout].map(stripVTControlCharacters);
  const lines = (plain[0]!.trim() || plain[1]!).split('\n').map((line) => line.trim());
  const said = lines.filter((line) => line && !/^Node\.js v\d/.test(line) && !/^at /.test(line));
  return (said.findLast((line) => /error/i.test(line)) ?? said.at(-1) ?? '').slice(0, 200);
}

export function execCommand(request: ExecRequest): Promise<ExecResult> {
  return executor(request);
}

/**
 * Runs each command through ptyd where its {@link ExecRequest.target} says: `ops` in the ops
 * container, `runner` in the runner; with no ops bridge (the dev stack) both in the runner.
 */
export function ptydCommandExecutor({ runner, ops }: CommandBridges): CommandExecutor {
  return async (request) => {
    const bridge = request.target === 'ops' && ops ? ops : runner;
    // Fail closed: an outdated or not secured ptyd runs no command of core's, and while the ops
    // service is missing nothing runs anywhere (the runner's bridge refuses too: ops_missing).
    bridge.assertCanStart();
    const client = bridge.get();
    const timeoutMs = request.timeoutMs ?? DEFAULT_TIMEOUT_MS;
    const confine =
      request.readOnly !== undefined && bridge === runner
        ? runner.confineToReading(request.readOnly, request.signIn)
        : undefined;
    const call = client.exec({
      file: request.file,
      args: request.args,
      cwd: request.cwd,
      env: request.env ?? {},
      timeoutMs,
      maxOutputBytes: Math.min(request.maxOutputBytes ?? MAX_EXEC_OUTPUT_BYTES, MAX_EXEC_OUTPUT_BYTES),
      encoding: request.encoding ?? 'utf8',
      ...(request.inheritEnv === false ? { inheritEnv: false } : {}),
      ...(request.execId ? { execId: request.execId } : {}),
      ...(request.runAs ? { runAs: request.runAs } : {}),
      ...(request.signIn ? { signIn: request.signIn } : {}),
      ...(confine ? { confine } : {}),
      ...(request.programs && bridge === ops ? { programs: [...request.programs] } : {}),
    });
    // ptyd enforces the timeout; this only guards against a reply that never comes. It is a timeout
    // like the client's own (isRunnerTimeout), whichever of the two fires first.
    let timer: NodeJS.Timeout | undefined;
    const guard = new Promise<never>((_, reject) => {
      timer = setTimeout(() => {
        const message = `runner exec of ${request.file} did not answer`;
        const error = unavailable('ptyd_unavailable', message);
        error.cause = new PtydClientError('timeout', message);
        reject(error);
      }, timeoutMs + 15_000);
    });
    try {
      return await Promise.race([call, guard]);
    } finally {
      clearTimeout(timer);
    }
  };
}

const localExecs = new Map<string, () => void>();

/** Cancels a command of {@link localCommandExecutor}. Only for tests and local development tools. */
export const localCommandCanceller: CommandCanceller = async (execId) => {
  const cancel = localExecs.get(execId);
  if (!cancel) return false;
  localExecs.delete(execId);
  cancel();
  return true;
};

/**
 * Runs commands in this process's container. Only for tests and local development tools. `runAs` is
 * ignored: the command runs as this process's user (no service users here), and the runner image's
 * node is this process's own, which may be elsewhere.
 */
export const localCommandExecutor: CommandExecutor = (request) =>
  new Promise((resolve) => {
    const max = request.maxOutputBytes ?? MAX_EXEC_OUTPUT_BYTES;
    const file = request.file === RUNNER_BIN.node ? process.execPath : request.file;
    const child = spawn(file, request.args, {
      cwd: request.cwd,
      // As ptyd does: `inheritEnv: false` gets only the variables given.
      env: request.inheritEnv === false ? { ...request.env } : { ...process.env, ...request.env },
      stdio: ['ignore', 'pipe', 'pipe'],
      // Own process group, as in ptyd: a timeout or a cancel also kills what the command started.
      detached: true,
    });
    const killGroup = () => {
      try {
        if (child.pid) process.kill(-child.pid, 'SIGKILL');
      } catch {
        child.kill('SIGKILL');
      }
    };
    let cancelled = false;
    if (request.execId) {
      localExecs.set(request.execId, () => {
        cancelled = true;
        killGroup();
      });
    }
    const out: Buffer[] = [];
    const err: Buffer[] = [];
    let outSize = 0;
    let errSize = 0;
    let truncated = false;
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      killGroup();
    }, request.timeoutMs ?? DEFAULT_TIMEOUT_MS);
    child.stdout.on('data', (chunk: Buffer) => {
      if (outSize + chunk.length > max) truncated = true;
      else out.push(chunk);
      outSize += chunk.length;
    });
    child.stderr.on('data', (chunk: Buffer) => {
      if (errSize + chunk.length > max) truncated = true;
      else err.push(chunk);
      errSize += chunk.length;
    });
    let settled = false;
    const finish = (exitCode: number | null, signal: NodeJS.Signals | null) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (request.execId) localExecs.delete(request.execId);
      resolve({
        exitCode,
        signal,
        stdout: Buffer.concat(out).toString(request.encoding === 'base64' ? 'base64' : 'utf8'),
        stderr: Buffer.concat(err).toString('utf8'),
        timedOut,
        truncated,
        ...(cancelled ? { cancelled: true } : {}),
      });
    };
    child.on('error', (error) => {
      err.push(Buffer.from(`${error.message}\n`));
      finish(127, null);
    });
    child.on('close', finish);
  });

/**
 * Whether a command failed because the runner could not run it (not reachable, too old, the
 * connection dropped or never answered), not because the command itself failed. Follows `cause`.
 */
export function isRunnerUnavailable(error: unknown): boolean {
  return runnerUnavailableCause(error) !== undefined;
}

/**
 * The error along `cause` that says the runner could not run the command (see
 * {@link isRunnerUnavailable}), the most specific one anywhere in the chain: a 503 that the runner
 * is too old or not secured or that the ops service is missing, else a 503 that it is not reachable, else the first dropped or unanswered connection.
 */
export function runnerUnavailableCause(error: unknown): Error | undefined {
  let unreachable: Error | undefined;
  let connection: Error | undefined;
  for (let e = error, depth = 0; e instanceof Error && depth < 5; e = e.cause, depth++) {
    if (
      e instanceof HttpError &&
      e.statusCode === 503 &&
      ['runner_outdated', 'runner_not_secured', 'runner_not_separated', 'ops_missing'].includes(e.code)
    )
      return e;
    if (e instanceof HttpError && e.statusCode === 503 && e.code === 'ptyd_unavailable') unreachable ??= e;
    if (e instanceof PtydClientError && (e.code === 'disconnected' || e.code === 'timeout')) connection ??= e;
  }
  return unreachable ?? connection;
}

/**
 * A runner that did not answer in time (ptyd `timeout`): it may still be connected, so no reconnect
 * need follow.
 */
export function isRunnerTimeout(error: unknown): boolean {
  for (let e = error, depth = 0; e instanceof Error && depth < 5; e = e.cause, depth++) {
    if (e instanceof PtydClientError && e.code === 'timeout') return true;
  }
  return false;
}

/**
 * Whether a command got no answer because the runner (or ops) went away or was not there, e.g. in a
 * restart: it says nothing about the command. A timeout is the command's own.
 */
export function isRunnerGone(error: unknown): boolean {
  if (isRunnerTimeout(error)) return false;
  for (let e = error, depth = 0; e instanceof Error && depth < 5; e = e.cause, depth++) {
    if (isCommandsUnavailable(e)) return true;
    if (e instanceof PtydClientError && e.code === 'disconnected') return true;
  }
  return false;
}

/** Error shaped like `execFile`'s: carries the exit code and both output streams. */
/** How a command ended without success: a timeout, too much output, or its exit code or signal. */
export function failureReason(request: ExecRequest, result: ExecResult): string {
  return result.timedOut
    ? `timed out after ${request.timeoutMs ?? DEFAULT_TIMEOUT_MS} ms`
    : result.truncated
      ? 'output exceeded the size limit'
      : `exited with code ${result.exitCode ?? result.signal}`;
}

export class CommandFailedError extends Error {
  declare readonly request: ExecRequest;
  declare readonly result: ExecResult;
  declare readonly stdout: string;
  declare readonly stderr: string;

  /**
   * The message names the command and its first output, without an address's credentials or a
   * capability (it may be logged or shown). The command line, its environment and its raw output
   * stay on the error, but not enumerable: an error logged whole (pino lists an error's own
   * enumerable fields) never carries them.
   */
  constructor(
    request: ExecRequest,
    result: ExecResult,
    readonly code: number | null,
    stdout: string,
    stderr: string,
  ) {
    const why = failureReason(request, result);
    const shown = (text: string) => redactCapabilityUrls(withoutUrlCredentials(text));
    super(
      `${request.file} ${shown(request.args.slice(0, 4).join(' '))} ${why}${stderr.trim() ? `: ${shown(stderr.trim()).slice(0, 500)}` : ''}`,
    );
    this.name = 'CommandFailedError';
    for (const [key, value] of Object.entries({ request, result, stdout, stderr }))
      Object.defineProperty(this, key, { value, enumerable: false, writable: false, configurable: true });
  }
}

/**
 * Drop-in for `promisify(execFile)`: resolves with stdout/stderr on exit code 0, rejects with a
 * {@link CommandFailedError} (exit code, stdout, stderr) otherwise, on timeout or on truncation.
 */
export async function execFileChecked(request: ExecRequest): Promise<{ stdout: string; stderr: string }> {
  const result = await execCommand(request);
  if (result.exitCode !== 0 || result.timedOut || result.truncated) {
    throw new CommandFailedError(request, result, result.exitCode, result.stdout, result.stderr);
  }
  return { stdout: result.stdout, stderr: result.stderr };
}
