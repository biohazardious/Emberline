import { existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { PtydServer } from '@emberline/ptyd/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { pnpmStoreEnv } from './pnpm-store.js';
import { confineToReading } from './plan-confine.js';
import { confineForProjects } from './project-confine.js';
import { authHeaders, createTestApp, setupAndLogin, type TestApp } from './test-utils.js';

let t: TestApp;
let cookie: string;
beforeEach(async () => {
  t = await createTestApp();
  cookie = await setupAndLogin(t.app);
});
afterEach(() => {
  vi.unstubAllEnvs();
  return t.close();
});

const api = (method: 'GET' | 'POST' | 'PATCH' | 'DELETE', url: string, payload?: object) =>
  t.app.inject({ method, url, payload, headers: authHeaders(cookie) });
const root = () => t.config.workspacesDir;
const confine = (cwd: string) => confineForProjects(t.db, root())(cwd);

async function createProject(name: string): Promise<{ id: string; path: string; slug: string }> {
  const { project } = (await api('POST', '/api/projects', { name, initGit: false })).json();
  return project;
}
const worktreesOf = (slug: string) => path.join(root(), '.worktrees', slug);
const store = () => path.join(root(), '.pnpm-store');

describe('what a process may open', () => {
  it("is its project's folder and worktrees and pnpm's store, wherever in them it starts", async () => {
    const shop = await createProject('Shop');
    await createProject('Shop two');
    const own = { root: root(), write: [shop.path, worktreesOf(shop.slug), store()], read: [] };
    expect(confine(shop.path)).toEqual(own);
    expect(confine(path.join(shop.path, 'packages/web'))).toEqual(own);
    expect(confine(path.join(worktreesOf(shop.slug), 'abcd1234'))).toEqual(own);
  });

  it('is everything for what starts in no project: a sign-in, an install, a terminal for all workspaces', () => {
    for (const cwd of [root(), '/', '/home/node']) expect(confine(cwd), cwd).toBeUndefined();
  });

  it('is only its own folder where no project is registered, never everything', () => {
    const folder = path.join(root(), 'unknown');
    expect(confine(folder)).toEqual({ root: root(), write: [folder], read: [] });
  });

  it("follows the group's settings at the time it starts", async () => {
    const [web, backend, other] = [
      await createProject('Web'),
      await createProject('Backend'),
      await createProject('Other'),
    ];
    expect(confine(web.path)?.read).toEqual([]);
    const group = (
      await api('POST', '/api/project-groups', { name: 'Product', projectIds: [web.id, backend.id] })
    ).json();
    expect(confine(web.path)?.read).toEqual([backend.path]);
    expect(confine(other.path)?.read).toEqual([]);
    // A project that allows only local models is not read by one that also uses the cloud.
    expect((await api('PATCH', `/api/projects/${backend.id}/settings`, { localOnly: true })).statusCode).toBe(
      200,
    );
    expect(confine(web.path)?.read).toEqual([]);
    expect(confine(backend.path)?.read).toEqual([web.path]);
    expect((await api('DELETE', `/api/project-groups/${group.id}`)).statusCode).toBeLessThan(300);
    expect(confine(backend.path)?.read).toEqual([]);
  });

  it('leaves out a folder that is gone, which would stop the session from starting', async () => {
    const [web, backend] = [await createProject('Web'), await createProject('Backend')];
    await api('POST', '/api/project-groups', { name: 'Product', projectIds: [web.id, backend.id] });
    rmSync(backend.path, { recursive: true });
    expect(confine(web.path)?.read).toEqual([]);
  });
});

describe('a session that only plans', () => {
  it("reads all it otherwise may, and writes only a local model's files beside the worktree", async () => {
    const shop = await createProject('Shop');
    const worktree = path.join(worktreesOf(shop.slug), 'abcd1234');
    const gitDir = path.join(shop.path, '.git/worktrees/abcd1234');
    for (const dir of [worktree, gitDir]) mkdirSync(dir, { recursive: true });
    writeFileSync(path.join(worktree, '.git'), `gitdir: ${gitDir}\n`);
    const read = [shop.path, worktreesOf(shop.slug), store()];
    expect(confineToReading(confine(worktree)!, worktree)).toEqual({
      root: root(),
      write: [path.join(gitDir, 'emberline-local')],
      read,
    });
    // An agent rewrote the file: another folder is neither made nor opened.
    const elsewhere = path.join(root(), 'elsewhere');
    mkdirSync(elsewhere);
    writeFileSync(path.join(worktree, '.git'), `gitdir: ${elsewhere}\n`);
    expect(confineToReading(confine(worktree)!, worktree).write).toEqual([]);
    expect(existsSync(path.join(elsewhere, 'emberline-local'))).toBe(false);
    // In the project's own folder, whose .git is a folder.
    expect(confineToReading(confine(shop.path)!, shop.path)).toEqual({ root: root(), write: [], read });
  });

  it("keeps its agent's own sign-in open to write, and the others closed", async () => {
    vi.stubEnv('EMBERLINE_TOOLS_DIR', path.join(t.dir, 'tools'));
    const signIns = path.join(t.dir, 'tools/signins');
    for (const agent of ['claude', 'codex']) mkdirSync(path.join(signIns, agent), { recursive: true });
    const shop = await createProject('Shop');
    const codex = confineForProjects(t.db, root())(shop.path, 'codex')!;
    const home = path.join(root(), '.homes', shop.id);
    expect(confineToReading(codex, shop.path)).toMatchObject({
      root: root(),
      write: [home, path.join(signIns, 'codex')],
      read: [shop.path, worktreesOf(shop.slug), path.join(home, '.pnpm-store')],
    });
    expect(codex.closed).toContain(signIns);
  });
});

describe("pnpm's store", () => {
  it('stays where it was before sessions were confined, for every version of pnpm', async () => {
    const shop = await createProject('Shop');
    mkdirSync(shop.path, { recursive: true });
    const env = () => pnpmStoreEnv(confine(shop.path)!, shop.path);
    expect(env()).toEqual({ pnpm_config_store_dir: store() });
    // pnpm up to 10 only knows npm's name for it, and npm warns of that one in every command.
    writeFileSync(path.join(shop.path, 'pnpm-lock.yaml'), '');
    expect(env()).toEqual({ pnpm_config_store_dir: store(), npm_config_store_dir: store() });
  });

  it('is found by the lockfile of a worktree too, and is not named to what may not open it', async () => {
    const shop = await createProject('Shop');
    const worktree = path.join(worktreesOf(shop.slug), 'abcd1234');
    mkdirSync(worktree, { recursive: true });
    writeFileSync(path.join(worktree, 'pnpm-lock.yaml'), '');
    expect(pnpmStoreEnv(confine(worktree)!, worktree)).toHaveProperty('npm_config_store_dir', store());
    const unknown = path.join(root(), 'unknown');
    expect(pnpmStoreEnv(confine(unknown)!, unknown)).toEqual({});
  });
});

describe('the runner bridge', () => {
  let server: PtydServer;
  afterEach(() => server.close());

  it('confines every session and command by the folder it starts in, but no service of the runner', async () => {
    server = new PtydServer({ socketPath: t.config.ptydSocket });
    const seen: unknown[] = [];
    // What reaches ptyd, read where it decides whether to confine.
    Object.assign(server, {
      lockFor: ({ confine: asked }: { confine?: unknown }) => {
        seen.push(asked);
        return undefined;
      },
    });
    await server.listen();
    t.ptyd.start();
    await t.ptyd.waitUntilConnected();
    const shop = await createProject('Shop');
    mkdirSync(shop.path, { recursive: true });
    seen.length = 0;
    const own = { root: root(), write: [shop.path, worktreesOf(shop.slug), store()], read: [] };
    await t.ptyd.get().exec({ file: '/bin/true', cwd: shop.path });
    const { id } = await t.ptyd.get().spawn({ file: '/bin/true', cwd: shop.path });
    await t.ptyd.get().remove(id);
    await t.ptyd.get().exec({ file: '/bin/true', cwd: '/' });
    const narrower = t.ptyd.confineToReading(shop.path);
    await t.ptyd.get().exec({ file: '/bin/true', cwd: shop.path, confine: narrower });
    expect(seen).toEqual([own, own, undefined, { ...own, write: [], read: own.write }]);
  });

  it("names pnpm's store only where the runner confines, and lets the caller's own setting win", async () => {
    const print = { file: '/bin/sh', args: ['-c', 'printf %s "$pnpm_config_store_dir"'] };
    const shown = async (env?: Record<string, string>) =>
      (await t.ptyd.get().exec({ ...print, cwd: shop.path, env })).stdout;
    server = new PtydServer({ socketPath: t.config.ptydSocket });
    await server.listen();
    t.ptyd.start();
    await t.ptyd.waitUntilConnected();
    const shop = await createProject('Shop');
    mkdirSync(shop.path, { recursive: true });
    // This ptyd runs as the user of the tests, so it confines nothing.
    expect(await shown()).toBe('');
    Object.assign(t.ptyd, { _confines: true });
    expect(await shown()).toBe(store());
    expect(await shown({ pnpm_config_store_dir: '/own' })).toBe('/own');
  });
});
