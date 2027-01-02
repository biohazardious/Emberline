/**
 * Fail closed on a runner older than this core (ptyd protocol below PTYD_MIN_PROTOCOL_VERSION): core
 * reads `hello` and what already runs, but starts no agent, terminal or command, and types into
 * nothing, until the runner image is updated. A current runner works as before.
 */
import { PTYD_MIN_PROTOCOL_VERSION, PTYD_PROTOCOL_VERSION } from '@emberline/protocol';
import { mkdtempSync } from 'node:fs';
import net from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { PtydClient } from '@emberline/ptyd/client';
import { PtydServer } from '@emberline/ptyd/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  cancelCommand,
  ptydCommandCanceller,
  ptydCommandExecutor,
  setCommandCanceller,
} from './command-exec.js';
import { runs } from './db/schema.js';
import { RUNNER_NOT_ANSWERING, RUNNER_NOT_SECURED, RUNNER_SECURITY_UPDATE } from './errors.js';
import { NOT_ANSWERING_AFTER_MS, PtydBridge } from './ptyd-bridge.js';
import { rmTemp } from './test-rm.js';
import { authHeaders, createTestApp, setupAndLogin, type TestApp } from './test-utils.js';

let t: TestApp;
let server: PtydServer;
let cookie: string;
let version: number;

beforeEach(async () => {
  t = await createTestApp();
  server = new PtydServer({ socketPath: t.config.ptydSocket });
  await server.listen();
  t.ptyd.start();
  await t.ptyd.waitUntilConnected();
  version = PTYD_PROTOCOL_VERSION;
  Object.defineProperty(t.ptyd, 'protocolVersion', { get: () => version });
  cookie = await setupAndLogin(t.app);
});
afterEach(async () => {
  setCommandCanceller(async () => false);
  await server.close();
  await t.close();
});

const outdated = { statusCode: 503, code: 'runner_outdated', message: RUNNER_SECURITY_UPDATE };

it('connects again when the runner goes away while the connection is set up', async () => {
  const bridge = new PtydBridge(t.config.ptydSocket);
  const setUp = vi.spyOn(PtydClient.prototype, 'setCertificates').mockImplementationOnce(async function (
    this: PtydClient,
  ) {
    const closed = new Promise<void>((resolve) => this.once('close', resolve));
    this.close();
    await closed;
    throw new Error('disconnected');
  });
  try {
    bridge.start();
    await bridge.waitUntilConnected();
    expect(setUp).toHaveBeenCalledTimes(2);
    expect((await bridge.get().hello()).protocolVersion).toBe(PTYD_PROTOCOL_VERSION);
  } finally {
    setUp.mockRestore();
    bridge.stop();
  }
});

describe('a runner older than core', () => {
  it("needs protocol 5: runners before it run ptyd as the agents' own user", () => {
    expect(PTYD_MIN_PROTOCOL_VERSION).toBe(5);
  });

  it('protocol 3: no command, terminal or agent starts, nothing is typed; reading and stopping what runs still work', async () => {
    // A session that was running before core met the old runner.
    const running = await t.ptyd.get().spawn({ file: 'sleep', args: ['60'], cwd: t.dir });
    version = 3;
    expect(t.ptyd.outdated).toBe(true);

    const exec = ptydCommandExecutor({ runner: t.ptyd, ops: null });
    await expect(exec({ target: 'runner', file: '/usr/bin/true', args: [], cwd: '/' })).rejects.toMatchObject(
      outdated,
    );
    await expect(t.ptyd.get().exec({ file: '/usr/bin/true', cwd: '/' })).rejects.toMatchObject(outdated);
    await expect(t.ptyd.get().spawn({ file: 'true', cwd: t.dir })).rejects.toMatchObject(outdated);
    await expect(t.ptyd.get().write(running.id, 'echo typed\r')).rejects.toMatchObject(outdated);
    const viewer = await t.ptyd.openViewer();
    await expect(viewer.write(running.id, 'x')).rejects.toMatchObject(outdated);
    viewer.close();
    expect(() => t.ptyd.assertCanStart()).toThrow(RUNNER_SECURITY_UPDATE);

    // The API says why, with a stable code: a terminal, and a run (refused before any worktree exists).
    const terminal = await t.app.inject({
      method: 'POST',
      url: '/api/terminals',
      payload: { kind: 'shell' },
      headers: authHeaders(cookie),
    });
    expect(terminal.statusCode).toBe(503);
    expect(terminal.json()).toMatchObject({ error: 'runner_outdated', message: RUNNER_SECURITY_UPDATE });
    const created = (
      await t.app.inject({
        method: 'POST',
        url: '/api/projects',
        payload: { name: 'Old', initGit: false },
        headers: authHeaders(cookie),
      })
    ).json() as { project: { id: string } };
    await expect(t.runs.enqueue({ projectId: created.project.id, prompt: 'x' })).rejects.toMatchObject(
      outdated,
    );
    expect(t.db.select().from(runs).all()).toEqual([]);

    const system = (await t.app.inject({ url: '/api/system', headers: authHeaders(cookie) })).json();
    expect(system.runnerOutdated).toBe(true);
    const deep = (await t.app.inject({ url: '/api/health/deep', headers: authHeaders(cookie) })).json();
    expect(deep.checks.runnerProtocol.ok).toBe(false);
    expect(deep.checks.runnerProtocol.detail).toContain('Security update required: update the runner image');

    // Reading and stopping are allowed.
    expect((await t.ptyd.get().list()).sessions.map((s) => s.id)).toContain(running.id);
    expect((await t.ptyd.get().snapshot(running.id)).data).toBeTypeOf('string');
    setCommandCanceller(ptydCommandCanceller({ runner: t.ptyd, ops: null }));
    expect(await cancelCommand('nothing')).toBe(false);
    await t.ptyd.get().remove(running.id);
    expect((await t.ptyd.get().list()).sessions).toHaveLength(0);
  });

  it('protocol 5: commands, terminals and typing work', async () => {
    version = 5;
    expect(t.ptyd.outdated).toBe(false);
    expect(() => t.ptyd.assertCanStart()).not.toThrow();
    const result = await ptydCommandExecutor({ runner: t.ptyd, ops: null })({
      target: 'runner',
      file: '/bin/echo',
      args: ['ok'],
      cwd: '/',
    });
    expect(result).toMatchObject({ exitCode: 0, stdout: 'ok\n' });
    const terminal = await t.app.inject({
      method: 'POST',
      url: '/api/terminals',
      payload: { kind: 'shell' },
      headers: authHeaders(cookie),
    });
    expect(terminal.statusCode).toBe(201);
    const id = (terminal.json() as { id: string }).id;
    await expect(t.ptyd.get().write(id, 'exit\r')).resolves.toBeDefined();
    await t.ptyd.get().remove(id);
    const system = (await t.app.inject({ url: '/api/system', headers: authHeaders(cookie) })).json();
    expect(system.runnerOutdated).toBe(false);
  });
});

/** An old runner's ptyd: answers `hello` with `version` and anything else with ok, and records every request. */
async function fakePtyd(socketPath: string, version: number) {
  const seen: { method: string; params: unknown }[] = [];
  const server = net.createServer((socket) => {
    let buffer = Buffer.alloc(0);
    socket.on('data', (chunk: Buffer) => {
      buffer = Buffer.concat([buffer, chunk]);
      while (buffer.length >= 4 && buffer.length >= 4 + buffer.readUInt32BE(0)) {
        const length = buffer.readUInt32BE(0);
        const request = JSON.parse(buffer.subarray(4, 4 + length).toString('utf8')) as {
          id: number;
          method: string;
          params: unknown;
        };
        buffer = buffer.subarray(4 + length);
        seen.push({ method: request.method, params: request.params });
        const result = request.method === 'hello' ? { protocolVersion: version } : {};
        const body = Buffer.from(JSON.stringify({ type: 'response', id: request.id, ok: true, result }));
        const header = Buffer.alloc(4);
        header.writeUInt32BE(body.length, 0);
        socket.write(Buffer.concat([header, body]));
      }
    });
    socket.on('error', () => undefined);
  });
  await new Promise<void>((resolve) => server.listen(socketPath, resolve));
  return {
    seen,
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
}

describe('a terminal viewer (M-A)', () => {
  it('is refused while the bridge is not connected, and never types into a runner that says it is old', async () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'old-ptyd-'));
    const socketPath = path.join(dir, 'ptyd.sock');
    const old = await fakePtyd(socketPath, 3);
    const bridge = new PtydBridge(socketPath);
    try {
      // Not connected yet (as while it reconnects): no viewer at all, though the old ptyd is reachable.
      await expect(bridge.openViewer()).rejects.toMatchObject({ statusCode: 503, code: 'ptyd_unavailable' });
      bridge.start();
      await bridge.waitUntilConnected();
      expect(bridge.outdated).toBe(true);
      const viewer = await bridge.openViewer();
      await expect(viewer.write('s1', 'secret typed\r')).rejects.toMatchObject(outdated);
      await expect(viewer.hello()).resolves.toEqual({ protocolVersion: 3 });
      viewer.close();
      expect(old.seen.map((r) => r.method)).not.toContain('write');
    } finally {
      bridge.stop();
      await old.close();
      rmTemp(dir);
    }
  });
});

describe('a current runner that does not say it is secured', () => {
  let u: TestApp;
  let ptydServer: PtydServer;
  let ucookie: string;
  /** `secured`: what the runner's `hello` says (a test ptyd runs as the test's user: false). */
  async function startWith(secured?: boolean) {
    if (secured !== undefined) {
      const hello = PtydClient.prototype.hello;
      vi.spyOn(PtydClient.prototype, 'hello').mockImplementation(async function (this: PtydClient) {
        return { ...(await hello.call(this)), secured, confines: true };
      });
    }
    u = await createTestApp({ requireSecuredRunner: true });
    ptydServer = new PtydServer({ socketPath: u.config.ptydSocket });
    await ptydServer.listen();
    u.ptyd.start();
    await u.ptyd.waitUntilConnected();
    ucookie = await setupAndLogin(u.app);
  }
  afterEach(async () => {
    vi.restoreAllMocks();
    await ptydServer.close();
    await u.close();
  });

  const notSecured = { statusCode: 503, code: 'runner_not_secured', message: RUNNER_NOT_SECURED };

  it('gets nothing started or typed, and says so', async () => {
    await startWith();
    // A session that was running before (started on its own connection, as before the check).
    const own = await PtydClient.connect(u.config.ptydSocket);
    const running = (await own.spawn({ file: 'sleep', args: ['60'], cwd: u.dir })).id;
    own.close();
    expect(u.ptyd.protocolVersion).toBe(PTYD_PROTOCOL_VERSION);
    expect(u.ptyd.secured).toBe(false);
    expect(u.ptyd.unsecured).toBe(true);
    await expect(
      ptydCommandExecutor({ runner: u.ptyd, ops: null })({
        target: 'runner',
        file: '/bin/echo',
        args: ['x'],
        cwd: '/',
      }),
    ).rejects.toMatchObject(notSecured);
    await expect(u.ptyd.get().spawn({ file: 'true', cwd: u.dir })).rejects.toMatchObject(notSecured);
    await expect(u.ptyd.get().write(running, 'x')).rejects.toMatchObject(notSecured);
    const viewer = await u.ptyd.openViewer();
    await expect(viewer.write(running, 'x')).rejects.toMatchObject(notSecured);
    viewer.close();
    expect(() => u.ptyd.assertCanStart()).toThrow(RUNNER_NOT_SECURED);
    const terminal = await u.app.inject({
      method: 'POST',
      url: '/api/terminals',
      payload: { kind: 'shell' },
      headers: authHeaders(ucookie),
    });
    expect(terminal.statusCode).toBe(503);
    expect(terminal.json()).toMatchObject({ error: 'runner_not_secured', message: RUNNER_NOT_SECURED });
    const system = (await u.app.inject({ url: '/api/system', headers: authHeaders(ucookie) })).json();
    expect(system).toMatchObject({ runnerNotSecured: true, runnerOutdated: false });
    expect(system).not.toHaveProperty('runnerStarting');
    const deep = (await u.app.inject({ url: '/api/health/deep', headers: authHeaders(ucookie) })).json();
    expect(deep.checks.runnerSecured).toMatchObject({ ok: false, detail: RUNNER_NOT_SECURED });
    // Watching and stopping still work.
    expect((await u.ptyd.get().list()).sessions.map((s) => s.id)).toContain(running);
    await u.ptyd.get().remove(running);
  });

  it('works once it says it is secured, with nothing shown', async () => {
    await startWith(true);
    expect(u.ptyd.unsecured).toBe(false);
    expect(
      await ptydCommandExecutor({ runner: u.ptyd, ops: null })({
        target: 'runner',
        file: '/bin/echo',
        args: ['ok'],
        cwd: '/',
      }),
    ).toMatchObject({ exitCode: 0 });
    const system = (await u.app.inject({ url: '/api/system', headers: authHeaders(ucookie) })).json();
    expect(system).toMatchObject({ runnerNotSecured: false, runnerProblem: null });
    const deep = (await u.app.inject({ url: '/api/health/deep', headers: authHeaders(ucookie) })).json();
    expect(deep.checks.runnerSecured).toMatchObject({ ok: true });
  });

  it('a runner that does not say (absent `secured`) counts as not secured', async () => {
    const hello = PtydClient.prototype.hello;
    vi.spyOn(PtydClient.prototype, 'hello').mockImplementation(async function (this: PtydClient) {
      const { secured: _, ...rest } = await hello.call(this);
      return rest;
    });
    await startWith();
    expect(u.ptyd.unsecured).toBe(true);
  });
});

describe('a runner that stays unreachable', () => {
  it('gets a hint that is true for every cause once it has not answered for longer than a restart takes', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    const u = await createTestApp();
    let runner: PtydServer | undefined;
    try {
      u.ptyd.start();
      const health = async () => (await u.app.inject({ url: '/api/health' })).json();
      // A restart's few seconds: nothing to explain yet.
      expect(u.ptyd.startProblem).toBeNull();
      expect(await health()).not.toHaveProperty('runnerProblem');
      vi.setSystemTime(Date.now() + NOT_ANSWERING_AFTER_MS - 100);
      expect(u.ptyd.startProblem).toBeNull();
      vi.setSystemTime(Date.now() + 200);
      expect(u.ptyd.startProblem).toBe('not_answering');
      expect(await health()).toMatchObject({
        status: 'ok',
        runnerProblem: 'not_answering',
        runnerMessage: RUNNER_NOT_ANSWERING,
      });
      expect(RUNNER_NOT_ANSWERING).toContain('docker compose logs runner');
      expect(RUNNER_NOT_ANSWERING).toContain('`user:`');
      const ucookie = await setupAndLogin(u.app);
      const deep = (await u.app.inject({ url: '/api/health/deep', headers: authHeaders(ucookie) })).json();
      expect(deep.checks.runner.detail).toContain(RUNNER_NOT_ANSWERING);
      const system = (await u.app.inject({ url: '/api/system', headers: authHeaders(ucookie) })).json();
      expect(system.runnerProblem).toBe('not_answering');

      // The runner comes up: the hint goes.
      runner = new PtydServer({ socketPath: u.config.ptydSocket });
      await runner.listen();
      await u.ptyd.waitUntilConnected(10_000);
      expect(u.ptyd.startProblem).toBeNull();
      expect(await health()).not.toHaveProperty('runnerProblem');
    } finally {
      vi.useRealTimers();
      await runner?.close();
      await u.close();
    }
  }, 20_000);
});
