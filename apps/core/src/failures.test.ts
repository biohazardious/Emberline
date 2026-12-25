/** What is said and what is left behind when a disk is full, a folder is gone or a project is deleted. */
import { existsSync, mkdirSync, mkdtempSync, readdirSync, renameSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { SystemStatus, Ticket } from '@emberline/protocol';
import { eq } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import { z } from 'zod';
import { openDb } from './db/index.js';
import { projects, runs } from './db/schema.js';
import { DISK_FULL, DiskReserve, DiskWatch, isDiskFull, MIN_FREE_BYTES, plainReason } from './disk.js';
import { zodMessage } from './errors.js';
import { type AgentHarness, startAgentHarness } from './test-agent-harness.js';

describe('a full disk', () => {
  it('is known by what SQLite, the system and git say, also as the cause of another error', () => {
    const coded = (code: string) => Object.assign(new Error('x'), { code });
    for (const error of [
      coded('SQLITE_FULL'),
      coded('ENOSPC'),
      new Error('fatal: write error: No space left on device'),
      new Error('Failed to run the query', { cause: coded('SQLITE_FULL') }),
    ]) {
      expect(isDiskFull(error)).toBe(true);
      expect(plainReason(error)).toBe(DISK_FULL);
    }
    expect(isDiskFull(coded('ENOENT'))).toBe(false);
    // Another server's disk, such as the one a push goes to.
    expect(isDiskFull(new Error('push failed\nremote: fatal: No space left on device'))).toBe(false);
    expect(plainReason(new Error('no such branch'))).toBe('no such branch');
  });

  it('is no matter while there is room, and a folder that is not there says nothing', async () => {
    expect(await new DiskWatch(['/no/such/folder']).status()).toBeNull();
    const status = await new DiskWatch([import.meta.dirname]).status();
    if (status) expect(status.freeBytes).toBeLessThan(MIN_FREE_BYTES);
  });

  it('holds new tasks back below 256 MB, and until the warning is over', async () => {
    const MB = 2 ** 20;
    let free = 300 * MB;
    const watch = new DiskWatch(['/data', '/low'], (dir) => Promise.resolve(dir === '/low' ? free : 1e12));
    const startsAt = async () => (await watch.status())?.startsAtBytes ?? null;
    expect(await watch.status()).toEqual({ full: false, freeBytes: free, startsAtBytes: null });
    free = 200 * MB;
    expect(await startsAt()).toBe(512 * MB);
    free = 400 * MB;
    expect(await startsAt()).toBe(512 * MB);
    free = 512 * MB;
    expect(await watch.status()).toBeNull();
    free = 400 * MB;
    expect(await startsAt()).toBeNull();
  });

  it('never hands out a row that was not saved', () => {
    const { db, close } = openDb(':memory:');
    onTestFinished(close);
    // Fails at the commit, as a full disk does.
    db.$client.exec(`CREATE TABLE parent (id INTEGER PRIMARY KEY);
      CREATE TABLE child (id INTEGER PRIMARY KEY, parent INTEGER
        REFERENCES parent (id) DEFERRABLE INITIALLY DEFERRED)`);
    const insert = db.$client.prepare('INSERT INTO child (parent) VALUES (?) RETURNING id');
    expect(() => insert.get(7)).toThrow(/FOREIGN KEY/);
    db.$client.exec('INSERT INTO parent VALUES (7)');
    expect(insert.get(7)).toEqual({ id: 1 });
    expect(insert.raw().get(7)).toEqual([2]);
  });

  it('gives up the room it kept once the disk is full, and takes it again when there is enough', async () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'reserve-'));
    onTestFinished(() => rmSync(dir, { recursive: true, force: true }));
    let free = 4 * MIN_FREE_BYTES;
    const reserve = new DiskReserve(dir, () => Promise.resolve(free));
    const kept = () => readdirSync(dir).length > 0;
    await reserve.check();
    expect(kept()).toBe(true);
    free = 100 * 1024 * 1024;
    await reserve.check();
    expect(kept()).toBe(true);
    free = 0;
    await reserve.check();
    expect(kept()).toBe(false);
    // Not at once, or it would fill the disk again.
    free = MIN_FREE_BYTES;
    await reserve.check();
    expect(kept()).toBe(false);
  });
});

it('shows our own sentences as they are, and names the field a request lacks', () => {
  const body = z.object({
    name: z.string(),
    port: z.number().refine((n) => n > 0, 'Choose a port.'),
  });
  expect(zodMessage(body.safeParse({ name: 'x', port: -1 }).error!)).toBe('Choose a port.');
  expect(zodMessage(body.safeParse({ port: 1 }).error!)).toContain('name');
});

describe('when something is gone', () => {
  let h: AgentHarness;
  let project: { id: string; path: string };
  beforeEach(async () => {
    h = await startAgentHarness();
    project = await h.gitProject();
  });
  afterEach(() => h.close());

  const task = async () =>
    (
      await h.api('POST', `/api/projects/${project.id}/tickets`, { title: 'Menu', body: 'Add it.' })
    ).json<Ticket>();
  const start = (id: string) => h.api('POST', `/api/tickets/${id}/start`, {});
  const remove = () => h.api('DELETE', `/api/projects/${project.id}`);

  it('answers a save that finds the disk full in plain words', async () => {
    h.t.db.$client.exec(`CREATE TRIGGER disk_full BEFORE INSERT ON tickets
      BEGIN SELECT RAISE(ABORT, 'database or disk is full'); END`);
    const res = await h.api('POST', `/api/projects/${project.id}/tickets`, { title: 'Menu', body: '' });
    expect(res.statusCode).toBe(507);
    expect(res.json()).toMatchObject({ error: 'disk_full', message: DISK_FULL });
    expect((await h.api('GET', '/api/system')).json<SystemStatus>()).toHaveProperty('disk');
  });

  it('says that the folder of a project is gone, and still removes the project', async () => {
    const ticket = await task();
    renameSync(project.path, `${project.path}-away`);
    for (const url of ['commits', 'branches']) {
      const res = await h.api('GET', `/api/projects/${project.id}/git/${url}`);
      expect(res.statusCode, res.body).toBe(409);
      expect(res.json().message).toContain('The folder of this project is not on the server');
    }
    expect((await start(ticket.id)).json().message).toContain(
      'The folder of this project is not on the server',
    );
    // What a release that was cut off left behind goes with it.
    const { slug } = h.t.db.select().from(projects).get()!;
    const left = path.join(h.t.config.workspacesDir, '.worktrees', slug, 'release-0a1b2c3d');
    mkdirSync(left, { recursive: true });
    const teardown = vi.spyOn(h.t.runs, 'teardownJobWorktree');
    expect((await remove()).statusCode).toBe(200);
    expect(teardown).toHaveBeenCalledWith(project.id, left, expect.anything());
    expect(h.t.db.select().from(projects).all()).toEqual([]);
  });

  it('takes the end of a turn that comes late, unless the agent went on since', async () => {
    const ticket = await task();
    await start(ticket.id);
    const [run] = h.t.runs.list();
    const token = await h.waitFile(`token-${run!.id}`);
    const at = (second: number) => `2026-12-25T10:00:0${second}.000Z`;
    const send = (event: string, second: number, late = false) =>
      h.t.app.inject({
        method: 'POST',
        url: '/api/internal/hooks',
        headers: { authorization: `Bearer ${token}` },
        payload: { runId: run!.id, event, receivedAt: at(second), late, payload: { session_id: 's1' } },
      });
    const state = () => h.t.runs.getRun(run!.id).state;
    await send('UserPromptSubmit', 1);
    await send('UserPromptSubmit', 3);
    expect((await send('Stop', 2, true)).statusCode).toBe(200);
    expect(state()).toBe('working');
    await send('Stop', 4, true);
    expect(state()).toBe('done');
  });

  it('starts nothing in a project that is being deleted', async () => {
    const ticket = await task();
    const ended = await h.t.runs.deletionBegins(project.id, project.path);
    expect((await start(ticket.id)).json()).toMatchObject({ message: 'This project is being deleted.' });
    expect((await remove()).statusCode).toBe(409);
    ended();
    expect((await start(ticket.id)).statusCode).toBeLessThan(300);
  });

  it('leaves no run and no folder when a task starts on another device while the project is deleted', async () => {
    const ticket = await task();
    const slug = h.t.db.select().from(projects).where(eq(projects.id, project.id)).get()!.slug;
    const [, removed] = await Promise.all([start(ticket.id), remove()]);
    expect([200, 409]).toContain(removed.statusCode);
    if (removed.statusCode === 409) {
      for (const run of h.t.runs.list()) await h.api('POST', `/api/runs/${run.id}/stop`);
      expect((await remove()).statusCode).toBe(200);
    }
    expect(h.t.db.select().from(runs).all()).toEqual([]);
    expect(existsSync(path.join(h.t.config.workspacesDir, '.worktrees', slug))).toBe(false);
    expect(existsSync(project.path)).toBe(false);
  });
});
