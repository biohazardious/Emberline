import { execFileSync } from 'node:child_process';
import { existsSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import type { GitRollbackPreview } from '@emberline/protocol';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { runs } from '../db/schema.js';
import { withMainWorkspaceLock } from '../factory/merge.js';
import { authHeaders, createTestApp, setupAndLogin, startGitGateway, type TestApp } from '../test-utils.js';
import { listBackups } from './sync.js';

let t: TestApp;
let cookie: string;
let projectId: string;
let dir: string;

const git = (...args: string[]) =>
  execFileSync('git', ['-C', dir, '-c', 'user.name=t', '-c', 'user.email=t@e', ...args], {
    encoding: 'utf8',
  }).trim();
const commit = (file: string) => {
  writeFileSync(path.join(dir, file), `${file}\n`);
  git('add', file);
  git('commit', '-q', '-m', `feat: ${file}`);
  return git('rev-parse', 'HEAD');
};
const url = (query = '') => `/api/projects/${projectId}/git/rollback${query}`;
const preview = async (sha: string) =>
  (await t.app.inject({ url: url(`?sha=${sha}`), headers: { cookie } })).json<GitRollbackPreview>();
const rollBack = (sha: string, head?: string) =>
  t.app.inject({ method: 'POST', url: url(), headers: authHeaders(cookie), payload: { sha, head } });

beforeEach(async () => {
  t = await createTestApp();
  await startGitGateway(t);
  cookie = await setupAndLogin(t.app);
  const made = await t.app.inject({
    method: 'POST',
    url: '/api/projects',
    headers: authHeaders(cookie),
    payload: { name: 'Roll App', initGit: true },
  });
  ({ id: projectId, path: dir } = made.json<{ project: { id: string; path: string } }>().project);
});
afterEach(() => t.close());

describe('rolling main back', () => {
  it('says which commits go, then takes them off the branch and keeps them as a backup', async () => {
    const good = commit('good.txt');
    commit('bad.txt');
    const head = commit('worse.txt');

    expect(await preview(good)).toMatchObject({
      branch: 'main',
      head,
      count: 2,
      commits: [{ subject: 'feat: worse.txt' }, { subject: 'feat: bad.txt' }],
      dirty: false,
      onOrigin: false,
      runs: [],
    });

    const res = await rollBack(good, head);
    expect(res.statusCode).toBe(200);
    expect(git('rev-parse', 'HEAD')).toBe(good);
    expect(existsSync(path.join(dir, 'bad.txt'))).toBe(false);
    const [backup] = await listBackups(dir);
    expect(res.json()).toMatchObject({ branch: 'main', sha: good, backup });
    expect(git('rev-parse', `refs/emberline/backup/${backup}`)).toBe(head);
  });

  it('is refused while there are uncommitted edits, and loses none of them', async () => {
    const good = commit('good.txt');
    const head = commit('bad.txt');
    writeFileSync(path.join(dir, 'good.txt'), 'my edit\n');

    expect((await preview(good)).dirty).toBe(true);
    const res = await rollBack(good);
    expect(res.statusCode).toBe(409);
    expect(res.json()).toMatchObject({ error: 'workspace_dirty' });
    expect(git('rev-parse', 'HEAD')).toBe(head);
    expect(git('diff', '--name-only')).toBe('good.txt');
    expect(await listBackups(dir)).toEqual([]);
  });

  it('is refused when the branch moved since the person looked', async () => {
    const good = commit('good.txt');
    const seen = commit('bad.txt');
    const head = commit('new.txt');
    const res = await rollBack(good, seen);
    expect(res.statusCode).toBe(409);
    expect(res.json()).toMatchObject({ error: 'moved' });
    expect(git('rev-parse', 'HEAD')).toBe(head);
  });

  it('waits for a merge that holds the main workspace', async () => {
    const good = commit('good.txt');
    commit('bad.txt');
    let release = () => {};
    const held = withMainWorkspaceLock(dir, () => new Promise<void>((resolve) => (release = resolve)));
    let answered = false;
    const res = rollBack(good).then((r) => {
      answered = true;
      return r;
    });
    await new Promise((resolve) => setTimeout(resolve, 200));
    expect(answered).toBe(false);
    release();
    await held;
    expect((await res).statusCode).toBe(200);
  });

  it('only goes back to a commit of the branch, named in full', async () => {
    const good = commit('good.txt');
    git('switch', '-q', '-c', 'side');
    const elsewhere = commit('side.txt');
    git('switch', '-q', 'main');
    commit('bad.txt');
    expect((await rollBack(elsewhere)).json()).toMatchObject({ error: 'not_on_branch' });
    expect((await rollBack(good.slice(0, 8))).statusCode).toBe(400);
    expect((await rollBack('--hard')).statusCode).toBe(400);
  });

  it('names what would bring the commits back: origin and unmerged runs', async () => {
    const good = commit('good.txt');
    const bad = commit('bad.txt');
    git('update-ref', 'refs/remotes/origin/main', bad);
    const now = new Date();
    t.db
      .insert(runs)
      .values({
        id: 'r1',
        projectId,
        agent: 'claude',
        state: 'working',
        title: 'Uses the bad commit',
        worktreePath: path.join(t.dir, 'wt-r1'),
        branch: 'emberline/r1',
        hookTokenHash: 'h',
        stateChangedAt: now,
        createdAt: now,
      })
      .run();
    expect(await preview(good)).toMatchObject({
      onOrigin: true,
      autoPull: true,
      runs: [{ id: 'r1', title: 'Uses the bad commit' }],
    });
  });
});
