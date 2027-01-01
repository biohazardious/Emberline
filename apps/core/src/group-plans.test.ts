import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import type {
  CreateTaskResponse,
  GroupPlan,
  ProjectGroup,
  Run,
  RunRecovery,
  Ticket,
} from '@emberline/protocol';
import { PtydServer } from '@emberline/ptyd/server';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { writeProjectSettings } from './db/project-settings.js';
import { chosenTasks, readPlan } from './project-groups/plan.js';
import { authHeaders, createTestApp, setupAndLogin, type TestApp } from './test-utils.js';

let t: TestApp;
let cookie: string;
let ptyd: PtydServer;
let backend: TestProject;
let frontend: TestProject;
let group: ProjectGroup;

type TestProject = { id: string; name: string; slug: string; path: string };

const api = (method: 'GET' | 'POST' | 'PATCH' | 'DELETE', url: string, payload?: object) =>
  t.app.inject({ method, url, payload, headers: authHeaders(cookie) });

async function createProject(name: string): Promise<TestProject> {
  const { project } = (await api('POST', '/api/projects', { name, initGit: false })).json() as {
    project: TestProject;
  };
  const git = (...args: string[]) => execFileSync('git', ['-C', project.path, ...args]);
  git('init', '-q', '-b', 'main');
  git('-c', 'user.email=t@example.com', '-c', 'user.name=t', 'commit', '-q', '--allow-empty', '-m', 'init');
  return project;
}

beforeEach(async () => {
  t = await createTestApp();
  cookie = await setupAndLogin(t.app);
  const claude = path.join(t.dir, 'fake-claude.sh');
  writeFileSync(
    claude,
    `#!/bin/sh\nprintf '%s\\n' "$@" > "${t.dir}/args-$EMBERLINE_RUN_ID"\nprintf '%s' "$EMBERLINE_HOOK_TOKEN" > "${t.dir}/.token"\nmv "${t.dir}/.token" "${t.dir}/token-$EMBERLINE_RUN_ID"\nwhile read line; do printf '%s\\n' "$line" >> "${t.dir}/lines-$EMBERLINE_RUN_ID"; done\n`,
    { mode: 0o755 },
  );
  t.config.claudeCommand = claude;
  ptyd = new PtydServer({ socketPath: t.config.ptydSocket });
  await ptyd.listen();
  t.ptyd.start();
  await t.ptyd.waitUntilConnected();
  backend = await createProject('Order API');
  frontend = await createProject('Web shop');
  group = (
    await api('POST', '/api/project-groups', { name: 'Shop', projectIds: [backend.id, frontend.id] })
  ).json();
  group = (
    await api('PATCH', `/api/project-groups/${group.id}/projects/${frontend.id}`, { uses: [backend.id] })
  ).json();
});
afterEach(async () => {
  await ptyd.close();
  await t.close();
});

const waitFile = async (name: string): Promise<string> => {
  const file = path.join(t.dir, name);
  await expect.poll(() => existsSync(file), { timeout: 5_000 }).toBe(true);
  return readFileSync(file, 'utf8');
};
const hook = async (run: Run, event: string, payload: object = {}) =>
  t.app.inject({
    method: 'POST',
    url: '/api/internal/hooks',
    headers: { authorization: `Bearer ${await waitFile(`token-${run.id}`)}` },
    payload: { runId: run.id, event, receivedAt: new Date().toISOString(), payload },
  });
const plans = async (): Promise<GroupPlan[]> =>
  (await api('GET', `/api/project-groups/${group.id}/plans`)).json();
const board = async (project: TestProject): Promise<Ticket[]> =>
  (await api('GET', `/api/projects/${project.id}/tickets`)).json();
const act = (plan: { id: string }, action: 'add' | 'dismiss', body: object = {}) =>
  api('POST', `/api/project-groups/${group.id}/plans/${plan.id}/${action}`, body);

async function plan(prompt = 'Show delivery dates'): Promise<{ ticket: Ticket; run: Run }> {
  const res = await api('POST', `/api/project-groups/${group.id}/plans`, { prompt });
  expect(res.statusCode).toBe(201);
  const { ticket, run, startError } = res.json() as CreateTaskResponse;
  expect(startError).toBeNull();
  await hook(run!, 'SessionStart', { session_id: `s-${run!.id}` });
  await hook(run!, 'UserPromptSubmit');
  return { ticket, run: run! };
}
/** The agent's turn ends, after it wrote `tickets` (raw text as it is). */
async function stop(run: Run, tickets?: object[] | string): Promise<void> {
  if (tickets) {
    mkdirSync(path.join(run.worktreePath, '.emberline'), { recursive: true });
    writeFileSync(
      path.join(run.worktreePath, '.emberline', 'new-tickets.json'),
      typeof tickets === 'string' ? tickets : JSON.stringify({ tickets }),
    );
  }
  await hook(run, 'Stop');
}
const until = (status: GroupPlan['status']) =>
  expect.poll(async () => (await plans()).map((p) => p.status), { timeout: 5_000 }).toEqual([status]);

const dates = [
  { ref: 'page', project: 'web-shop', title: 'Show the dates', persona: 'ui_ux', dependsOn: ['api'] },
  { ref: 'api', project: 'order-api', title: 'Return the dates', persona: 'coder', body: 'Cents and dates' },
];

describe('a feature planned across a group', () => {
  it('waits as a proposal, and nothing is on a board before the person agrees', async () => {
    const { ticket, run } = await plan();
    // The project that uses the other one is the closest to the whole product.
    expect(ticket).toMatchObject({ projectId: frontend.id, persona: 'product_owner' });
    const prompt = await waitFile(`args-${run.id}`);
    expect(prompt).toContain('Show delivery dates');
    expect(prompt).toContain(`- \`web-shop\` (Web shop). Uses \`order-api\`. Folder: \`${frontend.path}\``);
    expect(prompt).toContain(`Folder: \`${backend.path}\``);
    await until('planning');
    expect((await act(ticket, 'add', { start: true })).json()).toMatchObject({
      error: 'plan_in_progress',
    });

    await stop(run, dates);
    await until('proposed');
    const [proposed] = await plans();
    expect(proposed!.title).toBe('Show delivery dates');
    expect(proposed!.tasks.map((x) => [x.title, x.projectId])).toEqual([
      ['Return the dates', backend.id],
      ['Show the dates', frontend.id],
    ]);
    expect(proposed!.tasks[1]!.after).toEqual([proposed!.tasks[0]!.id]);
    expect(await board(backend)).toEqual([]);
    expect((await board(frontend)).map((x) => x.id)).toEqual([ticket.id]);
    expect(t.runs.getRun(run.id).attention).toMatchObject({ reason: 'held', detail: 'The plan is ready' });
    const recovery: RunRecovery = (await api('GET', `/api/runs/${run.id}/recovery`)).json();
    expect(recovery.suggestions.map((s) => s.id)).toEqual(['open_group_plan']);
  });

  it('adds the tasks to their boards once, each waiting for the ones it needs, and starts the first', async () => {
    await api('PATCH', '/api/factory/settings', { autoPickupReady: true });
    const { ticket, run } = await plan();
    await stop(run, dates);
    await until('proposed');
    const both = await Promise.all([
      act(ticket, 'add', { start: true }),
      act(ticket, 'add', { start: true }),
    ]);
    expect(both.map((r) => r.statusCode).sort()).toEqual([200, 409]);

    const [first] = await board(backend);
    const second = (await board(frontend)).find((x) => x.id !== ticket.id)!;
    expect(first).toMatchObject({ title: 'Return the dates', body: 'Cents and dates', depth: 1 });
    expect(second).toMatchObject({ title: 'Show the dates', persona: 'ui_ux', status: 'ready' });
    expect(second.blockedBy.map((x) => x.id)).toEqual([first!.id]);
    await expect
      .poll(() =>
        t.runs
          .list()
          .filter((r) => r.id !== run.id)
          .map((r) => r.ticketId),
      )
      .toEqual([first!.id]);
    expect((await board(frontend)).find((x) => x.id === ticket.id)!.status).toBe('done');
    expect(await plans()).toEqual([]);
    expect(t.runs.getRun(run.id).attention).toBeNull();
  });

  it('merges a task started again by hand when the next one waits for it in another project', async () => {
    await api('PATCH', '/api/factory/settings', { autoPickupReady: true, requireCompletionSignal: false });
    const { ticket, run } = await plan();
    await stop(run, dates);
    await until('proposed');
    const [first, second] = (await act(ticket, 'add', { start: true })).json() as Ticket[];
    const runsOf = (x: Ticket) => t.runs.list().filter((r) => r.ticketId === x.id);
    await expect.poll(() => runsOf(first!)).toHaveLength(1);
    await waitFile(`token-${runsOf(first!)[0]!.id}`);
    // Its agent fails: nothing else is ready in this project, so its queue has ended.
    await t.runs.stop(runsOf(first!)[0]!.id, { source: 'user' });
    await t.tickets.switchAutoStart(backend.id, false);
    // The app looks for ended sessions every few seconds; no timer does that here.
    await expect
      .poll(
        async () => {
          await t.runs.reconcile();
          return runsOf(first!)[0]!.endedAt;
        },
        { timeout: 5_000 },
      )
      .not.toBeNull();
    const { run: again } = (await api('POST', `/api/tickets/${first!.id}/start`, {})).json() as { run: Run };
    await hook(again, 'SessionStart', { session_id: 'again' });
    await hook(again, 'UserPromptSubmit');
    writeFileSync(path.join(again.worktreePath, 'dates.txt'), 'dates');
    await hook(again, 'Stop');
    await expect.poll(() => runsOf(second!), { timeout: 10_000 }).toHaveLength(1);
    expect((await board(backend))[0]!.status).toBe('done');
  });

  it('adds only the chosen tasks, to the Backlog when they are not to start', async () => {
    const { ticket, run } = await plan();
    await stop(run, [
      { ref: 'a', project: 'order-api', title: 'A' },
      { ref: 'b', project: 'order-api', title: 'B', dependsOn: ['a'] },
      { ref: 'c', project: 'web-shop', title: 'C', dependsOn: ['b'] },
    ]);
    await until('proposed');
    const [proposed] = await plans();
    const ids = proposed!.tasks.filter((x) => x.title !== 'B').map((x) => x.id);
    expect((await act(ticket, 'add', { start: false, taskIds: ['gone'] })).json()).toMatchObject({
      error: 'plan_changed',
    });
    const added: Ticket[] = (await act(ticket, 'add', { start: false, taskIds: ids })).json();
    expect(added.map((x) => [x.title, x.status])).toEqual([
      ['A', 'backlog'],
      ['C', 'backlog'],
    ]);
    // C waited for B, which waited for A.
    expect(added[1]!.dependsOn).toEqual([added[0]!.id]);
    expect(t.runs.list()).toHaveLength(1);
  });

  it('asks once for a plan it cannot use, then leaves it to the person', async () => {
    const { ticket, run } = await plan();
    await stop(run, [{ project: 'payments', title: 'Pay' }]);
    expect(await waitFile(`lines-${run.id}`)).toContain('the group has no project "payments"');
    expect(t.runs.getRun(run.id).attention).toBeNull();
    await hook(run, 'UserPromptSubmit');
    await stop(run, '{ not json');
    await until('empty');
    await expect
      .poll(() => t.runs.getRun(run.id).attention)
      .toMatchObject({ reason: 'held', detail: 'No plan came out' });
    expect((await act(ticket, 'dismiss')).statusCode).toBe(200);
    expect(await plans()).toEqual([]);
    expect(await board(backend)).toEqual([]);
  });

  it('keeps the proposal when the agent only answers, and takes a new one in its place', async () => {
    const { ticket, run } = await plan();
    await stop(run, dates);
    await until('proposed');
    const ask = async (text: string) => {
      // The agent starts again with a token of its own; the old one is refused.
      rmSync(path.join(t.dir, `token-${run.id}`));
      const res = await api('POST', `/api/tickets/${ticket.id}/prompt`, { text });
      expect(res.statusCode).toBe(200);
      const to = (res.json() as { run: Run }).run;
      await until('planning');
      await hook(to, 'UserPromptSubmit');
      return to;
    };
    await stop(await ask('Why two tasks?'));
    await until('proposed');
    expect((await plans())[0]!.tasks).toHaveLength(2);
    await stop(await ask('One is enough'), [dates[1]!]);
    await until('proposed');
    expect((await plans())[0]!.tasks.map((x) => x.title)).toEqual(['Return the dates']);
  });

  it('adds nothing when a project of the plan has left the group', async () => {
    const third = await createProject('Landing');
    await api('PATCH', `/api/project-groups/${group.id}`, {
      projectIds: [backend.id, frontend.id, third.id],
    });
    const { ticket, run } = await plan();
    await stop(run, dates);
    await until('proposed');
    await api('PATCH', `/api/project-groups/${group.id}/projects/${frontend.id}`, { uses: [] });
    await api('PATCH', `/api/project-groups/${group.id}`, { projectIds: [frontend.id, third.id] });
    expect((await act(ticket, 'add', { start: false })).json()).toMatchObject({
      error: 'plan_project_left',
    });
    expect(await board(backend)).toEqual([]);
    const page = (await plans())[0]!.tasks.find((x) => x.projectId === frontend.id)!;
    expect((await act(ticket, 'add', { start: false, taskIds: [page.id] })).statusCode).toBe(200);
  });

  it('is made in a project that may use the cloud, which is not told the folder of one that may not', async () => {
    writeProjectSettings(t.db, frontend.id, { localOnly: true });
    const { ticket, run } = await plan();
    expect(ticket.projectId).toBe(backend.id);
    const prompt = await waitFile(`args-${run.id}`);
    expect(prompt).toContain('It allows only local models, so do not read its folder.');
    expect(prompt).not.toContain(frontend.path);
  });
});

describe('reading a plan', () => {
  const draft = (title: string, project: string, extra: object = {}) => ({
    title,
    project,
    body: '',
    persona: 'coder' as const,
    priority: 1 as const,
    ...extra,
  });

  it('points at tasks that exist, and drops what cannot be', async () => {
    const there: Ticket = (
      await api('POST', `/api/projects/${backend.id}/tickets`, { title: 'Return the dates' })
    ).json();
    const { tasks, dropped } = readPlan(t.db, group, [
      draft('Return the dates', 'order-api', { ref: 'api' }),
      draft('Page', 'web-shop', { ref: 'page', dependsOn: ['api', 'mail', `order-api/${there.key}`] }),
      draft('Mail', 'web-shop', { ref: 'letters', dependsOn: ['page'] }),
    ]);
    expect(tasks.map((x) => [x.title, x.waitsFor])).toEqual([
      ['Page', [there.id]],
      ['Mail', []],
    ]);
    expect(dropped).toEqual([
      '"Return the dates" exists already',
      '"Page" waits for "mail", which does not exist',
    ]);
  });

  it('breaks circles and gives a plan without any order the usual one in each project', () => {
    const circle = readPlan(t.db, group, [
      draft('A', 'order-api', { ref: 'a', dependsOn: ['b'] }),
      draft('B', 'web-shop', { ref: 'b', dependsOn: ['a'] }),
    ]);
    expect(circle.tasks.flatMap((x) => x.after)).toHaveLength(1);
    const plain = readPlan(t.db, group, [
      draft('Check', 'web-shop', { persona: 'qa' }),
      draft('Build', 'web-shop'),
      draft('Endpoint', 'order-api'),
    ]);
    const id = (title: string) => plain.tasks.find((x) => x.title === title)!;
    expect(id('Check').after).toEqual([id('Build').id]);
    expect(id('Endpoint').after).toEqual([]);
  });

  it('hands on what a task left out waited for', () => {
    const task = (id: string, after: string[], waitsFor: string[] = []) => ({
      id,
      after,
      waitsFor,
      projectId: 'p',
      title: id,
      body: '',
      persona: 'coder' as const,
      priority: 1 as const,
    });
    const left = chosenTasks(
      [task('a', []), task('b', ['a'], ['t1']), task('c', ['b']), task('d', ['c'])],
      new Set(['a', 'd']),
    );
    expect(left.map((x) => [x.id, x.after, x.waitsFor])).toEqual([
      ['a', [], []],
      ['d', ['a'], ['t1']],
    ]);
  });
});
