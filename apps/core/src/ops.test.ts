import { mkdtempSync, readdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import Database from 'better-sqlite3';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { backupDatabase } from './backup.js';
import { openDb } from './db/index.js';
import { quotaWindows } from './db/schema.js';
import { PtydClient } from '@emberline/ptyd/client';
import { PtydServer } from '@emberline/ptyd/server';
import { PTYD_MIN_PROTOCOL_VERSION, PTYD_PROTOCOL_VERSION } from '@emberline/protocol';
import { authHeaders, createTestApp, setupAndLogin, type TestApp } from './test-utils.js';
import { rmTemp } from './test-rm.js';

let t: TestApp | undefined;
afterEach(async () => {
  vi.restoreAllMocks();
  await t?.close();
  t = undefined;
  delete process.env.EMBERLINE_METRICS_TOKEN;
});

describe('ops endpoints', () => {
  it('reports a deep health check (degraded while the runner is down)', async () => {
    t = await createTestApp();
    const headers = authHeaders(await setupAndLogin(t.app));
    const res = await t.app.inject({ url: '/api/health/deep', headers });
    expect(res.statusCode).toBe(503);
    const body = res.json();
    expect(body.status).toBe('degraded');
    expect(body.checks.database.ok).toBe(true);
    expect(body.checks.runner.ok).toBe(false);
    expect(Object.keys(body.checks)).toEqual(
      expect.arrayContaining([
        'database',
        'runner',
        'runnerProtocol',
        'workspaces',
        'diskData',
        'diskWorkspaces',
      ]),
    );
  });

  describe('runner protocol skew', () => {
    let server: PtydServer | undefined;
    afterEach(async () => {
      await server?.close();
      server = undefined;
    });

    /**
     * Core connected to a runner that answers `hello` with `version`, on a host whose Yama setting is
     * `yama` (the file's content; none: no Yama), that says it is secured unless `secured` is false.
     */
    async function withRunner(
      version: number,
      { yama = '1\n', secured = true }: { yama?: string | null; secured?: boolean } = {},
    ) {
      t = await createTestApp();
      const yamaFile = path.join(t.dir, 'ptrace_scope');
      if (yama !== null) writeFileSync(yamaFile, yama);
      server = new PtydServer({ socketPath: t.config.ptydSocket, ptraceScopeFile: yamaFile });
      await server.listen();
      t.ptyd.start();
      await t.ptyd.waitUntilConnected();
      Object.defineProperty(t.ptyd, 'protocolVersion', { get: () => version });
      Object.defineProperty(t.ptyd, 'secured', { get: () => secured });
      const cookie = await setupAndLogin(t.app);
      const headers = authHeaders(cookie);
      const deep = await t.app.inject({ url: '/api/health/deep', headers });
      const system = (await t.app.inject({ url: '/api/system', headers })).json();
      return { deep, system, headers };
    }

    async function closeRunner() {
      await server?.close();
      server = undefined;
      await t?.close();
      t = undefined;
    }

    it('a current runner is ok, with nothing to update', async () => {
      expect(PTYD_PROTOCOL_VERSION).toBe(10);
      expect(PTYD_MIN_PROTOCOL_VERSION).toBe(5);
      const { deep, system } = await withRunner(PTYD_PROTOCOL_VERSION);
      expect(deep.statusCode).toBe(200);
      expect(deep.json().checks.runnerProtocol).toMatchObject({ ok: true });
      expect(system).toMatchObject({ runnerOutdated: false, runnerUpdateAvailable: false });
      // The dev stack and the tests have no other user to start sessions as: no warning.
      expect(system).toMatchObject({ runnerCannotConfine: false });
      expect(deep.json().checks.runnerConfines).toMatchObject({ ok: true });
    });

    it('a protocol-5 runner works on, with an update to offer: it cannot keep agents inside their project', async () => {
      const { deep, system } = await withRunner(5);
      expect(deep.statusCode).toBe(200);
      expect(system).toMatchObject({ runnerOutdated: false, runnerUpdateAvailable: true });
    });

    it('a runner on a kernel without Landlock starts nothing until the person agrees', async () => {
      const hello = PtydClient.prototype.hello;
      vi.spyOn(PtydClient.prototype, 'hello').mockImplementation(async function (this: PtydClient) {
        return { ...(await hello.call(this)), secured: true, confines: false };
      });
      t = await createTestApp({ requireSecuredRunner: true });
      server = new PtydServer({ socketPath: t.config.ptydSocket });
      await server.listen();
      t.ptyd.start();
      await t.ptyd.waitUntilConnected();
      const system = async (cookie: string) =>
        (await t!.app.inject({ url: '/api/system', headers: authHeaders(cookie) })).json();
      const cookie = await setupAndLogin(t.app);
      const start = () => t!.ptyd.get().exec({ file: '/bin/true', cwd: '/' });
      const agree = (agreed: boolean) =>
        t!.app.inject({
          method: 'PUT',
          url: '/api/system/unseparated',
          headers: authHeaders(cookie),
          payload: { agreed },
        });
      expect(await system(cookie)).toMatchObject({ runnerCannotConfine: true, runnerUnseparated: false });
      await expect(start()).rejects.toMatchObject({ code: 'runner_not_separated' });
      await agree(true);
      expect(await system(cookie)).toMatchObject({ runnerCannotConfine: true, runnerUnseparated: true });
      expect((await start()).exitCode).toBe(0);
      await agree(false);
      await expect(start()).rejects.toMatchObject({ code: 'runner_not_separated' });
    });

    for (const version of [2, 3, 4])
      it(`a protocol-${version} runner needs a security update: degraded, and named so`, async () => {
        const { deep, system } = await withRunner(version);
        expect(deep.statusCode).toBe(503);
        expect(deep.json().checks.runnerProtocol.ok).toBe(false);
        expect(deep.json().checks.runnerProtocol.detail).toContain(
          'Security update required: update the runner image',
        );
        expect(system).toMatchObject({ runnerOutdated: true, runnerUpdateAvailable: false });
      });

    it('a runner below the minimum is outdated', async () => {
      const { deep, system } = await withRunner(1);
      expect(deep.statusCode).toBe(503);
      expect(deep.json().checks.runnerProtocol.ok).toBe(false);
      expect(system).toMatchObject({ runnerOutdated: true, runnerUpdateAvailable: false });
    });

    it("the host's Yama setting is information: with 0 agents can trace each other, nothing of Emberline's", async () => {
      for (const [yama, why] of [
        ['0\n', 'kernel.yama.ptrace_scope is 0'],
        [null, 'the host kernel has no Yama'],
      ] as const) {
        await closeRunner();
        const { deep, system } = await withRunner(5, { yama });
        // ptyd and core's own commands share neither the agents' user nor their pid namespace.
        expect(deep.statusCode).toBe(200);
        expect(deep.json().checks.runnerPtrace).toMatchObject({ ok: true });
        expect(deep.json().checks.runnerPtrace.detail).toContain(why);
        expect(deep.json().checks.runnerPtrace.detail).toContain('agents can trace each other');
        expect(deep.json().checks.runnerPtrace.detail).toContain(
          'set kernel.yama.ptrace_scope=1 on the Docker host',
        );
        // No banner on every page any more.
        expect(system).not.toHaveProperty('runnerPtraceUnrestricted');
      }
      for (const yama of ['1\n', '2\n', '3\n']) {
        await closeRunner();
        const { deep } = await withRunner(5, { yama });
        expect(deep.statusCode).toBe(200);
        expect(deep.json().checks.runnerPtrace).toEqual({
          ok: true,
          detail: `kernel.yama.ptrace_scope is ${yama.trim()}`,
        });
      }
    });

    it('a runner that does not report Yama (older) gets no warning: it is not known', async () => {
      const { deep, headers } = await withRunner(5);
      Object.defineProperty(t!.ptyd, 'ptraceScope', { get: () => undefined });
      const again = await t!.app.inject({ url: '/api/health/deep', headers });
      expect(deep.statusCode).toBe(200);
      expect(again.json().checks.runnerPtrace.ok).toBe(true);
      expect(again.json().checks.runnerPtrace.detail).toContain('does not report');
    });

    it("a current runner that does not say it is secured is degraded; an older one is the protocol check's", async () => {
      const current = await withRunner(5, { secured: false });
      // The dev stack allows it (EMBERLINE_ALLOW_UNSECURED_RUNNER), and says so.
      expect(current.deep.statusCode).toBe(200);
      expect(current.deep.json().checks.runnerSecured.detail).toContain('EMBERLINE_ALLOW_UNSECURED_RUNNER');
      // Everywhere else it is not secured: degraded, with what to do.
      t!.config.requireSecuredRunner = true;
      const required = await t!.app.inject({ url: '/api/health/deep', headers: current.headers });
      expect(required.statusCode).toBe(503);
      expect(required.json().checks.runnerSecured).toMatchObject({ ok: false });
      expect(required.json().checks.runnerSecured.detail).toContain('Runner not secured');
      await closeRunner();
      const older = await withRunner(3, { secured: false });
      // Refused anyway (runnerProtocol); the secured check does not count it twice.
      expect(older.deep.statusCode).toBe(503);
      expect(older.deep.json().checks.runnerSecured).toMatchObject({ ok: true });
      expect(older.deep.json().checks.runnerSecured.detail).toContain('runnerProtocol');
    });
  });

  it('serves Prometheus metrics only with the configured bearer token', async () => {
    t = await createTestApp();
    expect((await t.app.inject({ url: '/metrics' })).statusCode).toBe(404);

    process.env.EMBERLINE_METRICS_TOKEN = 'scrape-secret';
    expect((await t.app.inject({ url: '/metrics' })).statusCode).toBe(401);
    expect(
      (await t.app.inject({ url: '/metrics', headers: { authorization: 'Bearer wrong-secret' } })).statusCode,
    ).toBe(401);
    await t.app.inject({ url: '/api/health' });
    const res = await t.app.inject({ url: '/metrics', headers: { authorization: 'Bearer scrape-secret' } });
    expect(res.statusCode).toBe(200);
    expect(res.headers['content-type']).toContain('text/plain');
    expect(res.body).toContain('# TYPE emberline_up gauge');
    expect(res.body).toContain('emberline_runner_connected 0');
    expect(res.body).toMatch(/emberline_http_requests_total\{method="GET",status="2xx"\} \d+/);
    expect(res.body).toContain('emberline_quota_paused 0');
  });

  it('reports how many quota lanes are out of quota', async () => {
    t = await createTestApp();
    process.env.EMBERLINE_METRICS_TOKEN = 'scrape-secret';
    const resumeAt = new Date(Date.now() + 3_600_000);
    for (const agent of ['claude', 'antigravity']) {
      t.db
        .insert(quotaWindows)
        .values({ id: agent, agent, exhaustedAt: new Date(), resumeAt, source: 'hook' })
        .run();
    }
    const res = await t.app.inject({ url: '/metrics', headers: { authorization: 'Bearer scrape-secret' } });
    expect(res.body).toMatch(/# HELP emberline_quota_paused .*lanes out of quota/);
    expect(res.body).toContain('emberline_quota_paused 2');
  });
});

describe('backupDatabase', () => {
  it('writes consistent snapshots and keeps only the newest ones', () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'backup-'));
    try {
      const file = path.join(dir, 'emberline.db');
      openDb(file).close();
      const backups = path.join(dir, 'backups');
      for (let i = 0; i < 4; i++) backupDatabase(dir, 2, new Date(Date.UTC(2026, 9, 15, 10, 0, i)));
      expect(readdirSync(backups).sort()).toEqual([
        'emberline-20261015T100002Z.db',
        'emberline-20261015T100003Z.db',
      ]);
      const copy = new Database(path.join(backups, 'emberline-20261015T100003Z.db'), { readonly: true });
      expect(copy.prepare(`select count(*) as n from __drizzle_migrations`).get()).toMatchObject({
        n: expect.any(Number),
      });
      copy.close();
      // One that breaks off leaves nothing that looks like a backup.
      writeFileSync(file, 'no database at all, but long enough to be read as one'.repeat(20));
      expect(() => backupDatabase(dir, 2, new Date(Date.UTC(2026, 9, 15, 11)))).toThrow();
      expect(readdirSync(backups)).toHaveLength(2);
    } finally {
      rmTemp(dir);
    }
  });
});
