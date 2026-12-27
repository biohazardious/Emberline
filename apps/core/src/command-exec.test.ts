import { execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { PTYD_PROTOCOL_VERSION } from '@emberline/protocol';
import { PtydServer } from '@emberline/ptyd/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  CommandFailedError,
  cancelCommand,
  type ExecRequest,
  execCommand,
  lastWords,
  execFileChecked,
  isRunnerTimeout,
  isRunnerUnavailable,
  localCommandCanceller,
  localCommandExecutor,
  ptydCommandCanceller,
  ptydCommandExecutor,
  RUNNER_BIN,
  runnerSystemCommand,
  SYSTEM_PATH,
  setCommandCanceller,
  setCommandExecutor,
  withInput,
} from './command-exec.js';
import { buildWorkspaceDemo } from './factory/service.js';
import { runGit } from './git-exec.js';
import { PtydBridge } from './ptyd-bridge.js';
import { rmTemp } from './test-rm.js';

let dir: string;
let server: PtydServer;
let bridge: PtydBridge;
const seen: ExecRequest[] = [];

beforeEach(async () => {
  dir = mkdtempSync(path.join(tmpdir(), 'cmd-exec-'));
  server = new PtydServer({ socketPath: path.join(dir, 'ptyd.sock') });
  await server.listen();
  bridge = new PtydBridge(path.join(dir, 'ptyd.sock'));
  bridge.start();
  await bridge.waitUntilConnected();
  const viaRunner = ptydCommandExecutor({ runner: bridge, ops: null });
  setCommandExecutor((request) => {
    seen.push(request);
    return viaRunner(request);
  });
  seen.length = 0;
});

afterEach(async () => {
  setCommandExecutor(localCommandExecutor);
  setCommandCanceller(localCommandCanceller);
  bridge.stop();
  await server.close();
  rmTemp(dir);
});

describe('command execution through the runner', () => {
  it('runs hardened git through ptyd exec without forwarding core env', async () => {
    const repo = path.join(dir, 'repo');
    execFileSync('git', ['init', '-q', '-b', 'main', repo]);
    process.env.EMBERLINE_CORE_SECRET_FOR_TEST = 'must-not-leak';
    try {
      expect((await runGit(repo, ['symbolic-ref', '--short', 'HEAD'])).trim()).toBe('main');
    } finally {
      delete process.env.EMBERLINE_CORE_SECRET_FOR_TEST;
    }
    expect(seen.length).toBeGreaterThanOrEqual(2); // config check + the command
    // Only git's own hardening variables are sent: the GIT_* set, the ssh-askpass pair that disables
    // an askpass prompt, the system PATH, a HOME that names no directory and core's TZ. Nothing else
    // from core's environment (the planted secret), and nothing of the runner's (inheritEnv false).
    const allowed = (key: string) =>
      key.startsWith('GIT_') || ['SSH_ASKPASS', 'SSH_ASKPASS_REQUIRE', 'PATH', 'HOME', 'TZ'].includes(key);
    for (const request of seen) {
      expect(request.file).toBe(RUNNER_BIN.git);
      expect(request.inheritEnv).toBe(false);
      expect(request.env?.PATH).toBe(SYSTEM_PATH);
      expect(Object.keys(request.env ?? {}).every(allowed), JSON.stringify(request.env)).toBe(true);
    }
  });

  it('cancels a running command in the runner by its execId (ptyd protocol 3)', async () => {
    setCommandCanceller(ptydCommandCanceller({ runner: bridge, ops: null }));
    // Never ends on its own: a result at all is the cancel's.
    const running = execCommand({
      target: 'runner',
      file: 'sleep',
      args: ['3600'],
      cwd: dir,
      timeoutMs: 60_000,
      execId: 'setup-x',
    });
    await new Promise((r) => setTimeout(r, 200));
    expect(await cancelCommand('setup-x')).toBe(true);
    expect(await running).toMatchObject({ cancelled: true, exitCode: null });
    // An older runner cannot cancel: false, never a throw.
    const outdated = {
      get: () => bridge.get(),
      protocolVersion: 2,
      status: 'connected',
    } as unknown as PtydBridge;
    setCommandCanceller(ptydCommandCanceller({ runner: outdated, ops: null }));
    expect(await cancelCommand('setup-x')).toBe(false);
  });

  it('forwards runAs to ptyd exec (the browser daemon), and omits it otherwise', async () => {
    const asBrowser = runnerSystemCommand({ file: '/usr/bin/true', args: [], cwd: dir, runAs: 'browser' });
    expect(asBrowser).toMatchObject({ target: 'runner', runAs: 'browser', inheritEnv: false });
    // This ptyd has no service users: its refusal names the runAs it was sent.
    await expect(execCommand(asBrowser)).rejects.toThrow(/runAs browser is not a service user/);
    await expect(
      execCommand(runnerSystemCommand({ file: '/usr/bin/true', args: [], cwd: dir })),
    ).resolves.toMatchObject({ exitCode: 0 });
  });

  it('reports the runner protocol and refuses exec on an outdated runner', async () => {
    expect(bridge.protocolVersion).toBe(PTYD_PROTOCOL_VERSION);
    Object.defineProperty(bridge, 'protocolVersion', { get: () => 1 });
    await expect(
      ptydCommandExecutor({ runner: bridge, ops: null })({
        target: 'runner',
        file: 'true',
        args: [],
        cwd: dir,
      }),
    ).rejects.toMatchObject({ code: 'runner_outdated' });
  });

  it('a runner exec that never answers is a timeout, whichever timer fires first, and still a 503', async () => {
    vi.useFakeTimers();
    try {
      // Connected, but the reply never comes, and the client's own timer never fires.
      const stuck = {
        protocolVersion: PTYD_PROTOCOL_VERSION,
        assertCanStart() {},
        get: () => ({ exec: () => new Promise(() => undefined) }),
      } as unknown as PtydBridge;
      const failed = ptydCommandExecutor({ runner: stuck, ops: null })({
        target: 'runner',
        file: 'git',
        args: [],
        cwd: dir,
        timeoutMs: 10,
      }).catch((e: unknown) => e);
      await vi.advanceTimersByTimeAsync(15_010);
      const error = await failed;
      expect(error).toMatchObject({ statusCode: 503, code: 'ptyd_unavailable' });
      expect(isRunnerUnavailable(error)).toBe(true);
      expect(isRunnerTimeout(error)).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });

  it('rejects non-zero exits with the command output, like execFile', async () => {
    await expect(
      execFileChecked({ target: 'runner', file: 'sh', args: ['-c', 'echo bad >&2; exit 2'], cwd: dir }),
    ).rejects.toMatchObject({
      code: 2,
      stderr: 'bad\n',
    });
  });

  it('runs workspace build scripts through the runner, not in core', async () => {
    const ws = path.join(dir, 'ws');
    execFileSync('mkdir', ['-p', path.join(ws, 'node_modules')]);
    writeFileSync(
      path.join(ws, 'package.json'),
      JSON.stringify({ scripts: { build: 'node -e "console.log(process.env.CI)"' } }),
    );
    const res = await buildWorkspaceDemo({ projectId: 'p', targetId: 'main', workspacePath: ws });
    expect(res.ok).toBe(true);
    expect(seen.map((r) => [r.file, ...r.args].join(' '))).toContain('npm run build');
    expect(seen.find((r) => r.args.includes('build'))?.env).toMatchObject({ CI: 'true' });
  });

  it('judges a chatty build by its exit code, not by its output size (B17)', async () => {
    const ws = path.join(dir, 'chatty');
    execFileSync('mkdir', ['-p', path.join(ws, 'node_modules')]);
    writeFileSync(
      path.join(ws, 'package.json'),
      JSON.stringify({ scripts: { build: 'node -e "process.stdout.write(\'x\'.repeat(9000000))"' } }),
    );
    const res = await buildWorkspaceDemo({ projectId: 'p', targetId: 'main', workspacePath: ws });
    expect(res.ok).toBe(true);
  });
});

describe('a failed command', () => {
  it("says what failed without an address's credentials, and keeps its command line and raw output off a log", () => {
    const request = {
      target: 'ops' as const,
      file: 'git',
      args: ['ls-remote', '--', 'https://alice:tok3n@git.example.com/o/r.git', 'x'],
      cwd: '/',
      env: { GIT_X: 'y' },
    };
    const stderr = "fatal: unable to access 'https://alice:tok3n@git.example.com/o/r.git/': nope";
    const result = { exitCode: 128, signal: null, stdout: '', stderr, timedOut: false, truncated: false };
    const error = new CommandFailedError(request, result, 128, '', stderr);
    expect(error.message).toBe(
      "git ls-remote -- https://***@git.example.com/o/r.git x exited with code 128: fatal: unable to access 'https://***@git.example.com/o/r.git/': nope",
    );
    // Still there for describeGitError, which redacts it; not listed when the error is logged whole.
    expect(error.stderr).toBe(stderr);
    expect(Object.keys(error).sort()).toEqual(['code', 'name']);
    expect(JSON.stringify(error)).not.toContain('tok3n');
  });
});

describe('lastWords', () => {
  it("says the error, not Node's last line or a stack frame", () => {
    const stderr = "Error: ENOENT, open 'x'\n    at open (node:fs:1:1)\n\nNode.js v24.0.0\n";
    expect(lastWords({ stdout: '', stderr })).toBe("Error: ENOENT, open 'x'");
    expect(lastWords({ stdout: 'one\ntwo\n', stderr: '' })).toBe('two');
    expect(lastWords({ stdout: '', stderr: '' })).toBe('');
  });
});

describe('a command with input', () => {
  it('reads it as it is, whatever is in it, and keeps its own exit code', async () => {
    const input = `It's "$HOME" \`id\`\nINPUT\n${'x'.repeat(100_000)}`;
    const script =
      'const fs = require("fs"); const said = fs.readFileSync(0, "utf8");' +
      'const line = fs.existsSync("/proc/self/cmdline") ? fs.readFileSync("/proc/self/cmdline", "utf8") : "";' +
      'console.log(JSON.stringify({ said, line, env: process.env.EMBERLINE_INPUT ?? null })); process.exit(3)';
    const result = await execCommand({
      target: 'runner',
      ...withInput({ file: process.execPath, args: ['-e', script, 'one two'] }, input),
      cwd: tmpdir(),
    });
    expect(result.exitCode).toBe(3);
    const { said, line, env } = JSON.parse(result.stdout);
    expect(said).toBe(`${input}\n`);
    expect(line).not.toContain('xxxx');
    expect(env).toBeNull();
  });
});

it('tells the last words of a command without the colors of a terminal', () => {
  const stderr = '\x1b[31mOpenCode is not installed.\x1b[0m\n\x1b[0m\n';
  expect(lastWords({ stdout: '', stderr })).toBe('OpenCode is not installed.');
});
