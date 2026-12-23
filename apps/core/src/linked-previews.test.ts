/**
 * Previews of a group's projects that run together (runs/linked-previews.ts), with real servers: the
 * used projects start from main first, the app gets their addresses, one preview serves everyone who
 * uses it, and what nobody started by hand stops with the last one.
 */
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import {
  AgentPreviewResponse,
  MainPreviewStatus,
  previewUrlVariables,
  type ProjectGroup,
  RunPreviewStatus,
} from '@emberline/protocol';
import { PtydServer } from '@emberline/ptyd/server';
import { eq } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { runs as runRows } from './db/schema.js';
import { shortOfMemory, zfsCacheToGiveBack } from './runs/linked-previews.js';
import { authHeaders, createTestApp, setupAndLogin, type TestApp } from './test-utils.js';

type TestProject = { id: string; name: string; path: string };

const GIB = 1024 ** 3;

let t: TestApp;
let ptydServer: PtydServer;
let cookie: string;

beforeEach(async () => {
  t = await createTestApp({
    // Below the ports the system gives to outgoing connections, which other test files make.
    previewPorts: { runner: { first: 21_300, last: 21_324 }, docker: { first: 21_325, last: 21_349 } },
  });
  t.runs.composePreviewTiming = {
    upTimeoutMs: 5_000,
    readyTimeoutMs: 8_000,
    pollMs: 30,
    stopSettleMs: 1_000,
    cancelRetryMs: 100,
  };
  t.runs.previewRoom.parallel = 3;
  t.runs.previewRoom.memory = () => ({ free: 8 * GIB, total: 16 * GIB });
  ptydServer = new PtydServer({ socketPath: t.config.ptydSocket });
  await ptydServer.listen();
  t.ptyd.start();
  await t.ptyd.waitUntilConnected();
  cookie = await setupAndLogin(t.app);
});
afterEach(async () => {
  await ptydServer.close();
  await t.close();
});

const api = (method: 'GET' | 'POST' | 'PATCH' | 'DELETE', url: string, payload?: object) =>
  t.app.inject({
    method,
    url,
    ...(method === 'POST' || method === 'PATCH' ? { payload: payload ?? {} } : {}),
    headers: authHeaders(cookie),
  });

/** Answers its name and version, and what each project it uses answers. */
const server = (name: string, version = 1) => `
import http from 'node:http';
const used = Object.entries(process.env).filter(([k]) => k.startsWith('EMBERLINE_URL_')).sort();
http.createServer(async (req, res) => {
  try {
    const parts = await Promise.all(used.map(async ([, url]) => (await fetch(url)).text()));
    res.end(['${name} v${version}', ...parts].join(' < '));
  } catch (error) { res.statusCode = 502; res.end(String(error)); }
}).listen(process.env.PORT);
`;
const BROKEN = "console.error('no database here'); process.exit(3);";

function commit(project: TestProject, files: Record<string, string>): void {
  for (const [name, text] of Object.entries(files)) writeFileSync(path.join(project.path, name), text);
  const git = (...args: string[]) => execFileSync('git', ['-C', project.path, ...args]);
  git('add', '-A');
  git('-c', 'user.email=t@example.com', '-c', 'user.name=t', 'commit', '-q', '--allow-empty', '-m', 'work');
}

async function createProject(name: string, code: string | null = server(name)): Promise<TestProject> {
  const { project } = (await api('POST', '/api/projects', { name, initGit: false })).json() as {
    project: TestProject;
  };
  execFileSync('git', ['-C', project.path, 'init', '-q', '-b', 'main']);
  commit(
    project,
    code === null
      ? {}
      : { 'server.mjs': code, 'package.json': JSON.stringify({ scripts: { dev: 'node server.mjs' } }) },
  );
  return project;
}

/** A group in which each project uses the ones named after it. */
async function group(...links: [TestProject, ...TestProject[]][]): Promise<ProjectGroup> {
  const projectIds = [...new Set(links.flat().map((p) => p.id))];
  const created = (
    await api('POST', '/api/project-groups', { name: 'Shop', projectIds })
  ).json() as ProjectGroup;
  for (const [project, ...uses] of links) await setUses(created, project, ...uses);
  return created;
}
const setUses = async (g: ProjectGroup, project: TestProject, ...uses: TestProject[]) =>
  expect(
    (
      await api('PATCH', `/api/project-groups/${g.id}/projects/${project.id}`, {
        uses: uses.map((u) => u.id),
      })
    ).statusCode,
  ).toBe(200);

const main = async (p: TestProject) =>
  MainPreviewStatus.parse((await api('GET', `/api/projects/${p.id}/preview`)).json());
const startMain = (p: TestProject, body?: object) => api('POST', `/api/projects/${p.id}/preview/start`, body);
const stopMain = (p: TestProject) => api('POST', `/api/projects/${p.id}/preview/stop`);
const restart = (p: TestProject) => api('POST', `/api/projects/${p.id}/preview/restart`);
const newRun = async (p: TestProject) => (await t.runs.enqueue({ projectId: p.id, prompt: 'x' })).id;
const run = async (id: string) =>
  RunPreviewStatus.parse((await api('GET', `/api/runs/${id}/preview`)).json());
const startRun = (id: string, body?: object) => api('POST', `/api/runs/${id}/preview/start`, body);
const stopRun = (id: string) => api('POST', `/api/runs/${id}/preview/stop`);

type Read = () => Promise<{ status: string; error: string | null; logs: string | null }>;
/** Waits for a status; a preview that failed instead says why. */
const until = (read: Read, status: string) =>
  expect
    .poll(
      async () => {
        const now = await read();
        return now.status === 'failed' && status !== 'failed' ? `${now.error}\n${now.logs}` : now.status;
      },
      { timeout: 15_000 },
    )
    .toBe(status);
/** What the page at `port` says, once its server listens. */
const page = async (port: number | null, text: string) =>
  expect
    .poll(
      () =>
        fetch(`http://localhost:${port}/`).then(
          (r) => r.text(),
          () => '',
        ),
      { timeout: 10_000 },
    )
    .toBe(text);

describe('previews of projects that use each other', { timeout: 40_000 }, () => {
  it("a task's preview starts the API from main and shows its data; both stop together", async () => {
    const [web, apiProject] = [await createProject('Web'), await createProject('API')];
    await group([web, apiProject]);
    const id = await newRun(web);
    expect((await run(id)).uses).toMatchObject([
      { name: 'API', status: 'stopped', variable: 'EMBERLINE_URL_API' },
    ]);
    const started = await startRun(id);
    expect(started.json()).toMatchObject({ status: 'starting', kind: 'command' });
    await until(() => run(id), 'running');

    const preview = await run(id);
    await page(preview.port, 'Web v1 < API v1');
    const used = await main(apiProject);
    expect(used).toMatchObject({ status: 'running', kind: 'command', usedBy: ['Web'] });
    expect(preview.uses).toMatchObject([{ status: 'running', url: used.url }]);

    await stopRun(id);
    await until(() => main(apiProject), 'stopped');
  });

  it('main works the same way, and what the API uses starts before it', async () => {
    const [web, apiProject, users] = [
      await createProject('Web'),
      await createProject('API'),
      await createProject('Users'),
    ];
    await group([web, apiProject], [apiProject, users]);
    expect((await startMain(web)).json()).toMatchObject({ status: 'starting', kind: 'command' });
    await until(() => main(web), 'running');
    await page((await main(web)).port, 'Web v1 < API v1 < Users v1');
    // Told only the addresses it uses itself.
    expect((await main(web)).uses).toMatchObject([
      { name: 'Users', variable: null },
      { name: 'API', variable: 'EMBERLINE_URL_API' },
    ]);
    await stopMain(web);
    await until(() => main(apiProject), 'stopped');
    await until(() => main(users), 'stopped');
  });

  it('one API serves two previews until the last stops; one started by a person stays', async () => {
    const [web, apiProject] = [await createProject('Web'), await createProject('API')];
    await group([web, apiProject]);
    const [a, b] = [await newRun(web), await newRun(web)];
    await startRun(a);
    await startRun(b);
    await until(() => run(a), 'running');
    await until(() => run(b), 'running');
    const { port, terminalId } = await main(apiProject);
    await stopRun(a);
    await t.runs.previewsReleased();
    expect(await main(apiProject)).toMatchObject({ status: 'running', port, terminalId });
    await stopRun(b);
    await until(() => main(apiProject), 'stopped');

    await startMain(apiProject);
    await until(() => main(apiProject), 'running');
    const own = await main(apiProject);
    await startRun(a);
    await until(() => run(a), 'running');
    expect((await main(apiProject)).terminalId).toBe(own.terminalId);
    await stopRun(a);
    await t.runs.previewsReleased();
    expect(await main(apiProject)).toMatchObject({ status: 'running', terminalId: own.terminalId });
  });

  it('a run that goes, or whose server ends by itself, lets go of the API too', async () => {
    const [web, apiProject] = [await createProject('Web'), await createProject('API')];
    await group([web, apiProject]);
    const id = await newRun(web);
    await startRun(id);
    await until(() => run(id), 'running');
    await t.ptyd.get().remove((await run(id)).terminalId!);
    await t.runs.previewsReleased();
    expect((await main(apiProject)).status).toBe('stopped');

    await startRun(id);
    await until(() => run(id), 'running');
    await t.runs.remove(id);
    await t.runs.previewsReleased();
    expect((await main(apiProject)).status).toBe('stopped');
  });

  it('an API that does not start fails the preview with its name and output; it starts without it on request', async () => {
    const [web, apiProject] = [await createProject('Web'), await createProject('API', BROKEN)];
    await group([web, apiProject]);
    const id = await newRun(web);
    await startRun(id);
    await until(() => run(id), 'failed');
    const failed = await run(id);
    expect(failed.error).toBe(
      'API, which this project uses, did not start: the command `npm run dev` stopped',
    );
    expect(failed.logs).toContain('no database here');
    expect(failed.uses).toMatchObject([{ name: 'API', status: 'failed' }]);

    expect((await startRun(id, { alone: true })).json()).toMatchObject({ status: 'running' });
    await page((await run(id)).port, 'Web v1');

    await startMain(web);
    await until(() => main(web), 'failed');
    expect((await main(web)).error).toContain('API, which this project uses');
    await startMain(web, { alone: true });
    await until(() => main(web), 'running');
  });

  it('Stop while the API still starts ends both', async () => {
    const slow = "setTimeout(() => {}, 60_000); console.log('warming up');";
    const [web, apiProject] = [await createProject('Web'), await createProject('API', slow)];
    await group([web, apiProject]);
    const id = await newRun(web);
    await startRun(id);
    await until(() => main(apiProject), 'starting');
    expect((await stopRun(id)).json()).toMatchObject({ status: 'stopped' });
    await expect
      .poll(
        async () => {
          await t.runs.previewsReleased();
          return (await main(apiProject)).status;
        },
        { timeout: 10_000 },
      )
      .toBe('stopped');
    expect((await t.ptyd.get().list()).sessions.filter((s) => s.meta.previewPort)).toEqual([]);
  });

  it('a merge into the API restarts it from the new main on the same port, for who uses it', async () => {
    const [web, apiProject] = [await createProject('Web'), await createProject('API')];
    await group([web, apiProject]);
    const id = await newRun(web);
    await startRun(id);
    await until(() => run(id), 'running');
    const { port } = await main(apiProject);
    commit(apiProject, { 'server.mjs': server('API', 2) });
    await t.runs.mainPreviews.refresh(apiProject.id);
    expect(await main(apiProject)).toMatchObject({ status: 'running', port, usedBy: ['Web'] });
    await page((await run(id)).port, 'Web v1 < API v2');
    // What the preview writes stays out of the main workspace.
    expect(execFileSync('git', ['-C', apiProject.path, 'status', '--porcelain']).toString()).toBe('');
  });

  it('a restart takes in edits that are not committed, at the same address, for who uses it', async () => {
    const [web, apiProject] = [await createProject('Web'), await createProject('API')];
    await group([web, apiProject]);
    await startMain(web);
    await until(() => main(web), 'running');
    const [before, webBefore] = [await main(apiProject), await main(web)];
    const git = (...args: string[]) => execFileSync('git', ['-C', apiProject.path, ...args]).toString();
    const [head, ref] = [git('rev-parse', 'HEAD'), git('for-each-ref')];

    const edit = (version: number, extra: Record<string, string> = {}) => {
      const files = { 'server.mjs': `import './extra.mjs';${server('API', version)}`, ...extra };
      for (const [name, text] of Object.entries(files)) writeFileSync(path.join(apiProject.path, name), text);
    };
    edit(2, { 'extra.mjs': '' });
    expect((await restart(apiProject)).json()).toMatchObject({ status: 'starting' });
    await until(() => main(apiProject), 'running');
    expect(await main(apiProject)).toMatchObject({ port: before.port, usedBy: ['Web'] });
    // The app itself went on, and finds the API where it was.
    expect((await main(web)).terminalId).toBe(webBefore.terminalId);
    await page(webBefore.port, 'Web v1 < API v2');
    // The edits are where the person left them, in no commit.
    expect(git('status', '--porcelain')).toBe(' M server.mjs\n?? extra.mjs\n');
    expect([git('rev-parse', 'HEAD'), git('for-each-ref')]).toEqual([head, ref]);

    // An edit that is taken back is gone from the preview too.
    git('checkout', '-q', '--', 'server.mjs');
    rmSync(path.join(apiProject.path, 'extra.mjs'));
    await restart(apiProject);
    await until(() => main(apiProject), 'running');
    await page(webBefore.port, 'Web v1 < API v1');
    expect(
      existsSync(
        path.join(
          t.config.workspacesDir,
          '.worktrees',
          path.basename(apiProject.path),
          'main-preview/extra.mjs',
        ),
      ),
    ).toBe(false);

    await stopMain(web);
    await until(() => main(apiProject), 'stopped');
  });

  it('Restart leaves the projects it uses running; Restart all takes them along', async () => {
    const [web, apiProject] = [await createProject('Web'), await createProject('API')];
    await group([web, apiProject]);
    const id = await newRun(web);
    await startRun(id);
    await until(() => run(id), 'running');
    const [own, used] = [await run(id), await main(apiProject)];
    writeFileSync(path.join(apiProject.path, 'server.mjs'), server('API', 2));

    await startRun(id);
    await until(() => run(id), 'running');
    expect((await run(id)).terminalId).not.toBe(own.terminalId);
    expect((await main(apiProject)).terminalId).toBe(used.terminalId);
    await page((await run(id)).port, 'Web v1 < API v1');

    await startRun(id, { fresh: true });
    await until(() => run(id), 'running');
    expect((await main(apiProject)).port).toBe(used.port);
    await page((await run(id)).port, 'Web v1 < API v2');

    await startMain(web);
    await until(() => main(web), 'running');
    writeFileSync(path.join(apiProject.path, 'server.mjs'), server('API', 3));
    await startMain(web, { fresh: true });
    await until(() => main(web), 'running');
    await page((await main(web)).port, 'Web v1 < API v3');
    // The task's preview uses the same one.
    await page((await run(id)).port, 'Web v1 < API v3');
  });

  it('one that failed after an edit comes back at its address with the next restart', async () => {
    const [web, apiProject] = [await createProject('Web'), await createProject('API')];
    await group([web, apiProject]);
    await startMain(web);
    await until(() => main(web), 'running');
    const { port } = await main(apiProject);
    writeFileSync(path.join(apiProject.path, 'server.mjs'), BROKEN);
    await restart(apiProject);
    await until(() => main(apiProject), 'failed');
    expect((await main(web)).uses).toMatchObject([{ name: 'API', status: 'failed' }]);
    writeFileSync(path.join(apiProject.path, 'server.mjs'), server('API', 2));
    await restart(apiProject);
    await until(() => main(apiProject), 'running');
    expect((await main(apiProject)).port).toBe(port);
    await page((await main(web)).port, 'Web v1 < API v2');
    await stopMain(web);
    await until(() => main(apiProject), 'stopped');
  });

  it('projects that use each other start, also when both are started at once', async () => {
    const plain = (name: string) =>
      `import http from 'node:http'; http.createServer((q, r) => r.end('${name}')).listen(process.env.PORT);`;
    const [a, b] = [await createProject('A', plain('A')), await createProject('B', plain('B'))];
    await group([a, b], [b, a]);
    await Promise.all([startMain(a), startMain(b)]);
    await until(() => main(a), 'running');
    await until(() => main(b), 'running');
  });

  it("a project's agent gets the running pair from its preview tool", async () => {
    const [web, apiProject] = [await createProject('Web'), await createProject('API')];
    await group([web, apiProject]);
    const id = await newRun(web);
    t.db
      .update(runRows)
      .set({ hookTokenHash: createHash('sha256').update('tok').digest('hex') })
      .where(eq(runRows.id, id))
      .run();
    const res = await t.app.inject({
      method: 'POST',
      url: `/api/internal/runs/${id}/preview`,
      headers: { authorization: 'Bearer tok' },
      payload: {},
    });
    const answer = AgentPreviewResponse.parse(res.json());
    expect(answer).toMatchObject({ status: 'running', kind: 'command' });
    expect(answer.note).toContain('API');
    await page(Number(new URL(answer.url!).port), 'Web v1 < API v1');
  });

  it('deleting the API ends its preview', async () => {
    const [web, apiProject] = [await createProject('Web'), await createProject('API')];
    await group([web, apiProject]);
    await startMain(apiProject);
    await until(() => main(apiProject), 'running');
    expect((await api('DELETE', `/api/projects/${apiProject.id}?dropWaits=1`)).statusCode).toBe(200);
    expect((await t.ptyd.get().list()).sessions.filter((s) => s.meta.previewPort)).toEqual([]);
  });
});

describe('what a start leaves out', { timeout: 40_000 }, () => {
  it('a project without a preview and one for local models only; every other one starts', async () => {
    const web = await createProject('Web');
    const docs = await createProject('Docs', null);
    const vault = await createProject('Vault');
    const services: TestProject[] = [];
    for (let n = 1; n <= 8; n++) services.push(await createProject(`S${n}`));
    await group([web, docs, vault, ...services]);
    await api('PATCH', `/api/projects/${vault.id}/settings`, { localOnly: true });
    const uses = (await main(web)).uses!;
    expect(uses.filter((u) => !u.leftOut)).toHaveLength(8);
    expect(uses.flatMap((u) => (u.leftOut ? [u.leftOut] : [])).sort()).toEqual(['local_only', 'no_preview']);
    await startMain(web);
    await until(() => main(web), 'running');
    expect((await main(vault)).status).toBe('stopped');
    const answers = services.map((s) => `${s.name} v1`).join(' < ');
    await page((await main(web)).port, `Web v1 < ${answers}`);
  });

  it('what the server has no memory for, and what needs it; Restart all tries again', async () => {
    const [web, a, b, c] = [
      await createProject('Web'),
      await createProject('A'),
      await createProject('B'),
      await createProject('C'),
    ];
    // C runs already, so it takes nothing more.
    await group([web, a, b, c], [a, b]);
    await startMain(c);
    await until(() => main(c), 'running');
    t.runs.previewRoom.memory = () => ({ free: 0.4 * GIB, total: 4 * GIB });
    await startMain(web);
    await until(() => main(web), 'running');
    const uses = async () =>
      Object.fromEntries((await main(web)).uses!.map((u) => [u.name, u.leftOut ?? u.status]));
    expect(await uses()).toEqual({ C: 'running', B: 'memory', A: 'memory' });
    expect((await main(a)).status).toBe('stopped');
    await page((await main(web)).port, 'Web v1 < C v1');

    t.runs.previewRoom.memory = () => ({ free: 3 * GIB, total: 4 * GIB });
    await startMain(web, { fresh: true });
    await until(() => main(web), 'running');
    expect(await uses()).toEqual({ A: 'running', B: 'running', C: 'running' });
  });

  it('what there is no port for; one stays free for the app', async () => {
    t.config.previewPorts.runner = { first: 21_300, last: 21_302 };
    const web = await createProject('Web');
    const services = [await createProject('A'), await createProject('B'), await createProject('C')];
    await group([web, ...services]);
    await startMain(web);
    await until(() => main(web), 'running');
    expect((await main(web)).uses!.map((u) => u.leftOut ?? u.status).sort()).toEqual([
      'ports',
      'running',
      'running',
    ]);
    await stopMain(web);
    await until(() => main(services[0]!), 'stopped');
    await until(() => main(services[1]!), 'stopped');
    const id = await newRun(web);
    await startRun(id);
    await until(() => run(id), 'running');
    expect((await run(id)).uses!.filter((u) => u.status === 'running')).toHaveLength(2);
  });

  it('a project that may use the cloud never gets the address of one for local models only', async () => {
    const [desk, web, apiProject, vault] = [
      await createProject('Desk'),
      await createProject('Web'),
      await createProject('API'),
      await createProject('Vault'),
    ];
    await group([desk, apiProject, vault], [web, apiProject], [apiProject, vault]);
    for (const p of [desk, vault]) await api('PATCH', `/api/projects/${p.id}/settings`, { localOnly: true });
    // Desk may use both. The API runs for Web too, so it must not show the vault's data.
    await startMain(desk);
    await until(() => main(desk), 'running');
    expect((await main(vault)).status).toBe('running');
    await page((await main(apiProject)).port, 'API v1');
    await startMain(web);
    await until(() => main(web), 'running');
    await page((await main(web)).port, 'Web v1 < API v1');
    expect((await main(web)).uses).toMatchObject([{ name: 'API' }, { name: 'Vault', leftOut: 'local_only' }]);
  });

  it('a restart, or a start that goes on with it, takes back an address the project may not have any more', async () => {
    const [web, apiProject, vault] = [
      await createProject('Web'),
      await createProject('API'),
      await createProject('Vault'),
    ];
    const g = await group([web, apiProject], [apiProject, vault]);
    await startMain(web);
    await until(() => main(web), 'running');
    const port = (await main(web)).port;
    await page(port, 'Web v1 < API v1 < Vault v1');

    await api('PATCH', `/api/projects/${vault.id}/settings`, { localOnly: true });
    await restart(apiProject);
    await until(() => main(apiProject), 'running');
    await page(port, 'Web v1 < API v1');

    await api('PATCH', `/api/projects/${vault.id}/settings`, { localOnly: false });
    await startMain(web, { fresh: true });
    await until(() => main(web), 'running');
    await page((await main(web)).port, 'Web v1 < API v1 < Vault v1');
    await setUses(g, apiProject);
    await startMain(web);
    await until(() => main(web), 'running');
    await page((await main(web)).port, 'Web v1 < API v1');
  });

  it('a project outside a group, or linked to none, keeps the static build of main', async () => {
    const [alone, member, other] = [
      await createProject('Alone'),
      await createProject('Member'),
      await createProject('Other'),
    ];
    await group([member], [other]);
    for (const p of [alone, member]) {
      expect(await main(p)).toMatchObject({ kind: 'compose', unavailable: expect.any(String) });
      expect((await startMain(p)).statusCode).toBe(409);
      const id = await newRun(p);
      expect((await startRun(id)).json()).toMatchObject({ status: 'running', kind: 'command' });
      expect((await run(id)).uses).toBeUndefined();
    }
  });
});

describe('free memory', () => {
  it.each([
    [16, 4, 0, false],
    [16, 1.9, 0, true],
    // Three that start now have not taken their memory yet.
    [16, 3, 3, true],
    [64, 2.1, 0, false],
    [2, 0.6, 0, false],
    [2, 0.4, 0, true],
  ])('%d GB in all, %d GB free, %d starting: short %s', (total, free, starting, short) => {
    expect(shortOfMemory(free * GIB, total * GIB, starting)).toBe(short);
  });

  it('counts what the ZFS cache gives back as free, as on TrueNAS', () => {
    const stats = [
      '9 1 0x01 147 39984 5042385 1234',
      'name                            type data',
      'c_min                           4    8447106688',
      'size                            4    173776951984',
      'data_size                       4    160000000000',
    ];
    expect(zfsCacheToGiveBack(stats.join('\n'))).toBe(173776951984 - 8447106688);
    expect(zfsCacheToGiveBack('size 4 5\nc_min 4 9')).toBe(0);
    expect(zfsCacheToGiveBack('')).toBe(0);
  });
});

describe('the variable names', () => {
  it('come from the project names, and stay apart', () => {
    const names = ['Sipariş Servisi', 'API', 'api', '注文', 'shop-web 2'];
    expect([
      ...previewUrlVariables(names.map((name, i) => ({ projectId: String(i), name }))).values(),
    ]).toEqual([
      'EMBERLINE_URL_SIPARIS_SERVISI',
      'EMBERLINE_URL_API',
      'EMBERLINE_URL_API_2',
      'EMBERLINE_URL_PROJECT',
      'EMBERLINE_URL_SHOP_WEB_2',
    ]);
  });
});
