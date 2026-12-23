import { mkdirSync, rmSync } from 'node:fs';
import path from 'node:path';
import { PtydServer } from '@emberline/ptyd/server';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { confineForProjects } from './project-confine.js';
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
const root = () => t.config.workspacesDir;
const confine = (cwd: string) => confineForProjects(t.db, root())(cwd);

async function createProject(name: string): Promise<{ id: string; path: string; slug: string }> {
  const { project } = (await api('POST', '/api/projects', { name, initGit: false })).json();
  return project;
}
const worktreesOf = (slug: string) => path.join(root(), '.worktrees', slug);

describe('what a process may open', () => {
  it("is its project's folder and worktrees, wherever in them it starts", async () => {
    const shop = await createProject('Shop');
    await createProject('Shop two');
    const own = { root: root(), write: [shop.path, worktreesOf(shop.slug)], read: [] };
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
    const own = { root: root(), write: [shop.path, worktreesOf(shop.slug)], read: [] };
    await t.ptyd.get().exec({ file: '/bin/true', cwd: shop.path });
    const { id } = await t.ptyd.get().spawn({ file: '/bin/true', cwd: shop.path });
    await t.ptyd.get().remove(id);
    await t.ptyd.get().exec({ file: '/bin/true', cwd: '/' });
    expect(seen).toEqual([own, own, undefined]);
  });
});
