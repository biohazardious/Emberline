import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import {
  GROUP_CONTEXT_HEADING,
  GROUP_CONTEXT_MAX,
  type ProjectGroup,
  type Run,
  type Ticket,
  type TicketExport,
  withoutProjectSummary,
} from '@emberline/protocol';
import { PtydServer } from '@emberline/ptyd/server';
import { eq } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { projectGroupMembers, tickets as ticketRows } from './db/schema.js';
import { groupContext } from './project-groups/context.js';
import { authHeaders, createTestApp, setupAndLogin, type TestApp } from './test-utils.js';

let t: TestApp;
let cookie: string;

beforeEach(async () => {
  t = await createTestApp();
  cookie = await setupAndLogin(t.app);
});
afterEach(() => t.close());

const api = (method: 'GET' | 'POST' | 'PATCH' | 'DELETE', url: string, payload?: object) =>
  t.app.inject({ method, url, payload, headers: authHeaders(cookie) });

type TestProject = { id: string; name: string; path: string };

async function createProject(name: string, description = ''): Promise<TestProject> {
  const res = await api('POST', '/api/projects', { name, description, initGit: false });
  const { project } = res.json() as { project: TestProject };
  const git = (...args: string[]) => execFileSync('git', ['-C', project.path, ...args]);
  git('init', '-q', '-b', 'main');
  git('-c', 'user.email=t@example.com', '-c', 'user.name=t', 'commit', '-q', '--allow-empty', '-m', 'init');
  return project;
}

const createTicket = async (projectId: string, title: string, status = 'backlog'): Promise<Ticket> =>
  (await api('POST', `/api/projects/${projectId}/tickets`, { title, status })).json();
const getTicket = async (id: string): Promise<Ticket> => (await api('GET', `/api/tickets/${id}`)).json();
const waitFor = (ticket: Ticket, ...others: Ticket[]) =>
  api('PATCH', `/api/tickets/${ticket.id}`, { dependsOn: others.map((o) => o.id) });

async function createGroup(name: string, ...members: TestProject[]): Promise<ProjectGroup> {
  const res = await api('POST', '/api/project-groups', { name, projectIds: members.map((p) => p.id) });
  expect(res.statusCode).toBe(201);
  return res.json();
}
const patchGroup = (group: ProjectGroup, body: object) =>
  api('PATCH', `/api/project-groups/${group.id}`, body);
const patchMember = (group: ProjectGroup, project: TestProject, body: object) =>
  api('PATCH', `/api/project-groups/${group.id}/projects/${project.id}`, body);

/** A merged task as the summary reads it: done, with what its agent signalled. */
function finish(ticket: Ticket, summary: string, handoff: string): void {
  t.db
    .update(ticketRows)
    .set({
      status: 'done',
      completion: { runId: 'gone', summary, handoff, blockers: [], at: new Date().toISOString() },
    })
    .where(eq(ticketRows.id, ticket.id))
    .run();
}

const told = (project: TestProject) => groupContext(t.db, project.id, { memory: true });

describe('project groups', () => {
  it('keeps a name, and for each project what it is for, its contract file and what it uses', async () => {
    const backend = await createProject('Backend', 'The API\nand its data');
    const frontend = await createProject('Frontend');
    const group = await createGroup('Shop', backend, frontend);
    expect(group.projects.find((p) => p.projectId === backend.id)?.role).toBe('The API and its data');

    expect((await patchGroup(group, { name: 'Web shop' })).statusCode).toBe(200);
    await patchMember(group, backend, { contractFile: 'docs/openapi.yaml' });
    await patchMember(group, frontend, { role: 'The web client', uses: [backend.id] });
    const [stored] = (await api('GET', '/api/project-groups')).json() as ProjectGroup[];
    expect(stored).toMatchObject({ name: 'Web shop' });
    expect(stored!.projects).toEqual(
      expect.arrayContaining([
        { projectId: backend.id, role: 'The API and its data', contractFile: 'docs/openapi.yaml', uses: [] },
        { projectId: frontend.id, role: 'The web client', contractFile: '', uses: [backend.id] },
      ]),
    );
  });

  it('refuses a second group for a project, an unknown project, and using a project outside the group', async () => {
    const a = await createProject('A');
    const b = await createProject('B');
    const group = await createGroup('One', a);
    const second = await api('POST', '/api/project-groups', { name: 'Two', projectIds: [a.id, b.id] });
    expect(second.statusCode).toBe(409);
    expect(second.json()).toMatchObject({
      error: 'project_in_group',
      message: 'A is already in the group One.',
    });
    // Nothing of the refused group is left.
    expect((await api('GET', '/api/project-groups')).json()).toHaveLength(1);
    expect((await patchGroup(group, { projectIds: [a.id, 'nope'] })).statusCode).toBe(404);
    expect((await patchMember(group, a, { uses: [b.id] })).statusCode).toBe(400);
    expect((await patchMember(group, a, { uses: [a.id] })).statusCode).toBe(400);
    expect((await patchMember(group, b, { role: 'x' })).statusCode).toBe(404);
  });

  it.each(['/etc/passwd', '../other/api.yaml', 'docs/../../x', '~/x', 'C:\\x', 'a\nb', 'docs//x', './x'])(
    'refuses %j as a contract file',
    async (contractFile) => {
      const a = await createProject('A');
      const group = await createGroup('One', a);
      expect((await patchMember(group, a, { contractFile })).statusCode).toBe(400);
    },
  );

  it('leaves projects and tasks alone when the group is deleted', async () => {
    const a = await createProject('A');
    const task = await createTicket(a.id, 'Stay');
    const group = await createGroup('One', a);
    expect((await api('DELETE', `/api/project-groups/${group.id}`)).statusCode).toBe(200);
    expect((await getTicket(task.id)).title).toBe('Stay');
    expect(t.db.select().from(projectGroupMembers).all()).toEqual([]);
    expect((await api('DELETE', `/api/project-groups/${group.id}`)).statusCode).toBe(404);
  });
});

describe('what a task is told about its group', () => {
  it('has the projects it uses with their contract and latest work, then the others', async () => {
    const [backend, frontend, landing, outside] = [
      await createProject('Backend', 'The API'),
      await createProject('Frontend'),
      await createProject('Landing', 'The public page'),
      await createProject('Outside', 'Not related'),
    ] as [TestProject, TestProject, TestProject, TestProject];
    const group = await createGroup('Shop', backend, frontend, landing);
    await patchMember(group, backend, { contractFile: 'docs/openapi.yaml' });
    await patchMember(group, frontend, { uses: [backend.id] });
    finish(await createTicket(backend.id, 'Orders endpoint'), 'Added POST /orders', 'Send cents');
    finish(await createTicket(landing.id, 'Hero'), 'New hero', 'none');

    const text = told(frontend);
    const at = (part: string) => {
      expect(text).toContain(part);
      return text.indexOf(part);
    };
    expect(text).toContain('- Backend: The API.');
    expect(text).toContain(`Folder: \`${backend.path}\``);
    expect(text).toContain('`docs/openapi.yaml`');
    expect(text).toContain('Address: `$EMBERLINE_URL_BACKEND`.');
    expect(text).toContain('Orders endpoint: Added POST /orders\n    Handoff: Send cents');
    expect(at('Handoff: Send cents')).toBeLessThan(at('- Landing: The public page.'));
    // Not used, so only that it exists.
    expect(text).not.toContain('New hero');
    expect(text).not.toContain('Not related');
    expect(told(backend)).toContain('- Frontend (uses this project)');
    expect(told(outside)).toBe('');
    // What Project settings shows is what a task would get.
    const shown = (await api('GET', `/api/projects/${frontend.id}/summary`)).json() as { text: string };
    expect(shown.text).toBe(text);
  });

  it('stays within its limit with many projects and long texts', async () => {
    const all: TestProject[] = [];
    for (let i = 0; i < 20; i += 1) all.push(await createProject(`Service ${i}`, 'd'.repeat(150)));
    const group = await createGroup('Many', ...all);
    await patchMember(group, all[0]!, { uses: all.slice(1, 4).map((p) => p.id) });
    for (const used of all.slice(1, 4))
      finish(await createTicket(used.id, 'Big'), 's'.repeat(4000), 'h'.repeat(4000));
    const text = told(all[0]!);
    expect(text.length).toBeLessThanOrEqual(GROUP_CONTEXT_MAX);
    for (const used of all.slice(1, 4)) expect(text).toContain(`- ${used.name}:`);
  });

  it('never gives the work of a local-only project to one that also uses the cloud', async () => {
    const vault = await createProject('Vault', 'Keeps secrets');
    const web = await createProject('Web');
    const group = await createGroup('Shop', vault, web);
    await patchMember(group, vault, { contractFile: 'docs/vault.yaml' });
    await patchMember(group, web, { uses: [vault.id] });
    await patchMember(group, vault, { uses: [web.id] });
    const secret = await createTicket(vault.id, 'Secret task');
    const waiting = await createTicket(web.id, 'Waits');
    await waitFor(waiting, secret);
    finish(secret, 'Private summary', 'Private handoff');
    finish(await createTicket(web.id, 'Public task'), 'Public summary', '');
    await api('PATCH', `/api/projects/${vault.id}/settings`, { localOnly: true });

    const text = groupContext(t.db, web.id, { memory: true, dependsOn: [secret.id] });
    expect(text).toContain('- Vault (uses this project): Keeps secrets.');
    for (const hidden of ['Secret task', 'Private', vault.path, 'vault.yaml'])
      expect(text).not.toContain(hidden);
    // The other way round nothing leaves the user's own servers.
    expect(told(vault)).toContain('Public summary');
  });
});

describe('tasks that wait for another project', () => {
  const pair = async () => {
    const backend = await createProject('Backend');
    const frontend = await createProject('Frontend');
    const group = await createGroup('Shop', backend, frontend);
    const api14 = await createTicket(backend.id, 'Orders endpoint', 'ready');
    const page = await createTicket(frontend.id, 'Order page', 'ready');
    return { backend, frontend, group, api14, page };
  };

  it('accepts a task of the group by its id, names its project, and refuses circles and other projects', async () => {
    const { backend, group, api14, page } = await pair();
    const outside = await createProject('Outside');
    const foreign = await createTicket(outside.id, 'Foreign');
    const res = await waitFor(page, api14);
    expect(res.statusCode).toBe(200);
    expect((res.json() as Ticket).blockedBy).toMatchObject([
      { id: api14.id, otherProject: { id: backend.id, name: 'Backend' } },
    ]);
    expect((await waitFor(page, foreign)).statusCode).toBe(400);
    expect((await waitFor(api14, page)).json()).toMatchObject({ error: 'dependency_cycle' });
    const offered = (await api('GET', `/api/project-groups/${group.id}/tickets`)).json() as Ticket[];
    expect(offered.map((x) => x.id).sort()).toEqual([api14.id, page.id].sort());
    const doc = (await api('GET', `/api/projects/${page.projectId}/tickets/export?format=json`)).json();
    expect((doc as TicketExport).tickets[0]?.dependsOn).toEqual([`${api14.key} (Backend)`]);
  });

  it('asks before a project leaves while tasks still wait, then ends only those links and starts nothing', async () => {
    const { backend, frontend, group, api14, page } = await pair();
    const own = await createTicket(frontend.id, 'Own', 'ready');
    await waitFor(page, api14, own);
    const refused = await patchGroup(group, { projectIds: [frontend.id] });
    expect(refused.statusCode).toBe(409);
    expect(refused.json()).toMatchObject({
      error: 'tasks_waiting',
      waits: [{ key: page.key, project: 'Frontend', dependsOnKey: api14.key, dependsOnProject: 'Backend' }],
    });
    expect((await api('DELETE', `/api/project-groups/${group.id}`)).statusCode).toBe(409);
    expect((await api('DELETE', `/api/projects/${backend.id}`)).statusCode).toBe(409);
    expect((await getTicket(page.id)).dependsOn).toHaveLength(2);

    expect((await patchGroup(group, { projectIds: [frontend.id], dropWaits: true })).statusCode).toBe(200);
    expect((await getTicket(page.id)).dependsOn).toEqual([own.id]);
    expect(t.runs.list()).toEqual([]);
  });

  it('deletes a project others wait for once that is agreed to', async () => {
    const { backend, api14, page } = await pair();
    await waitFor(page, api14);
    const res = await api('DELETE', `/api/projects/${backend.id}?dropWaits=1`);
    expect(res.statusCode).toBe(200);
    expect((await getTicket(page.id)).dependsOn).toEqual([]);
    expect(t.runs.list()).toEqual([]);
  });

  describe('with agents', () => {
    let ptyd: PtydServer;
    beforeEach(async () => {
      const claude = path.join(t.dir, 'fake-claude.sh');
      // Written whole and then renamed: the test reads the file as soon as it exists.
      writeFileSync(
        claude,
        `#!/bin/sh\nprintf '%s\\n' "$@" > "${t.dir}/.args-$EMBERLINE_RUN_ID"\nmv "${t.dir}/.args-$EMBERLINE_RUN_ID" "${t.dir}/args-$EMBERLINE_RUN_ID"\nread line\n`,
        { mode: 0o755 },
      );
      t.config.claudeCommand = claude;
      ptyd = new PtydServer({ socketPath: t.config.ptydSocket });
      await ptyd.listen();
      t.ptyd.start();
      await t.ptyd.waitUntilConnected();
    });
    afterEach(() => ptyd.close());

    /** Everything the agent was started with. */
    const given = async (run: Run): Promise<string> => {
      const file = path.join(t.dir, `args-${run.id}`);
      await expect.poll(() => existsSync(file), { timeout: 5_000 }).toBe(true);
      return readFileSync(file, 'utf8');
    };
    const runOf = async (ticket: Ticket): Promise<Run> => {
      await expect
        .poll(() => t.runs.list().some((r) => r.ticketId === ticket.id), { timeout: 5_000 })
        .toBe(true);
      return t.runs.list().find((r) => r.ticketId === ticket.id)!;
    };
    const start = async (ticket: Ticket): Promise<Run> => {
      const res = await api('POST', `/api/tickets/${ticket.id}/start`, {});
      expect(res.statusCode).toBe(201);
      return (res.json() as { run: Run }).run;
    };

    it('starts the waiting task in its own project with the handoff once the other is done', async () => {
      const { frontend, api14, page } = await pair();
      await api('PATCH', '/api/factory/settings', { autoPickupReady: true });
      await api('PATCH', `/api/projects/${frontend.id}/summary`, { mode: 'off' });
      await waitFor(page, api14);
      finish(api14, 'Added POST /orders', 'Send cents');
      t.db.update(ticketRows).set({ status: 'review' }).where(eq(ticketRows.id, api14.id)).run();
      await api('PATCH', `/api/tickets/${api14.id}`, { status: 'done' });
      const run = await runOf(page);
      expect(run.projectId).toBe(frontend.id);
      const prompt = await given(run);
      // The handoff comes also with the summary switched off.
      expect(prompt).toContain(`${api14.key} (Backend): Orders endpoint`);
      expect(prompt).toContain('Handoff: Send cents');
      expect(prompt).not.toContain('### Projects this one uses');
    });

    it('gives a task its group, which is no part of the task itself', async () => {
      const { page } = await pair();
      const run = await start(page);
      expect(await given(run)).toContain(GROUP_CONTEXT_HEADING);
      // Told of the other folders only, an agent took the main folder of its project for its own.
      expect(await given(run)).toContain('Write your files in the folder you started in');
      expect(withoutProjectSummary(t.runs.get(run.id).prompt)).not.toContain(GROUP_CONTEXT_HEADING);
    });

    it('gives a task the instructions of its group and the skills of both, kept out of the task and its commits', async () => {
      const { group, frontend, page } = await pair();
      const guidance = `/api/project-groups/${group.id}/guidance`;
      await api('POST', `${guidance}/files`, { files: [{ name: 'rules.md', content: 'Prices in cents.' }] });
      const text = '---\nname: pdf\ndescription: For PDF files\n---\nSteps.';
      const dataBase64 = Buffer.from(text).toString('base64');
      await api('POST', `${guidance}/skills`, { files: [{ path: 'pdf/SKILL.md', dataBase64 }] });
      const own = '---\nname: mail\ndescription: For mails\n---\nOwn steps.';
      await api('POST', `/api/projects/${frontend.id}/skills`, {
        files: [{ path: 'SKILL.md', dataBase64: Buffer.from(own).toString('base64') }],
      });
      await api('PATCH', `/api/projects/${frontend.id}/summary`, { mode: 'off' });
      const run = await start(page);
      const prompt = await given(run);
      expect(prompt).toContain('- `.emberline/project/skills/mail/SKILL.md`: For mails');
      expect(prompt).toContain('### rules.md\n\nPrices in cents.');
      expect(prompt).toContain('- `.emberline/group/skills/pdf/SKILL.md`: For PDF files');
      expect(prompt).not.toContain('Steps.');
      const { worktreePath, prompt: stored } = t.runs.get(run.id);
      expect(stored).not.toContain('Prices in cents.');
      const folder = path.join(worktreePath, '.emberline/group/skills');
      expect(prompt).toContain(worktreePath);
      expect(readFileSync(path.join(folder, 'pdf/SKILL.md'), 'utf8')).toBe(text);
      expect(readFileSync(path.join(worktreePath, '.emberline/project/skills/mail/SKILL.md'), 'utf8')).toBe(
        own,
      );
      expect(execFileSync('git', ['-C', worktreePath, 'status', '--porcelain'], { encoding: 'utf8' })).toBe(
        '',
      );
    });

    it('takes the group out of runs that were queued before their project left', async () => {
      const { backend, frontend, group, api14, page } = await pair();
      const staying = await createProject('Landing');
      await patchGroup(group, { projectIds: [backend.id, frontend.id, staying.id] });
      await patchMember(group, staying, { uses: [backend.id] });
      await patchMember(group, frontend, { uses: [backend.id] });
      await waitFor(page, api14);
      finish(api14, 'Backend summary', 'Backend handoff');
      const stays = await createTicket(staying.id, 'Hero', 'ready');
      // The one place is taken, so the next runs wait in the queue.
      const busy = await createProject('Busy');
      await api('PATCH', '/api/scheduler', { maxConcurrentRuns: 1 });
      await given(await start(await createTicket(busy.id, 'Takes the place', 'ready')));
      const [left, kept] = [await start(page), await start(stays)];
      expect(t.runs.get(left.id).state).toBe('queued');
      expect(t.runs.get(left.id).prompt).toContain('Backend handoff');
      expect(t.runs.get(kept.id).prompt).toContain('Backend summary');

      // Backend stays with Landing; Frontend leaves both.
      expect((await patchGroup(group, { projectIds: [backend.id, staying.id] })).statusCode).toBe(200);
      await api('PATCH', '/api/scheduler', { maxConcurrentRuns: 3 });
      const prompt = await given(left);
      expect(prompt).toContain('Order page');
      for (const secret of ['Backend', backend.path]) expect(prompt).not.toContain(secret);
      expect(t.runs.get(left.id).prompt).not.toContain('Backend');
      const other = await given(kept);
      expect(other).toContain('Backend summary');
      expect(other).not.toContain('Frontend');
    });
  });
});
