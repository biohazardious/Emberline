import type { Project, ScheduledJob } from '@emberline/protocol';
import { eq } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { CronService } from './cron/service.js';
import { projects, runs, scheduledJobs } from './db/schema.js';
import { authHeaders, createTestApp, setupAndLogin, type TestApp } from './test-utils.js';

let t: TestApp;
let cookie: string;
beforeEach(async () => {
  t = await createTestApp();
  cookie = await setupAndLogin(t.app);
  for (const [id, at] of [
    ['old', 1],
    ['new', 2],
  ] as const)
    t.db
      .insert(projects)
      .values({ id, slug: id, name: id, path: `/workspaces/${id}`, createdAt: new Date(at) })
      .run();
});
afterEach(() => t.close());

const call = (method: 'GET' | 'PUT' | 'POST', url: string, payload?: object) =>
  t.app.inject({ method, url, headers: authHeaders(cookie), ...(payload ? { payload } : {}) });
const archive = (archived: boolean, id = 'old') => call('PUT', `/api/projects/${id}/archived`, { archived });
const addRun = (state: string) =>
  t.db
    .insert(runs)
    .values({
      id: 'r',
      projectId: 'old',
      state,
      agent: 'claude',
      prompt: 'p',
      branch: 'b',
      worktreePath: '/w',
      hookTokenHash: 'h',
      stateChangedAt: new Date(),
      createdAt: new Date(),
    } as never)
    .run();

describe('an archived project', () => {
  it('is marked, is not the one that opens, and comes back', async () => {
    expect((await archive(true)).json<Project>().archivedAt).toEqual(expect.any(String));
    const list = (await call('GET', '/api/projects')).json<Project[]>();
    expect(list.map((p) => [p.id, Boolean(p.archivedAt)])).toEqual([
      ['old', true],
      ['new', false],
    ]);
    expect((await call('GET', '/api/projects/active')).json()).toEqual({ activeProjectId: 'new' });
    expect((await archive(false)).json<Project>().archivedAt).toBeNull();
    expect((await archive(true, 'none')).statusCode).toBe(404);
  });

  it('waits until its tasks are over', async () => {
    addRun('running');
    const refused = await archive(true);
    expect(refused.statusCode).toBe(409);
    expect(refused.json()).toMatchObject({ error: 'runs_active' });
    t.db.update(runs).set({ state: 'done' }).where(eq(runs.id, 'r')).run();
    expect((await archive(true)).statusCode).toBe(200);
  });

  it('starts nothing, neither by hand nor on a schedule', async () => {
    await archive(true);
    const started = await call('POST', '/api/runs', { projectId: 'old', prompt: 'Do it' });
    expect(started.statusCode).toBe(409);
    expect(started.json()).toMatchObject({ error: 'project_archived' });

    const cron = new CronService(t.db, {} as never);
    const job: ScheduledJob = cron.create({
      projectId: 'old',
      name: 'n',
      cronExpr: '0 2 * * *',
      prompt: 'p',
      branch: 'b',
      worktreePath: '/w',
      hookTokenHash: 'h',
      stateChangedAt: new Date(),
    });
    const due = new Date(Date.parse(job.nextRunAt) + 60_000);
    expect(await cron.tick(due)).toEqual([]);
    const kept = t.db.select().from(scheduledJobs).get()!;
    // It is planned on, so that nothing old starts on the day the project comes back.
    expect(kept.nextRunAt.getTime()).toBeGreaterThan(due.getTime());
    expect(kept).toMatchObject({ enabled: true, lastError: null });
  });
});
