import { renameSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import type { ScheduledJob, ScheduledJobStart } from '@emberline/protocol';
import { PtydServer } from '@emberline/ptyd/server';
import { eq } from 'drizzle-orm';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { CronService } from './cron/service.js';
import { computeNextCronDate, previewCronRuns } from './cron/schedule.js';
import { projects, quotaWindows, runs as runsTable, scheduledJobs } from './db/schema.js';
import { authHeaders, createTestApp, setupAndLogin, type TestApp } from './test-utils.js';

const next = (expr: string, from: string, zone = 'UTC') =>
  computeNextCronDate(expr, new Date(from), zone).toISOString();

describe('cron schedule', () => {
  it('evaluates in the given time zone (B12)', () => {
    // 02:00 in Istanbul (UTC+3) is 23:00 UTC the evening before.
    expect(next('0 2 * * *', '2026-10-14T20:00:00Z', 'Europe/Istanbul')).toBe('2026-10-14T23:00:00.000Z');
    expect(next('0 2 * * *', '2026-10-14T20:00:00Z')).toBe('2026-10-15T02:00:00.000Z');
  });

  it('runs a job right after the clocks jump over its time, and once when its time comes twice', () => {
    // 2027-03-14 02:30 does not exist in New York: the clocks go from 02:00 to 03:00 (EDT).
    const jumped = next('30 2 * * *', '2027-03-14T05:00:00Z', 'America/New_York');
    expect(jumped).toBe('2027-03-14T07:00:00.000Z');
    expect(next('30 2 * * *', jumped, 'America/New_York')).toBe('2027-03-15T06:30:00.000Z');
    // Several skipped times are one run, and a job of every hour gets none in between.
    const often = next('0,30 2 * * *', '2027-03-14T05:00:00Z', 'America/New_York');
    expect(next('0,30 2 * * *', often, 'America/New_York')).toBe('2027-03-15T06:00:00.000Z');
    expect(next('30 * * * *', '2027-03-14T06:30:00Z', 'America/New_York')).toBe('2027-03-14T07:30:00.000Z');
    // The hour after the jump is a normal one.
    expect(next('30 3 * * *', '2027-03-14T05:00:00Z', 'America/New_York')).toBe('2027-03-14T07:30:00.000Z');
    // Berlin, and a jump at midnight (Santiago), and one of half an hour (Lord Howe).
    expect(next('15 2 * * *', '2027-03-28T00:00:00Z', 'Europe/Berlin')).toBe('2027-03-28T01:00:00.000Z');
    expect(next('0 0 * * *', '2026-09-05T12:00:00Z', 'America/Santiago')).toBe('2026-09-06T04:00:00.000Z');
    expect(next('10 2 * * *', '2026-10-03T12:00:00Z', 'Australia/Lord_Howe')).toBe(
      '2026-10-03T15:30:00.000Z',
    );
    // 2027-11-07 01:30 happens twice; only the first (EDT) fires, then the next day (EST).
    const first = next('30 1 * * *', '2027-11-07T04:00:00Z', 'America/New_York');
    expect(first).toBe('2027-11-07T05:30:00.000Z');
    expect(next('30 1 * * *', first, 'America/New_York')).toBe('2027-11-08T06:30:00.000Z');
  });

  it('goes on through the hour that comes twice when it runs in every hour', () => {
    // 2027-10-31 02:00 to 03:00 happens twice in Berlin: from 00:00 and from 01:00 UTC.
    const berlin = (expr: string, from: string) => next(expr, from, 'Europe/Berlin');
    expect(berlin('*/5 * * * *', '2027-10-31T00:55:00Z')).toBe('2027-10-31T01:00:00.000Z');
    expect(berlin('*/5 * * * *', '2027-10-31T01:00:00Z')).toBe('2027-10-31T01:05:00.000Z');
    expect(berlin('0 * * * *', '2027-10-31T00:00:00Z')).toBe('2027-10-31T01:00:00.000Z');
    expect(berlin('0 * * * *', '2027-10-31T01:00:00Z')).toBe('2027-10-31T02:00:00.000Z');
    expect(berlin('30 2 * * *', '2027-10-31T00:30:00Z')).toBe('2027-11-01T01:30:00.000Z');
    // Not on that day at all.
    expect(berlin('0 * * * 1', '2027-10-31T00:00:00Z')).toBe('2027-10-31T23:00:00.000Z');
  });

  it('ORs day-of-month and day-of-week when both are restricted', () => {
    // 13th OR Friday: Friday 2026-10-16 comes first (AND would wait for Friday 2026-11-13).
    expect(next('0 0 13 * 5', '2026-10-14T00:00:00Z')).toBe('2026-10-16T00:00:00.000Z');
    // A starred day field does not restrict: only the other one counts.
    expect(next('0 0 * * 5', '2026-10-14T00:00:00Z')).toBe('2026-10-16T00:00:00.000Z');
  });

  it('accepts names and rejects malformed fields', () => {
    expect(next('0 9 * * MON-FRI', '2026-10-16T10:00:00Z')).toBe('2026-10-19T09:00:00.000Z');
    expect(next('0 0 1 JAN *', '2026-10-16T10:00:00Z')).toBe('2027-01-01T00:00:00.000Z');
    for (const bad of ['-5 * * * *', '61 * * * *', '* * * * MON-', '5-1 * * * *', '* * * *', '*/0 * * * *']) {
      expect(() => computeNextCronDate(bad, new Date())).toThrow();
    }
    expect(() => computeNextCronDate('0 0 30 2 *', new Date())).toThrow(/never fires/);
    expect(() => computeNextCronDate('0 0 * * *', new Date(), 'Mars/Olympus')).toThrow(/time zone/);
  });

  it('previews the next five runs', () => {
    const runs = previewCronRuns('0 */6 * * *', 'UTC', 5, new Date('2026-10-14T01:00:00Z')).map((d) =>
      d.toISOString(),
    );
    expect(runs).toEqual([
      '2026-10-14T06:00:00.000Z',
      '2026-10-14T12:00:00.000Z',
      '2026-10-14T18:00:00.000Z',
      '2026-10-15T00:00:00.000Z',
      '2026-10-15T06:00:00.000Z',
    ]);
  });
});

describe('cron jobs', () => {
  let t: TestApp;
  let server: PtydServer;
  afterEach(async () => {
    await t.close();
    await server.close();
  });

  async function start() {
    t = await createTestApp();
    const fake = path.join(t.dir, 'fake-claude.sh');
    writeFileSync(fake, '#!/bin/sh\nread line\n', { mode: 0o755 });
    t.config.claudeCommand = fake;
    server = new PtydServer({ socketPath: t.config.ptydSocket });
    await server.listen();
    t.ptyd.start();
    await t.ptyd.waitUntilConnected();
    const cookie = await setupAndLogin(t.app);
    const api = (method: 'GET' | 'POST' | 'PATCH', url: string, payload?: object) =>
      t.app.inject({ method, url, payload, headers: authHeaders(cookie) });
    const { project } = (await api('POST', '/api/projects', { name: 'Cron Project' })).json();
    return { api, projectId: project.id as string };
  }

  it('skips an occurrence while the previous run is still going, unless the job queues (B13)', async () => {
    const { api, projectId } = await start();
    const cron = new CronService(t.db, t.runs, t.scheduler, 'Europe/Istanbul');
    const create = (name: string, overlapPolicy?: 'skip' | 'queue') =>
      api('POST', '/api/cron', { projectId, name, cronExpr: '*/5 * * * *', prompt: 'check', overlapPolicy });
    const skip: ScheduledJob = (await create('skipper')).json();
    const queue: ScheduledJob = (await create('queuer', 'queue')).json();
    expect(skip).toMatchObject({ overlapPolicy: 'skip', timeZone: 'UTC' });
    expect(queue.overlapPolicy).toBe('queue');

    await cron.triggerNow(skip.id);
    await cron.triggerNow(queue.id);
    const due = new Date(Date.now() - 60_000);
    t.db.update(scheduledJobs).set({ nextRunAt: due }).run();

    const spawned = await cron.tick();
    expect(spawned).toHaveLength(1);
    const runsOf = (prompt: string) => t.runs.list().filter((r) => r.prompt === prompt).length;
    expect(runsOf('check')).toBe(3);
    const skipped = t.db.select().from(scheduledJobs).where(eq(scheduledJobs.id, skip.id)).get()!;
    expect(skipped.nextRunAt.getTime()).toBeGreaterThan(Date.now());
    const starts: ScheduledJobStart[] = (await api('GET', `/api/cron/${skip.id}/starts`)).json();
    expect(starts.map(({ outcome, run }) => [outcome, run !== null]).sort()).toEqual([
      ['skipped', false],
      ['started', true],
    ]);
    expect((await api('GET', '/api/cron/nothing/starts')).statusCode).toBe(404);
  });

  it('keeps the newest 50 starts of a job, also one that failed', async () => {
    const { api, projectId } = await start();
    const cron = new CronService(t.db, t.runs, t.scheduler, 'UTC');
    const body = { projectId, name: 'nightly', cronExpr: '*/5 * * * *', prompt: 'nightly' };
    const job: ScheduledJob = (await api('POST', '/api/cron', body)).json();
    for (let n = 0; n < 60; n++) cron.note(job.id, { outcome: 'skipped', at: new Date(n) });
    vi.spyOn(t.scheduler, 'submit').mockRejectedValue(new Error('No agent is ready.'));
    await expect(cron.triggerNow(job.id)).rejects.toThrow();
    const starts = cron.starts(job.id);
    expect(starts).toHaveLength(50);
    expect(starts[0]).toMatchObject({ outcome: 'failed', reason: 'No agent is ready.', run: null });
    expect(starts.at(-1)!.at).toBe(new Date(11).toISOString());
  });

  it('counts the agent that took a run over as the same run, and answers when the job is deleted meanwhile', async () => {
    const { api, projectId } = await start();
    const cron = new CronService(t.db, t.runs, t.scheduler, 'UTC');
    const body = { projectId, name: 'nightly', cronExpr: '*/5 * * * *', prompt: 'nightly' };
    const job: ScheduledJob = (await api('POST', '/api/cron', body)).json();
    const { run } = await cron.triggerNow(job.id);
    const other = await t.runs.enqueue({ projectId, prompt: 'goes on' });
    const row = () => t.db.select().from(scheduledJobs).where(eq(scheduledJobs.id, job.id)).get()!;
    t.db
      .update(runsTable)
      .set({ state: 'done', endedAt: new Date(), handedOffTo: other.id })
      .where(eq(runsTable.id, run.id))
      .run();
    expect(cron.previousRunStillGoing(row())).toBe(true);
    t.db
      .update(runsTable)
      .set({ state: 'done', endedAt: new Date() })
      .where(eq(runsTable.id, other.id))
      .run();
    expect(cron.previousRunStillGoing(row())).toBe(false);

    // One that waits for its limit goes on by itself, though its program ended.
    const waits = (cancelledAt: Date | null) =>
      t.db
        .update(runsTable)
        .set({ state: 'rate_limited', endedAt: new Date(), cancelledAt })
        .where(eq(runsTable.id, other.id))
        .run();
    waits(null);
    expect(cron.previousRunStillGoing(row())).toBe(true);
    waits(new Date());
    expect(cron.previousRunStillGoing(row())).toBe(false);

    const submit = t.scheduler.submit.bind(t.scheduler);
    const spy = vi.spyOn(t.scheduler, 'submit').mockImplementation(async (...args) => {
      const made = await submit(...args);
      t.db.delete(scheduledJobs).where(eq(scheduledJobs.id, job.id)).run();
      return made;
    });
    try {
      const again = await cron.triggerNow(job.id);
      expect(again.job).toMatchObject({ id: job.id, lastRunId: again.run.id });
    } finally {
      spy.mockRestore();
    }
  });

  it("another provider's quota window does not hold back a Claude job; its own lane queues it and skips the next tick", async () => {
    const { api, projectId } = await start();
    const cron = new CronService(t.db, t.runs, t.scheduler, 'UTC');
    const job: ScheduledJob = (
      await api('POST', '/api/cron', {
        projectId,
        name: 'nightly',
        cronExpr: '*/5 * * * *',
        prompt: 'nightly',
      })
    ).json();
    const due = () =>
      t.db
        .update(scheduledJobs)
        .set({ nextRunAt: new Date(Date.now() - 60_000) })
        .run();
    const window = (agent: string) =>
      t.db
        .insert(quotaWindows)
        .values({
          id: agent,
          agent,
          credential: 'login',
          pool: '*',
          exhaustedAt: new Date(),
          resumeAt: new Date(Date.now() + 3_600_000),
          source: 'hook',
        })
        .run();

    window('antigravity');
    due();
    const [run] = await cron.tick();
    expect(run).toMatchObject({ agent: 'claude' });
    await expect.poll(() => t.runs.getRun(run!.id).state, { timeout: 5_000 }).toBe('starting');
    await t.runs.stop(run!.id);
    await expect
      .poll(
        async () => {
          await t.runs.reconcile();
          return t.runs.getRun(run!.id).endedAt;
        },
        { timeout: 5_000 },
      )
      .not.toBeNull();

    // Claude's own lane closed: the job's run waits queued, and the next occurrence is skipped behind it.
    window('claude');
    due();
    const [queued] = await cron.tick();
    expect(t.runs.getRun(queued!.id).state).toBe('queued');
    due();
    expect(await cron.tick()).toHaveLength(0);
    expect(t.runs.list().filter((r) => r.prompt === 'nightly')).toHaveLength(2);
    expect(job.overlapPolicy).toBe('skip');
  });

  it('stores a job time zone and previews runs over the API', async () => {
    const { api, projectId } = await start();
    const job: ScheduledJob = (
      await api('POST', '/api/cron', {
        projectId,
        name: 'nightly',
        cronExpr: '0 2 * * *',
        prompt: 'nightly',
        timeZone: 'Europe/Istanbul',
      })
    ).json();
    expect(job.timeZone).toBe('Europe/Istanbul');
    expect(new Date(job.nextRunAt).getUTCHours()).toBe(23);
    expect(
      (
        await api('POST', '/api/cron', {
          projectId,
          name: 'x',
          cronExpr: '0 2 * * *',
          prompt: 'x',
          timeZone: 'Nowhere/City',
        })
      ).statusCode,
    ).toBe(400);

    const preview = await api('POST', '/api/cron/preview', {
      cronExpr: '0 9 * * MON-FRI',
      timeZone: 'Europe/Istanbul',
    });
    expect(preview.statusCode).toBe(200);
    expect(preview.json().nextRuns).toHaveLength(5);
    expect(new Date(preview.json().nextRuns[0]).getUTCHours()).toBe(6);
    expect((await api('POST', '/api/cron/preview', { cronExpr: '-5 * * * *' })).statusCode).toBe(400);
  });

  it('offers only auto and bypassPermissions to unattended jobs (R5)', async () => {
    const { api, projectId } = await start();
    const body = { projectId, name: 'n', cronExpr: '*/5 * * * *', prompt: 'p' };
    for (const permissionMode of ['default', 'acceptEdits', 'plan']) {
      expect((await api('POST', '/api/cron', { ...body, permissionMode })).statusCode, permissionMode).toBe(
        400,
      );
    }
    expect(
      (await api('POST', '/api/cron', { ...body, permissionMode: 'bypassPermissions' })).statusCode,
    ).toBe(201);
    const job: ScheduledJob = (await api('POST', '/api/cron', body)).json();
    expect(job.permissionMode).toBe('auto');
    expect((await api('PATCH', `/api/cron/${job.id}`, { permissionMode: 'default' })).statusCode).toBe(400);
    expect(
      (await api('PATCH', `/api/cron/${job.id}`, { permissionMode: 'bypassPermissions' })).statusCode,
    ).toBe(200);
  });

  it('pauses a stored job with a prompting mode instead of running it, and says why (R5)', async () => {
    const { api, projectId } = await start();
    const cron = new CronService(t.db, t.runs, t.scheduler, 'UTC');
    const body = { projectId, cronExpr: '*/5 * * * *', prompt: 'old' };
    const legacy: ScheduledJob[] = [];
    for (const permissionMode of ['default', 'acceptEdits', 'plan']) {
      const job: ScheduledJob = (await api('POST', '/api/cron', { ...body, name: permissionMode })).json();
      t.db
        .update(scheduledJobs)
        .set({ permissionMode, nextRunAt: new Date(Date.now() - 60_000) })
        .where(eq(scheduledJobs.id, job.id))
        .run();
      legacy.push(job);
    }
    const fine: ScheduledJob = (await api('POST', '/api/cron', { ...body, name: 'fine' })).json();
    expect(fine.pausedReason).toBeNull();

    // Due on the next fire: none of the legacy jobs starts a run, each is paused with a reason.
    const spawned = await cron.tick(new Date());
    expect(spawned).toHaveLength(0);
    expect(t.db.select().from(runsTable).all()).toHaveLength(0);
    const listed: ScheduledJob[] = (await api('GET', `/api/cron?projectId=${projectId}`)).json();
    for (const { id } of legacy) {
      const job = listed.find((j) => j.id === id)!;
      expect(job.enabled, job.name).toBe(false);
      expect(job.permissionMode).toBe(job.name);
      expect(job.pausedReason).toMatch(/Autonomous or Never ask/);
    }
    expect(listed.find((j) => j.id === fine.id)).toMatchObject({ enabled: true, pausedReason: null });

    // Run now is refused too, and re-enabling needs Auto or Bypass.
    const plan = legacy[2]!;
    expect((await api('POST', `/api/cron/${plan.id}/trigger`)).statusCode).toBe(400);
    expect(t.db.select().from(runsTable).all()).toHaveLength(0);
    expect((await api('PATCH', `/api/cron/${plan.id}`, { enabled: true })).statusCode).toBe(400);
    const fixed = await api('PATCH', `/api/cron/${plan.id}`, { enabled: true, permissionMode: 'auto' });
    expect(fixed.statusCode).toBe(200);
    expect(fixed.json()).toMatchObject({ enabled: true, permissionMode: 'auto', pausedReason: null });
  });

  it('leaves alone a job that was changed while the one before it started', async () => {
    const { projectId } = await start();
    const cron = new CronService(t.db, t.runs, t.scheduler, 'UTC');
    const now = new Date();
    const job = (name: string) =>
      cron.create({ projectId, name, cronExpr: '0 0 * * *', prompt: 'go', permissionMode: 'auto' });
    const [first, moved, off, gone] = ['first', 'moved', 'off', 'gone'].map(job);
    const due = (id: string, ms: number) =>
      t.db
        .update(scheduledJobs)
        .set({ nextRunAt: new Date(now.getTime() - ms) })
        .where(eq(scheduledJobs.id, id))
        .run();
    [first, moved, off, gone].forEach((j, i) => due(j!.id, 60_000 - i * 1_000));
    const dispatch = cron.dispatchJobRun.bind(cron);
    const started: string[] = [];
    cron.dispatchJobRun = async (row, at, how) => {
      started.push(row.name);
      const run = await dispatch(row, at, how);
      if (row.name === 'first') {
        cron.update(first!.id, { cronExpr: '0 12 * * *' });
        cron.update(moved!.id, { cronExpr: '0 12 * * *' });
        cron.update(off!.id, { enabled: false });
        t.db.delete(scheduledJobs).where(eq(scheduledJobs.id, gone!.id)).run();
      }
      return run;
    };
    await cron.tick(now);
    expect(started).toEqual(['first']);
    const list = cron.list(projectId);
    expect(list.map((j) => [j.name, j.enabled]).sort()).toEqual([
      ['first', true],
      ['moved', true],
      ['off', false],
    ]);
  });

  it('keeps the time of a schedule changed while its run starts', async () => {
    const { projectId } = await start();
    const cron = new CronService(t.db, t.runs, t.scheduler, 'UTC');
    const now = new Date('2027-01-05T10:00:00Z');
    const job = cron.create(
      { projectId, name: 'j', cronExpr: '0 10 * * *', timeZone: 'UTC', prompt: 'go' },
      new Date('2027-01-05T09:00:00Z'),
    );
    const enqueue = t.runs.enqueue.bind(t.runs);
    t.runs.enqueue = async (...args) => {
      const run = await enqueue(...args);
      cron.update(job.id, { cronExpr: '0 12 * * *' }, now);
      return run;
    };
    await cron.tick(now);
    expect(cron.list(projectId)[0]).toMatchObject({ nextRunAt: '2027-01-05T12:00:00.000Z' });
  });

  it('says why a job could not start, starts the others, and forgets it once one worked', async () => {
    const { api, projectId } = await start();
    const { project: gone } = (await api('POST', '/api/projects', { name: 'Moved away' })).json();
    const told: string[] = [];
    const cron = new CronService(t.db, t.runs, t.scheduler, 'UTC', (j) => void told.push(j.name));
    const job = async (owner: string, name: string): Promise<ScheduledJob> =>
      (await api('POST', '/api/cron', { projectId: owner, name, cronExpr: '0 3 * * *', prompt: 'p' })).json();
    const broken = await job(gone.id, 'broken');
    const unplanned = await job(projectId, 'unplanned');
    const fine = await job(projectId, 'fine');
    const change = (id: string, patch: object) =>
      t.db.update(scheduledJobs).set(patch).where(eq(scheduledJobs.id, id)).run();
    const due = () =>
      t.db
        .update(scheduledJobs)
        .set({ nextRunAt: new Date(Date.now() - 60_000) })
        .run();
    const read = (id: string) => cron.list().find((j) => j.id === id)!;
    renameSync(gone.path, `${gone.path}-away`);
    change(unplanned.id, { timeZone: 'Mars/Olympus' });
    due();
    expect((await cron.tick()).map((r) => r.projectId)).toEqual([projectId]);
    expect(read(fine.id)).toMatchObject({ lastError: null, enabled: true });
    expect(read(broken.id)).toMatchObject({ enabled: true, lastRunId: null });
    expect(read(broken.id).lastError).toBeTruthy();
    expect(new Date(read(broken.id).nextRunAt).getTime()).toBeGreaterThan(Date.now());
    // Without a next time it would start at every look: it is turned off.
    expect(read(unplanned.id)).toMatchObject({ enabled: false });
    expect(read(unplanned.id).lastError).toMatch(/time zone/);
    expect(told.sort()).toEqual(['broken', 'unplanned']);

    // Told once for a problem, not at each missed start.
    due();
    await cron.tick();
    expect(told).toHaveLength(2);

    renameSync(`${gone.path}-away`, gone.path);
    await cron.triggerNow(broken.id);
    expect(read(broken.id).lastError).toBeNull();

    // A person who starts it sees the answer; the next problem that nobody sees is told again.
    renameSync(gone.path, `${gone.path}-away`);
    await expect(cron.triggerNow(broken.id)).rejects.toThrow();
    expect(told).toHaveLength(2);
    change(broken.id, { lastError: null, lastRunId: null });
    due();
    await cron.tick();
    expect(told).toHaveLength(3);
  });

  it('stays due, and on, when the disk is full at its time', async () => {
    const { api, projectId } = await start();
    const cron = new CronService(t.db, t.runs, t.scheduler, 'UTC');
    const { id }: ScheduledJob = (
      await api('POST', '/api/cron', { projectId, name: 'n', cronExpr: '0 3 * * *', prompt: 'p' })
    ).json();
    const past = new Date(Date.now() - 60_000);
    t.db.update(scheduledJobs).set({ nextRunAt: past }).run();
    t.db.$client.exec(`CREATE TRIGGER full BEFORE UPDATE OF next_run_at ON scheduled_jobs
      BEGIN SELECT RAISE(ABORT, 'database or disk is full'); END`);
    expect(await cron.tick()).toEqual([]);
    expect(cron.find(id)).toMatchObject({ enabled: true });
    t.db.$client.exec('DROP TRIGGER full');
    expect(await cron.tick()).toHaveLength(1);
  });

  it('runs a job as its persona, and lists what comes up with the tasks that have a time', async () => {
    const { api, projectId } = await start();
    const cron = new CronService(t.db, t.runs, t.scheduler, 'UTC');
    const create = (name: string, more: object = {}) =>
      api('POST', '/api/cron', { projectId, name, cronExpr: '0 3 * * *', prompt: name, ...more });
    const audit: ScheduledJob = (await create('audit', { persona: 'security' })).json();
    const plain: ScheduledJob = (await create('plain')).json();
    await create('by address', { onSchedule: false });
    expect([audit.persona, plain.persona]).toEqual(['security', 'coder']);
    await cron.triggerNow(audit.id);
    expect(t.runs.list().find((r) => r.prompt === 'audit')).toMatchObject({ persona: 'security' });
    const renamed = await api('PATCH', `/api/cron/${audit.id}`, { name: 'weekly audit' });
    expect(renamed.json()).toMatchObject({ persona: 'security' });

    const soon = new Date(Date.now() + 60_000).toISOString();
    await api('POST', `/api/projects/${projectId}/tickets`, { title: 'Tonight', startAt: soon });
    const upcoming = (await api('GET', '/api/upcoming')).json();
    expect(upcoming[0]).toMatchObject({ kind: 'task', key: 'CP-1', title: 'Tonight', at: soon });
    expect(upcoming.map((u: { title: string }) => u.title).sort()).toEqual([
      'Tonight',
      'plain',
      'weekly audit',
    ]);
    t.db.update(projects).set({ archivedAt: new Date() }).run();
    expect((await api('GET', '/api/upcoming')).json()).toEqual([]);
  });

  it('pauses stored jobs with a prompting mode when the scheduler starts (R5)', async () => {
    const { api, projectId } = await start();
    const job: ScheduledJob = (
      await api('POST', '/api/cron', { projectId, name: 'old', cronExpr: '0 3 * * *', prompt: 'p' })
    ).json();
    t.db.update(scheduledJobs).set({ permissionMode: 'plan' }).where(eq(scheduledJobs.id, job.id)).run();
    const cron = new CronService(t.db, t.runs, t.scheduler, 'UTC');
    cron.start(60_000);
    cron.stop();
    const [after] = cron.list(projectId);
    expect(after).toMatchObject({ enabled: false, permissionMode: 'plan' });
    expect(after!.pausedReason).toMatch(/Autonomous or Never ask/);
  });
});
