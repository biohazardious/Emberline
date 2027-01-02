import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { EventEmitter } from 'node:events';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';
import type { BackupsResponse } from '@emberline/protocol';
import Database from 'better-sqlite3';
import { eq } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AWAY_KEY } from './away/service.js';
import { Requests } from './assistant/requests.js';
import { applyPendingRestore, PENDING_FILE } from './backups/restore.js';
import { BackupService } from './backups/service.js';
import { getSetting, openDb, type OpenedDb, setSetting } from './db/index.js';
import {
  assistantRequests,
  deployments,
  deployServers,
  projects,
  runEvents,
  runs,
  scheduledJobs,
  sessions,
} from './db/schema.js';
import { DeployService } from './deploy/service.js';
import { PtydBridge } from './ptyd-bridge.js';
import { PENDING_PIPELINES_KEY } from './runs/attention.js';
import { installedSecretsKey, installSecretsKey } from './secrets/box.js';
import { rmTemp } from './test-rm.js';
import { startSshServer } from './test-ssh-server.js';
import { authHeaders, createTestApp, setupAndLogin, type TestApp } from './test-utils.js';
import { SecondPlace } from './backups/second-place.js';
import { SECOND_STEP_KEY } from './auth/second-step.js';
import { PREVIEW_PASSWORD_KEY } from './previews/password.js';
import { ACTIVE_CHAINS_KEY, AUTO_START_KEY, SIGN_IN_PAUSES_KEY } from './tickets/service.js';

let dir: string;
let live: OpenedDb;
let restart: ReturnType<typeof vi.fn<() => void>>;
let failed: ReturnType<typeof vi.fn<(message: string) => void>>;
let service: BackupService;

const serve = () =>
  new BackupService(live.db, new PtydBridge(path.join(dir, 'none.sock')), {
    dataDir: dir,
    workspacesDir: dir,
    timeZone: 'Europe/Istanbul',
    manualKeep: 2,
    restart,
    failed,
  });

beforeEach(() => {
  dir = mkdtempSync(path.join(tmpdir(), 'backups-'));
  live = openDb(path.join(dir, 'emberline.db'));
  restart = vi.fn<() => void>();
  failed = vi.fn<(message: string) => void>();
  service = serve();
});
afterEach(() => {
  vi.useRealTimers();
  live.close();
  rmTemp(dir);
});

const addProject = (id: string, more: Partial<typeof projects.$inferInsert> = {}) =>
  live.db
    .insert(projects)
    .values({ id, slug: id, name: id, path: `/workspaces/${id}`, createdAt: new Date(), ...more } as never)
    .run();
const addRun = (id: string, state: string, more: Partial<typeof runs.$inferInsert> = {}) =>
  live.db
    .insert(runs)
    .values({
      id,
      projectId: 'p',
      agent: 'claude',
      state,
      worktreePath: '/w',
      hookTokenHash: 'x',
      stateChangedAt: new Date(),
      createdAt: new Date(),
      ...more,
    })
    .run();
const projectIds = () =>
  live.db
    .select()
    .from(projects)
    .all()
    .map((p) => p.id);
/** What a restart does: close, swap in what was prepared, open again. */
const reopen = () => {
  live.close();
  const applied = applyPendingRestore(dir);
  live = openDb(path.join(dir, 'emberline.db'));
  service = serve();
  return applied;
};

describe('making backups', () => {
  it('copies the live database into one plain file and keeps the newest made by hand', async () => {
    addProject('p');
    for (let i = 0; i < 3; i++) await service.create();
    const { backups } = service.get();
    expect(backups.map((b) => b.kind)).toEqual(['manual', 'manual']);
    expect(new Set(readdirSync(path.join(dir, 'backups')))).toEqual(new Set(backups.map((b) => b.name)));
    const file = path.join(dir, 'backups', backups[0]!.name);
    expect(statSync(file).mode & 0o777).toBe(0o600);
    const copy = new Database(file, { readonly: true });
    expect(copy.pragma('journal_mode', { simple: true })).toBe('delete');
    expect(copy.prepare('select id from projects').all()).toEqual([{ id: 'p' }]);
    copy.close();
  });

  it('lists the snapshots from before an update, and no other file', () => {
    writeFileSync(path.join(dir, 'emberline.db.pre-migration-1766400000000.bak'), 'x');
    mkdirSync(path.join(dir, 'backups'));
    for (const name of ['notes.txt', 'emberline-20261340T100000Z.db', 'backup.partial']) {
      writeFileSync(path.join(dir, 'backups', name), 'x');
    }
    expect(service.get().backups).toEqual([
      {
        name: 'emberline.db.pre-migration-1766400000000.bak',
        kind: 'before_update',
        createdAt: new Date(1766400000000).toISOString(),
        sizeBytes: 1,
      },
    ]);
  });

  it('deletes only a backup, never another file of the data folder', async () => {
    await service.create();
    await expect(service.remove('../emberline.db')).rejects.toMatchObject({ statusCode: 404 });
    await expect(service.remove('emberline.db')).rejects.toMatchObject({ statusCode: 404 });
    expect((await service.remove(service.get().backups[0]!.name)).backups).toEqual([]);
  });
});

describe('the schedule', () => {
  const at = (iso: string) => new Date(iso);

  it("is off at first, then due at the chosen time in the server's zone", () => {
    expect(service.get()).toMatchObject({ schedule: { every: 'off' }, nextAt: null });
    const day = service.updateSchedule({ every: 'day', time: '03:00' }, at('2026-12-22T10:00:00Z'));
    expect(day.nextAt).toBe('2026-12-23T00:00:00.000Z');
    const week = service.updateSchedule({ every: 'week', weekday: 0 }, at('2026-12-22T10:00:00Z'));
    expect(week.nextAt).toBe('2026-12-27T00:00:00.000Z');
    expect(() => service.updateSchedule({ time: '25:00' })).toThrow();
  });

  it('makes a missed one once, and deletes only scheduled backups beyond the number kept', async () => {
    await service.create();
    service.updateSchedule({ every: 'day', time: '03:00', keep: 1 }, at('2026-12-20T10:00:00Z'));
    await service.tick(at('2026-12-20T12:00:00Z'));
    expect(service.get().backups).toHaveLength(1);
    await service.tick(at('2026-12-22T12:00:00Z'));
    await service.tick(at('2026-12-22T12:01:00Z'));
    expect(service.get().nextAt).toBe('2026-12-23T00:00:00.000Z');
    await service.tick(at('2026-12-23T00:00:30Z'));
    expect(
      service
        .get()
        .backups.map((b) => b.kind)
        .sort(),
    ).toEqual(['manual', 'scheduled']);
  });

  it('says why the last one failed until one succeeds', async () => {
    service.updateSchedule({ every: 'day' }, at('2026-12-20T10:00:00Z'));
    const inTheWay = path.join(dir, 'backups', 'backup.partial');
    mkdirSync(path.join(inTheWay, 'x'), { recursive: true });
    await service.tick(at('2026-12-22T12:00:00Z'));
    expect(service.get().lastError?.message).toMatch(/^Could not make the backup: /);
    expect(failed.mock.calls).toEqual([[service.get().lastError!.message]]);
    rmTemp(inTheWay);
    await service.tick(at('2026-12-23T12:00:00Z'));
    expect(service.get().lastError).toBeNull();
    expect(failed).toHaveBeenCalledOnce();
  });
});

describe('restoring', () => {
  it('restarts also when the runner goes away while it closes the finished agents', async () => {
    addProject('p');
    addRun('r1', 'ended', { ptydSessionId: 's1', endedAt: new Date() });
    await service.create();
    const gone = {
      status: 'connected',
      get: () => {
        throw new Error('the runner (ptyd) is not reachable');
      },
    } as unknown as PtydBridge;
    const other = new BackupService(live.db, gone, {
      dataDir: dir,
      workspacesDir: dir,
      timeZone: 'UTC',
      manualKeep: 2,
      restart,
    });
    await other.restore(other.get().backups[0]!.name);
    expect(restart).toHaveBeenCalledOnce();
  });

  it('brings the backup back at the next start, after a backup of the state before it', async () => {
    addProject('old');
    await service.create();
    const [backup] = service.get().backups;
    addProject('new');
    const { at } = await service.restore(backup!.name);
    expect(restart).toHaveBeenCalledOnce();
    // Nothing changes until core starts again.
    expect(projectIds()).toEqual(['old', 'new']);
    await expect(service.create()).rejects.toMatchObject({ code: 'backup_busy' });

    expect(reopen()).toBe(true);
    expect(projectIds()).toEqual(['old']);
    const after = service.get();
    expect(after.lastRestore).toEqual({ at, backupCreatedAt: backup!.createdAt });
    const before = after.backups.find((b) => b.kind === 'before_restore')!;
    await service.restore(before.name);
    reopen();
    expect(projectIds()).toEqual(['old', 'new']);
    expect(applyPendingRestore(dir)).toBe(false);
  });

  it('brings the files of the assistant back with the state before it', async () => {
    const chats = path.join(dir, 'assistant-files');
    const add = (id: string, text: string) => {
      mkdirSync(path.join(chats, id), { recursive: true });
      writeFileSync(path.join(chats, id, '1.original'), text);
    };
    const read = (id: string) => readFileSync(path.join(chats, id, '1.original'), 'utf8');
    add('1', 'old');
    await service.create();
    const [backup] = service.get().backups;
    add('2', 'since');
    await service.restore(backup!.name);
    reopen();
    // Its messages are not there any more, so core removes their files, and new ones take their numbers.
    rmTemp(path.join(chats, '2'));
    add('2', 'another');
    add('3', 'later');
    const before = service.get().backups.find((b) => b.kind === 'before_restore')!;
    await service.restore(before.name);
    reopen();
    expect([read('1'), read('2')]).toEqual(['old', 'since']);
    expect(existsSync(path.join(chats, '3'))).toBe(false);
    for (const { name } of service.get().backups) await service.remove(name);
    expect(readdirSync(path.join(dir, 'backups'))).toEqual([]);
  });

  it('brings back what was there before an update, and leaves the files of the assistant alone', async () => {
    addProject('old');
    const name = 'emberline.db.pre-migration-1766400000000.bak';
    live.db.$client.exec(`VACUUM INTO '${path.join(dir, name)}'`);
    addProject('new');
    const chat = path.join(dir, 'assistant-files', '1', '1.original');
    mkdirSync(path.dirname(chat), { recursive: true });
    writeFileSync(chat, 'hello');
    await service.restore(name);
    expect(reopen()).toBe(true);
    expect(projectIds()).toEqual(['old']);
    expect(readFileSync(chat, 'utf8')).toBe('hello');
    // Still there for another try, until it is deleted.
    expect(service.get().backups.map((b) => b.name)).toContain(name);
    await service.remove(name);
    expect(existsSync(path.join(dir, name))).toBe(false);
  });

  it('waits until nothing is being deployed, and lets no deploy begin', async () => {
    addProject('p');
    await service.create();
    const [backup] = service.get().backups;
    live.db
      .insert(deployments)
      .values({
        projectId: 'p',
        job: 'd-1',
        serverName: 'Home',
        folder: '/srv',
        commit: 'a'.repeat(40),
        subject: 'x',
        state: 'running',
        createdAt: new Date(),
      })
      .run();
    await expect(service.restore(backup!.name)).rejects.toMatchObject({ code: 'deploy_busy' });
    service.assertNotRestoring();
    live.db.update(deployments).set({ state: 'live' }).run();
    await service.restore(backup!.name);
    expect(() => service.assertNotRestoring()).toThrow('being restored');
  });

  it('keeps the password, the sign-ins and the schedule of today', async () => {
    const signIn = (id: string) =>
      live.db
        .insert(sessions)
        .values({ id, createdAt: new Date(), expiresAt: new Date(Date.now() + 60_000) } as never)
        .run();
    setSetting(live.db, 'auth.passwordHash', 'old password');
    signIn('revoked since');
    setSetting(live.db, AWAY_KEY, { activeAt: 1, away: null });
    await service.create();
    setSetting(live.db, 'auth.passwordHash', 'new password');
    live.db.delete(sessions).run();
    signIn('today');
    setSetting(live.db, AWAY_KEY, { activeAt: 2, away: null });
    service.updateSchedule({ every: 'day' });
    // Both turned on since the backup.
    setSetting(live.db, SECOND_STEP_KEY, { secret: 'today' });
    setSetting(live.db, PREVIEW_PASSWORD_KEY, { salt: 's', key: 'k' });
    await service.restore(service.get().backups[0]!.name);
    reopen();
    expect(getSetting(live.db, SECOND_STEP_KEY)).toEqual({ secret: 'today' });
    expect(getSetting(live.db, PREVIEW_PASSWORD_KEY)).toEqual({ salt: 's', key: 'k' });
    expect(getSetting(live.db, 'auth.passwordHash')).toBe('new password');
    expect(live.db.select().from(sessions).all()).toMatchObject([{ id: 'today' }]);
    expect(service.get().schedule.every).toBe('day');
    expect(getSetting(live.db, AWAY_KEY)).toEqual({ activeAt: 2, away: null });
  });

  it('keeps the server of the second place, as it is now', async () => {
    const server = { id: 'nas', name: 'NAS', host: 'nas', port: 22, user: 'me', publicKey: 'p' };
    const add = (row: object) =>
      live.db
        .insert(deployServers)
        .values({ ...server, privateKey: 'old key', createdAt: new Date(), ...row } as never)
        .run();
    add({ id: 'other', name: 'Other' });
    await service.create();
    add({});
    const second = { place: { kind: 'server', serverId: 'nas', folder: '/b' }, copied: [], lastAt: null };
    setSetting(live.db, 'backups.second', { ...second, lastError: null });
    await service.restore(service.get().backups.at(-1)!.name);
    reopen();
    const servers = live.db.select().from(deployServers).all();
    expect(servers.map((s) => s.id).sort()).toEqual(['nas', 'other']);

    // One that the backup has too comes with the key it has today.
    await service.create();
    const [newest] = service.get().backups;
    live.db
      .update(deployServers)
      .set({ privateKey: 'new key', hostKey: 'h' })
      .where(eq(deployServers.id, 'nas'))
      .run();
    await service.restore(newest!.name);
    reopen();
    expect(live.db.select().from(deployServers).where(eq(deployServers.id, 'nas')).get()).toMatchObject({
      privateKey: 'new key',
      hostKey: 'h',
    });
  });

  it('starts nothing that was under way when the backup was made', async () => {
    addProject('p');
    addRun('queued', 'queued');
    addRun('working', 'working', { ptydSessionId: 's' });
    addRun('limited', 'rate_limited', { endedAt: new Date() });
    addRun('finished', 'done', { endedAt: new Date() });
    setSetting(live.db, ACTIVE_CHAINS_KEY, ['p']);
    setSetting(live.db, AUTO_START_KEY, ['p']);
    setSetting(live.db, SIGN_IN_PAUSES_KEY, { p: { signIn: 'claude:login', at: 1, runId: 'finished' } });
    setSetting(live.db, PENDING_PIPELINES_KEY, { finished: { finalizing: true } });
    live.db
      .insert(scheduledJobs)
      .values({
        id: 'j',
        projectId: 'p',
        name: 'nightly',
        cronExpr: '0 2 * * *',
        prompt: 'x',
        nextRunAt: new Date('2026-01-01T00:00:00Z'),
        createdAt: new Date(),
      } as never)
      .run();
    await service.create();
    live.db.update(runs).set({ state: 'done', endedAt: new Date(), ptydSessionId: null }).run();
    setSetting(live.db, PENDING_PIPELINES_KEY, {});
    await service.restore(service.get().backups[0]!.name);
    reopen();
    const states = live.db.select().from(runs).all();
    expect(Object.fromEntries(states.map((r) => [r.id, r.state]))).toEqual({
      queued: 'failed',
      working: 'failed',
      limited: 'failed',
      finished: 'done',
    });
    for (const run of states.filter((r) => r.state === 'failed')) {
      expect(run).toMatchObject({
        cancelledAt: expect.any(Date),
        endedAt: expect.any(Date),
        ptydSessionId: null,
      });
    }
    expect(live.db.select().from(runEvents).where(eq(runEvents.runId, 'queued')).all().at(-1)).toMatchObject({
      type: 'cancelled',
      payload: { reason: 'backup_restored' },
    });
    expect(getSetting(live.db, ACTIVE_CHAINS_KEY)).toEqual([]);
    expect(getSetting(live.db, AUTO_START_KEY)).toEqual([]);
    expect(getSetting(live.db, SIGN_IN_PAUSES_KEY)).toEqual({});
    expect(getSetting(live.db, PENDING_PIPELINES_KEY)).toEqual({});
    expect(live.db.select().from(scheduledJobs).get()!.nextRunAt.getTime()).toBeGreaterThan(Date.now());
  });

  it('goes on with no request and no deploy that was under way when the backup was made', async () => {
    addProject('p');
    const request = (ticketId: string, state: 'open' | 'done') => ({
      projectId: 'p',
      ticketIds: [ticketId],
      merge: true,
      pushTo: { url: 'https://git.example/p.git', branch: 'main' },
      state,
      told: {},
      createdAt: new Date(),
    });
    live.db
      .insert(assistantRequests)
      .values([request('waiting', 'open'), request('finished', 'done')])
      .run();
    const deploy = (job: string, state: 'sending' | 'running' | 'live') => ({
      projectId: 'p',
      job,
      serverName: 'Home',
      folder: '/srv/p',
      commit: 'c',
      subject: 's',
      state,
      createdAt: new Date(),
    });
    live.db
      .insert(deployments)
      .values([deploy('sent', 'sending'), deploy('begun', 'running'), deploy('over', 'live')])
      .run();
    await service.create();
    live.db.update(deployments).set({ state: 'live' }).run();
    await service.restore(service.get().backups[0]!.name);
    reopen();

    const startWhenDue = vi.fn(() => Promise.resolve(null));
    const requests = new Requests({
      db: live.db,
      tickets: Object.assign(new EventEmitter(), {
        get: (id: string) => ({ id, status: 'ready', blockedBy: [] }),
        startWhenDue,
      }),
      runs: Object.assign(new EventEmitter(), { latestRunForTicket: () => undefined }),
      runnerReady: () => true,
      changed: () => undefined,
      settleMs: 1,
    } as never);
    requests.start();
    await new Promise((resolve) => setTimeout(resolve, 50));
    requests.stop();
    expect(startWhenDue).not.toHaveBeenCalled();
    const states = (rows: { state: string }[]) => rows.map((row) => row.state);
    expect(states(live.db.select().from(assistantRequests).all())).toEqual(['stopped', 'done']);
    const deploys = live.db.select().from(deployments).all();
    expect(states(deploys)).toEqual(['failed', 'failed', 'live']);
    expect(deploys[1]).toMatchObject({ left: 'unknown', phase: null, finishedAt: expect.any(Date) });
  });

  it("does not bring back a job's web address that was renewed or switched off since", async () => {
    addProject('p');
    const job = (id: string, hookSecretHash: string | null) => ({
      id,
      projectId: 'p',
      name: id,
      cronExpr: '0 2 * * *',
      prompt: 'x',
      nextRunAt: new Date(Date.now() + 60_000),
      createdAt: new Date(),
      hookSecretHash,
    });
    const jobs = ['kept', 'renewed', 'off', 'deleted'].map((id) => job(id, `${id} then`));
    live.db.insert(scheduledJobs).values(jobs).run();
    await service.create();
    const now = (id: string, hookSecretHash: string | null) =>
      live.db.update(scheduledJobs).set({ hookSecretHash }).where(eq(scheduledJobs.id, id)).run();
    now('renewed', 'renewed now');
    now('off', null);
    live.db.delete(scheduledJobs).where(eq(scheduledJobs.id, 'deleted')).run();
    await service.restore(service.get().backups[0]!.name);
    reopen();
    const hashes = live.db.select().from(scheduledJobs).all();
    expect(Object.fromEntries(hashes.map((j) => [j.id, j.hookSecretHash]))).toEqual({
      kept: 'kept then',
      renewed: null,
      off: null,
      deleted: null,
    });
  });

  it('waits until no task is worked on', async () => {
    addProject('p');
    await service.create();
    const [backup] = service.get().backups;
    addRun('r', 'working', { ptydSessionId: 's' });
    expect(service.get().activeRuns).toBe(1);
    await expect(service.restore(backup!.name)).rejects.toMatchObject({ code: 'runs_active' });
    live.db.update(runs).set({ state: 'done', endedAt: new Date() }).run();
    // Its merge still goes on.
    setSetting(live.db, PENDING_PIPELINES_KEY, { r: { finalizing: true } });
    await expect(service.restore(backup!.name)).rejects.toMatchObject({ code: 'runs_active' });
    expect(restart).not.toHaveBeenCalled();
  });

  it('refuses what it cannot restore, leaves no trace and works again afterwards', async () => {
    await service.create();
    const [good] = service.get().backups;
    const folder = path.join(dir, 'backups');
    writeFileSync(path.join(folder, 'emberline-20200101T000000Z.db'), 'not a database'.repeat(100));
    const newer = path.join(folder, 'emberline-20200102T000000Z.db');
    copyFileSync(path.join(folder, good!.name), newer);
    const sqlite = new Database(newer);
    sqlite.prepare('insert into __drizzle_migrations (hash, created_at) values (?, ?)').run('x', 9e12);
    sqlite.close();
    new Database(path.join(folder, 'emberline-20200103T000000Z.db')).exec('create table t (a)').close();
    // The way back from an earlier restore: refused ones must not push it out.
    const wayBack = [1, 2, 3].map((n) => `emberline-2020020${n}T000000Z.before-restore.db`);
    for (const name of wayBack) copyFileSync(path.join(folder, good!.name), path.join(folder, name));

    for (const [name, code] of [
      ['emberline-20200101T000000Z.db', 'backup_damaged'],
      ['emberline-20200102T000000Z.db', 'backup_newer'],
      ['emberline-20200103T000000Z.db', 'backup_damaged'],
    ]) {
      await expect(service.restore(name!), name).rejects.toMatchObject({ code });
    }
    expect(existsSync(path.join(dir, PENDING_FILE))).toBe(false);
    expect(readdirSync(dir)).not.toContain('restore-staging');
    expect(readdirSync(folder).filter((name) => name.includes('before-restore'))).toEqual(wayBack);
    expect(restart).not.toHaveBeenCalled();
    await service.restore(good!.name);
    expect(restart).toHaveBeenCalledOnce();
  });

  it('refuses a backup whose secrets another key sealed', async () => {
    setSetting(live.db, 'updates.config', { githubToken: 'ghp_x' });
    await service.create();
    const key = installedSecretsKey();
    try {
      installSecretsKey(randomBytes(32));
      await expect(service.restore(service.get().backups[0]!.name)).rejects.toMatchObject({
        code: 'backup_other_key',
      });
    } finally {
      installSecretsKey(key);
    }
  });

  it('drops the write-ahead log of the replaced database', () => {
    writeFileSync(path.join(dir, PENDING_FILE), 'restored');
    writeFileSync(path.join(dir, 'emberline.db-wal'), 'old');
    expect(applyPendingRestore(dir)).toBe(true);
    expect(existsSync(path.join(dir, 'emberline.db-wal'))).toBe(false);
    live.close();
    rmTemp(path.join(dir, 'emberline.db'));
    live = openDb(path.join(dir, 'emberline.db'));
  });
});

describe('a new install', () => {
  it('backs up every night, and one with projects keeps what it did', () => {
    service.start(new Date('2026-12-22T10:00:00Z'));
    service.stop();
    expect(service.get()).toMatchObject({ schedule: { every: 'day' }, nextAt: '2026-12-23T00:00:00.000Z' });
    service.updateSchedule({ every: 'off' });
    service.start();
    service.stop();
    expect(service.get().schedule.every).toBe('off');
  });

  it('is not one that has projects already', () => {
    addProject('p');
    service.start();
    service.stop();
    expect(service.get()).toMatchObject({ schedule: { every: 'off' }, nextAt: null });
  });
});

describe('the second place', () => {
  let place: string;
  const copied = () => vi.waitFor(() => expect(service.get().second.copying).toBe(false), 10_000);
  const names = () => readdirSync(place).sort();
  beforeEach(() => {
    place = mkdtempSync(path.join(tmpdir(), 'second-'));
  });
  afterEach(() => rmTemp(place));

  it('gets what is there already and every new backup, and loses only the copies made there', async () => {
    writeFileSync(path.join(place, 'emberline-20200101T000000Z.db'), 'of another Emberline');
    await service.create();
    await service.setSecondPlace({ place: { kind: 'folder', path: `${place}/` } });
    await copied();
    const [first] = service.get().backups;
    expect(names()).toEqual(['emberline-20200101T000000Z.db', first!.name]);
    expect(readFileSync(path.join(place, first!.name))).toEqual(
      readFileSync(path.join(dir, 'backups', first!.name)),
    );
    await service.create();
    await copied();
    await service.create();
    await copied();
    const kept = service.get().backups.map((b) => b.name);
    expect(names()).toEqual(['emberline-20200101T000000Z.db', ...kept].sort());
    expect(service.get().second).toMatchObject({ copies: 2, lastError: null });
  });

  it('is refused when it is of no use', async () => {
    const to = (folder: string) => service.setSecondPlace({ place: { kind: 'folder', path: folder } });
    await expect(to(path.join(dir, 'backups'))).rejects.toThrow(/own data/);
    await expect(to(path.join(place, 'missing'))).rejects.toThrow(/cannot see this folder/);
    await expect(to('backups')).rejects.toThrow(/full path/);
    expect(service.get().second.place).toBeNull();
  });

  it('that went away is told once, and gets what it missed when it is back', async () => {
    await service.setSecondPlace({ place: { kind: 'folder', path: place } });
    service.updateSchedule({ every: 'day', time: '03:00' }, new Date('2026-12-20T10:00:00Z'));
    rmTemp(place);
    await service.tick(new Date('2026-12-21T12:00:00Z'));
    await copied();
    await service.tick(new Date('2026-12-22T12:00:00Z'));
    await copied();
    expect(service.get().lastError).toBeNull();
    expect(service.get().second.lastError?.message).toMatch(/is not connected now/);
    expect(failed.mock.calls).toEqual([[expect.stringMatching(/is not connected now/), true]]);
    mkdirSync(place);
    await service.tick(new Date('2026-12-23T12:00:00Z'));
    await copied();
    expect(names()).toHaveLength(3);
    expect(service.get().second.lastError).toBeNull();
  });

  it('that failed first for a backup made by hand is told at the next scheduled one', async () => {
    await service.setSecondPlace({ place: { kind: 'folder', path: place } });
    service.updateSchedule({ every: 'day', time: '03:00' }, new Date('2026-12-20T10:00:00Z'));
    await copied();
    rmTemp(place);
    await service.create();
    await copied();
    expect(service.get().second.lastError).not.toBeNull();
    expect(failed).not.toHaveBeenCalled();
    for (const day of ['21', '22']) {
      await service.tick(new Date(`2026-12-${day}T12:00:00Z`));
      await copied();
    }
    expect(failed.mock.calls).toEqual([[expect.stringMatching(/is not connected now/), true]]);
    mkdirSync(place);
  });

  it('gets again what somebody deleted there', async () => {
    const repo = path.join(dir, 'shop');
    mkdirSync(repo);
    execFileSync('git', ['init', '-q', '-b', 'main'], { cwd: repo });
    execFileSync(
      'git',
      ['-c', 'user.name=T', '-c', 'user.email=t@example.com', 'commit', '-q', '--allow-empty', '-m', 'one'],
      { cwd: repo },
    );
    addProject('shop', { path: repo });
    await service.create();
    await service.setSecondPlace({ place: { kind: 'folder', path: place } });
    await copied();
    const before = names();
    expect(before).toHaveLength(2);
    for (const name of before) rmSync(path.join(place, name));
    await service.create();
    await copied();
    expect(names()).toEqual(expect.arrayContaining(before));
    expect(names()).toHaveLength(3);
    expect(service.get().second).toMatchObject({ copies: 2, codeCopies: 1, lastError: null });
  });

  it('gets the next backup also when one round could not even begin', async () => {
    await service.setSecondPlace({ place: { kind: 'folder', path: place } });
    await copied();
    const second = new SecondPlace(live.db, dir, dir);
    const broken = second.copy(
      () => {
        throw new Error('the list could not be read');
      },
      () => ({ manual: 2 }),
    );
    expect(await broken).toBe('the list could not be read');
    expect(
      await second.copy(
        () => [],
        () => ({ manual: 2 }),
      ),
    ).toBeNull();
    expect(second.get().copying).toBe(false);
  });

  it('gets the code of the projects too, anew only when it changed', async () => {
    const repo = path.join(dir, 'shop');
    const git = (...args: string[]) =>
      execFileSync('git', ['-c', 'user.name=T', '-c', 'user.email=t@example.com', ...args], {
        cwd: repo,
        encoding: 'utf8',
      });
    mkdirSync(repo);
    git('init', '-q', '-b', 'main');
    git('commit', '-q', '--allow-empty', '-m', 'one');
    addProject('shop', { path: repo });
    addProject('gone', { path: path.join(dir, 'gone') });
    addProject('elsewhere', { path: path.join(dir, 'elsewhere'), repoUrl: 'https://example.com/a.git' });
    expect(service.get().second).toMatchObject({ code: false, onlyHere: ['shop', 'gone'] });

    await service.setSecondPlace({ place: { kind: 'folder', path: place } });
    await copied();
    expect(service.get().second).toMatchObject({
      code: true,
      codeCopies: 1,
      onlyHere: ['gone'],
      lastError: null,
    });
    const [bundle] = names();
    expect(bundle).toMatch(/^emberline-code-shop-[0-9a-f]{8}\.bundle$/);
    expect(existsSync(path.join(repo, '.git', 'emberline-backup.bundle'))).toBe(false);
    const made = statSync(path.join(place, bundle!)).mtimeMs;
    await service.create();
    await copied();
    expect(statSync(path.join(place, bundle!)).mtimeMs).toBe(made);

    git('commit', '-q', '--allow-empty', '-m', 'two');
    git('tag', 'v1');
    await service.create();
    await copied();
    const back = path.join(dir, 'back');
    execFileSync('git', ['clone', '-q', path.join(place, bundle!), back], { stdio: 'pipe' });
    expect(execFileSync('git', ['log', '--format=%s %D'], { cwd: back, encoding: 'utf8' })).toMatch(
      /^two .*tag: v1.*\none/,
    );
  });

  const bring = async (name: string, as?: string) => {
    await service.code.start(name, as ? { name: as, slug: as.toLowerCase() } : null);
    await vi.waitFor(async () => expect((await service.code.list()).working).toBeNull(), 10_000);
    return (await service.code.list()).last;
  };
  /** A project with two branches, copied to the second place. */
  const withCopy = async (repo = path.join(dir, 'shop')) => {
    const git = (...args: string[]) =>
      execFileSync('git', ['-c', 'user.name=T', '-c', 'user.email=t@example.com', ...args], {
        cwd: repo,
        encoding: 'utf8',
      }).trim();
    mkdirSync(repo);
    git('init', '-q', '-b', 'trunk');
    writeFileSync(path.join(repo, 'a.txt'), 'one');
    git('add', '-A');
    git('commit', '-q', '-m', 'one');
    git('branch', 'work');
    git('tag', 'v1');
    addProject('shop', { path: repo, defaultBranch: 'trunk' });
    return { repo, git };
  };

  it('gives a project that lost its folder its code back, and makes one of a deleted project’s', async () => {
    const { repo, git } = await withCopy();
    const head = git('rev-parse', 'HEAD');
    await service.setSecondPlace({ place: { kind: 'folder', path: place } });
    await copied();
    const [copy] = (await service.code.list()).copies;
    expect(copy).toMatchObject({ project: 'shop', state: 'here' });
    await expect(service.code.start(copy!.name, null)).rejects.toThrow(/has its folder/);

    rmSync(repo, { recursive: true });
    expect((await service.code.list()).copies[0]!.state).toBe('missing');
    expect(await bring(copy!.name)).toMatchObject({ project: 'shop', error: null });
    expect(git('rev-parse', 'HEAD')).toBe(head);
    expect(git('status', '--porcelain', '-b')).toBe('## trunk');
    expect(git('for-each-ref', '--format=%(refname)').split('\n')).toEqual([
      'refs/heads/trunk',
      'refs/heads/work',
      'refs/tags/v1',
    ]);
    expect(readdirSync(dir).filter((name) => name.startsWith('.code-back'))).toEqual([]);

    live.db.delete(projects).run();
    expect((await service.code.list()).copies[0]).toMatchObject({ project: 'shop', state: 'deleted' });
    await expect(service.code.start(copy!.name, null)).rejects.toThrow(/a name/);
    await expect(service.code.start(copy!.name, { name: 'Shop', slug: 'shop' })).rejects.toThrow(/already/);
    expect(await bring(copy!.name, 'Again')).toMatchObject({ project: 'Again', error: null });
    expect(live.db.select().from(projects).all()).toMatchObject([
      { name: 'Again', path: path.join(dir, 'again'), defaultBranch: 'trunk' },
    ]);
    expect(readFileSync(path.join(dir, 'again', 'a.txt'), 'utf8')).toBe('one');

    const file = path.join(place, copy!.name);
    writeFileSync(file, readFileSync(file).subarray(0, -20));
    expect((await bring(copy!.name, 'Broken'))!.error).toBeTruthy();
    expect(existsSync(path.join(dir, 'broken'))).toBe(false);
    expect(live.db.select().from(projects).all()).toHaveLength(1);
  });

  it('chosen before code could go there gets none until that is switched on', async () => {
    setSetting(live.db, 'backups.second', {
      place: { kind: 'folder', path: place },
      copied: [],
      lastAt: null,
      lastError: null,
    });
    await service.setSecondPlace({ place: { kind: 'folder', path: place } });
    expect(service.get().second.code).toBe(false);
    await service.setSecondPlace({ place: { kind: 'folder', path: place }, code: true });
    expect(service.get().second.code).toBe(true);
    await copied();
  });

  it('that has room for the backup says which project it could not get', async () => {
    mkdirSync(path.join(dir, 'broken', '.git'), { recursive: true });
    addProject('broken', { path: path.join(dir, 'broken') });
    await service.setSecondPlace({ place: { kind: 'folder', path: place } });
    await copied();
    expect(service.get().second.lastError?.message).toMatch(/^The Git history of broken could not be copied/);
  });

  it('can be a server, which then cannot be removed', async () => {
    const ssh = await startSshServer();
    try {
      const deploys = new DeployService({ db: live.db } as never);
      const server = deploys.addServer({ name: 'NAS', host: '127.0.0.1', port: ssh.port, user: 'me' });
      const to = { place: { kind: 'server' as const, serverId: server.id, folder: '~/emberline' } };
      await expect(service.setSecondPlace(to)).rejects.toThrow(/Compare the server’s key/);
      const { hostKey } = await deploys.checkServer(server.id);
      ssh.authorize(server.publicKey);
      await deploys.trustServer(server.id, { keyType: hostKey!.keyType, key: hostKey!.key });
      await service.create();
      await service.setSecondPlace(to);
      await copied();
      const [backup] = service.get().backups;
      expect(service.get().second).toMatchObject({ copies: 1, lastError: null });
      const there = path.join(ssh.home, 'emberline');
      expect(readdirSync(there)).toEqual([backup!.name]);
      expect(readFileSync(path.join(there, backup!.name))).toEqual(
        readFileSync(path.join(dir, 'backups', backup!.name)),
      );
      const { repo, git } = await withCopy();
      writeFileSync(path.join(repo, 'big.bin'), randomBytes(3_000_000));
      git('add', '-A');
      git('commit', '-q', '-m', 'two');
      await service.create();
      await copied();
      rmSync(repo, { recursive: true });
      const [copy] = (await service.code.list()).copies;
      expect(copy).toMatchObject({ project: 'shop', state: 'missing', at: expect.any(String) as string });
      expect(await bring(copy!.name)).toMatchObject({ error: null });
      expect(git('log', '--format=%s')).toBe('two\none');

      // The same machine under another address keeps what it has; another machine gets everything.
      const code = readdirSync(there).find((n) => n.endsWith('.bundle'))!;
      const made = statSync(path.join(there, code)).mtimeMs;
      const move = async (host: string) => {
        deploys.updateServer(server.id, { host });
        expect(service.get().second).toMatchObject({ copies: 0, codeCopies: 0, lastAt: null });
        const check = await deploys.checkServer(server.id);
        await deploys.trustServer(server.id, { keyType: check.hostKey!.keyType, key: check.hostKey!.key });
      };
      await move('localhost');
      await service.create();
      await copied();
      expect(service.get().second).toMatchObject({ codeCopies: 1, lastError: null });
      expect(statSync(path.join(there, code)).mtimeMs).toBe(made);
      await move('127.0.0.1');
      rmSync(there, { recursive: true });
      await service.create();
      await copied();
      expect(readdirSync(there).sort()).toEqual([code, ...service.get().backups.map((b) => b.name)].sort());
      expect(() => deploys.removeServer(server.id)).toThrow(/backups are copied to this server/);
      await service.setSecondPlace({ place: null });
      deploys.removeServer(server.id);
    } finally {
      await ssh.close();
    }
    // Each of its many steps connects to a real SSH server, which takes long on a busy computer.
  }, 60_000);
});

describe('uploading a backup', () => {
  const upload = (content: Buffer, name: string) => service.upload(name, Readable.from([content]));

  it('lists it under the time it was made, ready to restore', async () => {
    addProject('p');
    await service.create();
    const [made] = service.get().backups;
    const content = readFileSync(path.join(dir, 'backups', made!.name));
    await service.remove(made!.name);
    const { backups } = await upload(content, made!.name);
    expect(backups).toMatchObject([{ kind: 'uploaded', createdAt: made!.createdAt }]);
    live.db.delete(projects).run();
    await service.restore(backups[0]!.name);
    expect(reopen()).toBe(true);
    expect(projectIds()).toEqual(['p']);
  });

  it('refuses a file that is no backup and leaves nothing of it', async () => {
    await expect(upload(Buffer.from('no database'), 'notes.db')).rejects.toMatchObject({
      code: 'backup_damaged',
    });
    expect(readdirSync(path.join(dir, 'backups'))).toEqual([]);
  });
});

describe('the backup routes', () => {
  let t: TestApp;
  afterEach(async () => {
    await t.close();
  });

  it('make a backup and hand it out through a link that needs the session key to get', async () => {
    t = await createTestApp();
    const cookie = await setupAndLogin(t.app);
    const headers = authHeaders(cookie);
    const made = await t.app.inject({ method: 'POST', url: '/api/backups', headers });
    const [backup] = made.json<BackupsResponse>().backups;
    const link = await t.app.inject({
      method: 'POST',
      url: `/api/backups/${backup!.name}/download-link`,
      headers,
    });
    const { url } = link.json<{ url: string }>();
    const file = await t.app.inject({ url, headers: { cookie } });
    expect(file.headers['content-disposition']).toBe(`attachment; filename="${backup!.name}"`);
    expect(file.rawPayload.subarray(0, 15).toString()).toBe('SQLite format 3');
    expect(file.rawPayload).toHaveLength(backup!.sizeBytes);
    expect((await t.app.inject({ url })).statusCode).toBe(401);
    const sent = await t.app.inject({
      method: 'POST',
      url: `/api/backups/upload?name=${backup!.name}`,
      headers: { ...headers, 'content-type': 'application/octet-stream' },
      payload: file.rawPayload,
    });
    expect(sent.json<BackupsResponse>().backups.map((b) => b.kind)).toEqual(
      expect.arrayContaining(['manual', 'uploaded']),
    );
    const json = await t.app.inject({ method: 'POST', url: '/api/backups/upload', headers, payload: {} });
    expect(json.statusCode).toBe(415);
    expect((await t.app.inject({ url: '/api/backups/download/other', headers: { cookie } })).statusCode).toBe(
      404,
    );
  });
});
