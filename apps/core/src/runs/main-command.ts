/**
 * A main preview that runs by a plain command (an API without Docker Compose): a dev server in the
 * runner, like a run's command preview. It works in a checkout of its own beside the runs' worktrees,
 * so what an install or the app writes never stands in the way of a merge into the main workspace.
 * Each start takes the main workspace as it is then, uncommitted edits included, like a container
 * preview, which is built from the workspace itself.
 */
import { existsSync } from 'node:fs';
import { mkdir, rm } from 'node:fs/promises';
import path from 'node:path';
import type { WorktreeConfig } from '@emberline/protocol';
import { execCommand, RUNNER_BIN, runnerSystemCommand } from '../command-exec.js';
import { answeredHttp, COMPOSE_LOGS_MAX_CHARS } from '../docker/compose.js';
import type { ComposePreviewOutcome, ComposePreviewTiming } from '../docker/compose-preview.js';
import { snapshotRunOutput, withMainWorkspaceLock } from '../factory/merge.js';
import { execGitFile } from '../git-exec.js';
import { screenTextOf } from '../models/screen-text.js';
import { realDirUnder } from '../outputs/safe-fs.js';
import type { PtydBridge } from '../ptyd-bridge.js';
import { stripControlChars } from '../text/control-chars.js';
import { ensureSetupPackageManager } from '../toolchain/package-manager.js';
import {
  copyIntoWorktree,
  inlineCode,
  runWorktreeCommand,
  SETUP_TIMEOUT_MS,
} from '../worktree-config/lifecycle.js';
import { type AppStart, nodeInstall, sdkStep } from './app-start.js';
import { pruneWorktree } from './git.js';

const GIT_TIMEOUT_MS = 120_000;

export interface MainCommandTarget {
  project: { id: string; path: string; slug: string };
  workspacesDir: string;
  config: Pick<WorktreeConfig, 'copy' | 'setup'> | null;
  command: string;
  /** What the command needs first, when Emberline found it in the project's files. */
  app: AppStart | null;
  /** A person opens it by its address: one that answers only inside the runner is no use to them. */
  open: boolean;
  /** That of its address. */
  port: number;
  /** The one it has to listen on. */
  appPort: number;
  /** The Docker engine's variables for the setup commands, as in a run's worktree. */
  setupEnv: Record<string, string>;
  /** The addresses of the projects it uses. */
  urls: Record<string, string>;
}

/** The main workspace's files as they are now, in the preview's own checkout; a plain folder runs in place. */
async function checkout({ project, workspacesDir, config }: MainCommandTarget): Promise<string> {
  if (!existsSync(path.join(project.path, '.git'))) return project.path;
  const dir = path.join(workspacesDir, '.worktrees', project.slug, 'main-preview');
  await withMainWorkspaceLock(project.path, async () => {
    const commit = await snapshotRunOutput(project.path);
    if (existsSync(path.join(dir, '.git'))) {
      const reset = ['reset', '-q', '--hard', commit];
      if (
        await execGitFile(reset, { cwd: dir, timeout: GIT_TIMEOUT_MS }).then(
          () => true,
          () => false,
        )
      )
        return;
    }
    await pruneWorktree(project.path, dir);
    await mkdir(path.dirname(dir), { recursive: true });
    await execGitFile(['worktree', 'add', '--detach', dir, commit], {
      cwd: project.path,
      timeout: GIT_TIMEOUT_MS,
    });
  });
  const copy = config?.copy ?? [];
  if (copy.length > 0) {
    // Settings follow the main workspace; other copied files may hold the app's data and stay.
    for (const { path: rel } of copy)
      if (
        path.basename(rel).startsWith('.env') &&
        // Agents can write here: no link on the way may lead the removal out of the checkout.
        (await realDirUnder(workspacesDir, path.dirname(path.join(dir, rel))))
      )
        await rm(path.join(dir, rel), { force: true });
    await copyIntoWorktree({ trustedBase: workspacesDir, mainPath: project.path, worktreePath: dir }, copy);
  }
  return dir;
}

/** The SDK, the approved setup or else the install the project needs, then its build. */
function setupCommands(dir: string, { config, app }: MainCommandTarget): readonly string[] {
  return [
    ...(app?.sdk ? [sdkStep(app.sdk)] : []),
    ...(config && config.setup.length > 0 ? config.setup : (app?.install ?? nodeInstall(dir))),
    ...(app?.build ?? []),
  ];
}

/** The runner's name on the compose network, which leads to the address that is published. */
const RUNNER_HOST = 'runner';
/** curl's exit code for a refused connection. */
const REFUSED = 7;

/** `refused`: nothing listens there. */
async function asks(port: number, host = 'localhost'): Promise<'answers' | 'refused' | 'unknown'> {
  try {
    const result = await execCommand(
      runnerSystemCommand({
        file: RUNNER_BIN.curl,
        args: [
          ...['-q', '-s', '--noproxy', '*', '-o', '/dev/null', '-m', '5', '-w', '%{http_code}'],
          `http://${host}:${port}/`,
        ],
        cwd: '/',
        timeoutMs: 10_000,
      }),
    );
    if (answeredHttp(result.stdout)) return 'answers';
    return result.exitCode === REFUSED ? 'refused' : 'unknown';
  } catch {
    return 'unknown';
  }
}

/** Whether the preview's terminal still runs; null while the runner does not answer. */
export async function terminalRuns(ptyd: PtydBridge, terminalId: string): Promise<boolean | null> {
  if (ptyd.status !== 'connected') return null;
  try {
    const { sessions } = await ptyd.get().list();
    return sessions.some((s) => s.id === terminalId && s.status === 'running');
  } catch {
    return null;
  }
}

export async function closeTerminal(ptyd: PtydBridge, terminalId: string): Promise<void> {
  if (ptyd.status !== 'connected') return;
  await ptyd
    .get()
    .remove(terminalId)
    .catch(() => undefined);
}

/** The last lines on a terminal's screen; null when it is gone or empty. */
export async function outputTail(ptyd: PtydBridge, terminalId: string): Promise<string | null> {
  try {
    const { data, cols } = await ptyd.get().snapshot(terminalId, 200);
    return stripControlChars(screenTextOf(data, cols)).trim().slice(-COMPOSE_LOGS_MAX_CHARS) || null;
  } catch {
    return null;
  }
}

/** Checkout, setup and the command, until it answers HTTP on its port. */
export async function runMainCommand(
  target: MainCommandTarget,
  ptyd: PtydBridge,
  timing: ComposePreviewTiming,
  control: { execId: string; cancelled: () => boolean; started: (terminalId: string) => void },
): Promise<ComposePreviewOutcome> {
  const { command, port, appPort, project } = target;
  let dir: string;
  try {
    dir = await checkout(target);
  } catch (error) {
    return { ok: false, error: `main could not be checked out: ${(error as Error).message}`, logs: null };
  }
  const setup = setupCommands(dir, target);
  if (setup.length > 0) await ensureSetupPackageManager(dir, setup, { env: target.setupEnv });
  for (const step of setup) {
    if (control.cancelled()) return { ok: false, cancelled: true };
    const done = await runWorktreeCommand(step, dir, SETUP_TIMEOUT_MS, control.execId, target.setupEnv);
    if (control.cancelled() || done.cancelled) return { ok: false, cancelled: true };
    if (!done.ok)
      return { ok: false, error: `the setup command ${inlineCode(step)} failed`, logs: done.tail || null };
  }
  if (control.cancelled()) return { ok: false, cancelled: true };
  const session = await ptyd.get().spawn({
    file: 'sh',
    args: ['-c', command],
    cwd: dir,
    env: { ...target.urls, PORT: String(appPort), HOST: '0.0.0.0' },
    meta: {
      kind: 'shell',
      projectId: project.id,
      previewPort: String(port),
      title: `Preview :${port} · main`,
    },
  });
  const failed = async (error: string): Promise<ComposePreviewOutcome> => {
    const logs = await outputTail(ptyd, session.id);
    await closeTerminal(ptyd, session.id);
    return { ok: false, error, logs };
  };
  if (!control.cancelled()) control.started(session.id);
  const deadline = Date.now() + timing.readyTimeoutMs;
  for (;;) {
    if (control.cancelled()) {
      await closeTerminal(ptyd, session.id);
      return { ok: false, cancelled: true };
    }
    if ((await terminalRuns(ptyd, session.id)) === false)
      return failed(`the command ${inlineCode(command)} stopped`);
    if ((await asks(appPort)) === 'answers') {
      if (target.open && appPort === port && (await asks(appPort, RUNNER_HOST)) === 'refused')
        return failed(
          'the app answers only on the server itself, so no other device can open it; it has to listen on 0.0.0.0',
        );
      return { ok: true };
    }
    if (Date.now() >= deadline)
      return failed(
        `the command ${inlineCode(command)} did not answer HTTP on port ${appPort} within ${Math.round(timing.readyTimeoutMs / 1000)} s; it has to listen on the port in $PORT`,
      );
    await new Promise((resolve) => setTimeout(resolve, timing.pollMs));
  }
}
