import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { rmSync, watch, writeFileSync } from 'node:fs';
import path from 'node:path';
import { PtydClientError } from '@emberline/ptyd/client';
import { PtydServer } from '@emberline/ptyd/server';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { localCommandExecutor, ptydCommandExecutor, setCommandExecutor } from '../command-exec.js';
import { readRepositorySettings, writeRepositorySettings } from '../db/project-settings.js';
import { unavailable } from '../errors.js';
import { runEvents, runs } from '../db/schema.js';
import { syncWorktreeToMainWorkspace } from '../factory/merge.js';
import { type FakeForge, startFakeForge } from '../test-fake-forge.js';
import {
  authHeaders,
  createTestApp,
  seedForgeAccount,
  setupAndLogin,
  startGitGateway,
  type TestApp,
} from '../test-utils.js';
import {
  DIVERGED_MESSAGE,
  integrationDivergedMessage,
  MAIN_MOVED_MESSAGE,
  MERGE_UNVERIFIED_MESSAGE,
  ORIGIN_CHANGED_MESSAGE,
  RUNNER_WAITING_MESSAGE,
} from './git.js';
import { KeepMainPushed } from './keep-pushed.js';
import { askedPushBranch } from './service.js';

let t: TestApp;
let cookie: string;
let forge: FakeForge;
let projectId: string;
let projectPath: string;
const git = (dir: string, ...args: string[]) =>
  execFileSync('git', ['-C', dir, ...args], { encoding: 'utf8' }).trim();
const commit = (dir: string, file: string) => {
  writeFileSync(path.join(dir, file), `${file}\n`);
  git(dir, 'add', file);
  git(dir, '-c', 'user.name=t', '-c', 'user.email=t@e', 'commit', '-q', '-m', file);
};
/** A merge note as the pipeline and Merge now write it: the merge commit's short sha and full id. */
const merged = () => ({
  commitSha: git(projectPath, 'rev-parse', '--short', 'HEAD'),
  commitOid: git(projectPath, 'rev-parse', 'HEAD'),
});
const addRun = (id: string, worktreePath: string, branch: string) => {
  const now = new Date();
  t.db
    .insert(runs)
    .values({
      id,
      projectId,
      agent: 'claude',
      state: 'done',
      worktreePath,
      branch,
      hookTokenHash: 'h',
      stateChangedAt: now,
      createdAt: now,
      title: 'T',
    })
    .run();
};
const remoteMain = () =>
  git(forge.bare('alice', 'app'), 'rev-parse', '--verify', '--quiet', 'refs/heads/main');
const worktree = (id: string) => {
  const dir = path.join(t.dir, `wt-${id}`);
  git(projectPath, 'worktree', 'add', '-q', '-b', `emberline/${id}`, dir);
  commit(dir, `${id}.txt`);
  addRun(id, dir, `emberline/${id}`);
  return dir;
};
const merge = (id: string, dir: string) =>
  syncWorktreeToMainWorkspace({
    setAside: () => false,
    worktreePath: dir,
    mainWorkspacePath: projectPath,
    ticketKey: null,
    runId: id,
    branch: `emberline/${id}`,
  });
/** As the pipeline notes a merge (tickets/service.ts). */
const noteMerge = (
  runId: string,
  res: { commitSha: string | null; commitOid: string | null; commitUnverified?: boolean },
) =>
  t.runs.note(runId, 'merged_to_main', {
    ...(res.commitSha ? { commitSha: res.commitSha } : {}),
    ...(res.commitOid ? { commitOid: res.commitOid } : {}),
    ...(res.commitUnverified ? { commitUnverified: true } : {}),
  });
const notes = (runId: string) =>
  t.db
    .select()
    .from(runEvents)
    .all()
    .filter((e) => e.runId === runId && e.type === 'main_push_failed');

beforeEach(async () => {
  t = await createTestApp();
  await startGitGateway(t);
  cookie = await setupAndLogin(t.app);
  forge = await startFakeForge({ token: 'kp-token', username: 'alice' });
  seedForgeAccount(t.db, { provider: 'gitea', serverUrl: forge.url, token: 'kp-token', username: 'alice' });
  const made = (
    await t.app.inject({
      method: 'POST',
      url: '/api/projects',
      headers: authHeaders(cookie),
      payload: { name: 'KP', initGit: true },
    })
  ).json();
  projectId = made.project.id;
  projectPath = made.project.path;
  forge.bare('alice', 'app');
  await t.repository.connect(projectId, { url: `${forge.url}/alice/app.git` });
  const now = new Date();
  t.db
    .insert(runs)
    .values({
      id: 'r1',
      projectId,
      agent: 'claude',
      state: 'done',
      worktreePath: projectPath,
      branch: 'emberline/x',
      hookTokenHash: 'h',
      stateChangedAt: now,
      createdAt: now,
      title: 'T',
    })
    .run();
});
afterEach(async () => {
  await forge.close();
  await t.close();
});

describe('keep main pushed', () => {
  it('off by default: a merge pushes nothing', async () => {
    t.runs.note('r1', 'merged_to_main', {});
    await t.mainPush.idle();
    expect(forge.seen.some((r) => r.path.endsWith('git-receive-pack'))).toBe(false);
  });

  it('on: each merge note pushes main', async () => {
    writeRepositorySettings(t.db, projectId, { keepMainPushed: true });
    t.runs.note('r1', 'merged_to_main', merged());
    await t.mainPush.idle();
    expect(remoteMain()).toBe(git(projectPath, 'rev-parse', 'HEAD'));
  });

  it('failure is noted and never throws; a later success clears it', async () => {
    writeRepositorySettings(t.db, projectId, { keepMainPushed: true });
    t.runs.note('r1', 'merged_to_main', merged());
    await t.mainPush.idle();
    const elsewhere = path.join(t.dir, 'elsewhere');
    execFileSync('git', ['clone', '-q', forge.bare('alice', 'app'), elsewhere]);
    commit(elsewhere, 'theirs.txt');
    git(elsewhere, 'push', '-q', 'origin', 'main');
    commit(projectPath, 'ours.txt');
    expect(() => t.runs.note('r1', 'merged_by_person', merged())).not.toThrow();
    await t.mainPush.idle();
    expect(notes('r1').map((n) => n.payload)).toEqual([{ reason: DIVERGED_MESSAGE }]);
    expect(readRepositorySettings(t.db, projectId).lastMainPushError).toBe(DIVERGED_MESSAGE);
    expect((await t.repository.status(projectId)).lastMainPushError).toBe(DIVERGED_MESSAGE);
    git(projectPath, 'reset', '-q', '--hard', 'HEAD~1');
    // The fake needs auth: pull straight from the bare directory.
    git(projectPath, 'pull', '-q', '--ff-only', forge.bare('alice', 'app'), 'main');
    commit(projectPath, 'again.txt');
    t.runs.note('r1', 'merged_to_main', merged());
    await t.mainPush.idle();
    expect(readRepositorySettings(t.db, projectId).lastMainPushError).toBeNull();
  });

  it('an unreachable origin is noted with a reason that has no token', async () => {
    writeRepositorySettings(t.db, projectId, { keepMainPushed: true });
    await forge.close();
    t.runs.note('r1', 'merged_to_main', merged());
    await t.mainPush.idle();
    const [note] = notes('r1');
    expect(note).toBeDefined();
    expect(JSON.stringify(note!.payload)).not.toContain('kp-token');
    forge = await startFakeForge({ token: 'kp-token' }); // afterEach closes it
  });

  it('main moved outside Emberline after the merge: nothing is pushed and the failure is noted', async () => {
    writeRepositorySettings(t.db, projectId, { keepMainPushed: true });
    const merge = merged();
    commit(projectPath, 'agent.txt'); // an agent moves refs/heads/main after the merge
    t.runs.note('r1', 'merged_to_main', merge);
    await t.mainPush.idle();
    expect(forge.seen.some((r) => r.path.endsWith('git-receive-pack'))).toBe(false);
    expect(notes('r1').map((n) => n.payload)).toEqual([{ reason: MAIN_MOVED_MESSAGE }]);
    expect(readRepositorySettings(t.db, projectId).lastMainPushError).toBe(MAIN_MOVED_MESSAGE);
  });

  it('a merge note without its commit pushes nothing', async () => {
    writeRepositorySettings(t.db, projectId, { keepMainPushed: true });
    t.runs.note('r1', 'merged_to_main', {});
    await t.mainPush.idle();
    expect(forge.seen.some((r) => r.path.endsWith('git-receive-pack'))).toBe(false);
    expect(notes('r1').map((n) => n.payload)).toEqual([{ reason: MAIN_MOVED_MESSAGE }]);
  });

  it('a note with only the short sha is never pushed automatically', async () => {
    writeRepositorySettings(t.db, projectId, { keepMainPushed: true });
    t.runs.note('r1', 'merged_to_main', { commitSha: git(projectPath, 'rev-parse', '--short', 'HEAD') });
    await t.mainPush.idle();
    expect(forge.seen.some((r) => r.path.endsWith('git-receive-pack'))).toBe(false);
    expect(notes('r1').map((n) => n.payload)).toEqual([{ reason: MAIN_MOVED_MESSAGE }]);
  });

  it("an agent's commit with the merge's short prefix (core.abbrev=4) is never published", async () => {
    writeRepositorySettings(t.db, projectId, { keepMainPushed: true });
    git(projectPath, 'config', 'core.abbrev', '4');
    commit(projectPath, 'merge.txt'); // the merge Emberline made
    const merge = merged();
    expect(merge.commitSha).toHaveLength(4);
    // The agent: commit X with the same prefix, main moved to X, the merge's loose object removed.
    const tree = git(projectPath, 'rev-parse', 'HEAD^{tree}');
    const parent = git(projectPath, 'rev-parse', 'HEAD~1');
    let body = '';
    let sha = '';
    for (let n = 0; ; n++) {
      body = `tree ${tree}\nparent ${parent}\nauthor evil <e@e> 1700000000 +0000\ncommitter evil <e@e> 1700000000 +0000\n\nevil ${n}\n`;
      sha = createHash('sha1')
        .update(`commit ${Buffer.byteLength(body)}\0${body}`)
        .digest('hex');
      if (sha.startsWith(merge.commitSha)) break;
    }
    execFileSync('git', ['-C', projectPath, 'hash-object', '-t', 'commit', '-w', '--stdin'], { input: body });
    git(projectPath, 'update-ref', 'refs/heads/main', sha);
    rmSync(path.join(projectPath, '.git', 'objects', merge.commitOid.slice(0, 2), merge.commitOid.slice(2)));
    t.runs.note('r1', 'merged_to_main', merge);
    await t.mainPush.idle();
    expect(forge.seen.some((r) => r.path.endsWith('git-receive-pack'))).toBe(false);
    expect(notes('r1').map((n) => n.payload)).toEqual([{ reason: MAIN_MOVED_MESSAGE }]);
  });

  it('parallel merges: the earlier one is not reported as moved, and the remote ends at the later one', async () => {
    writeRepositorySettings(t.db, projectId, { keepMainPushed: true });
    const a = worktree('ra');
    const b = worktree('rb');
    const resA = await merge('ra', a);
    expect(resA.commitOid).toMatch(/^[0-9a-f]{40}$/); // a normal merge is recorded
    const mergingB = merge('rb', b); // takes the main-workspace lock before A's push can
    // As the pipeline notes a merge (tickets/service.ts): the short sha and the full id.
    t.runs.note('ra', 'merged_to_main', { commitSha: resA.commitSha, commitOid: resA.commitOid });
    const resB = await mergingB;
    t.runs.note('rb', 'merged_to_main', { commitSha: resB.commitSha, commitOid: resB.commitOid });
    await t.mainPush.idle();
    expect(notes('ra')).toEqual([]);
    expect(notes('rb')).toEqual([]);
    expect(remoteMain()).toBe(git(projectPath, 'rev-parse', 'HEAD'));
    expect(readRepositorySettings(t.db, projectId).lastMainPushError).toBeNull();
  });

  it("another agent moving main while the merge writes it: the agent's commit is never published", async () => {
    writeRepositorySettings(t.db, projectId, { keepMainPushed: true });
    const a = worktree('ra');
    // The other agent's commit X, prepared in advance on main as it is.
    const evil = worktree('evil');
    const x = git(evil, 'rev-parse', 'HEAD');
    let fired = false;
    const watcher = watch(path.join(projectPath, '.git', 'refs', 'heads'), (_event, name) => {
      if (fired || name !== 'main') return;
      fired = true;
      execFileSync('git', ['-C', projectPath, 'update-ref', 'refs/heads/main', x]);
    });
    const res = await merge('ra', a);
    watcher.close();
    expect(fired).toBe(true);
    expect(res.ok).toBe(true);
    expect(res.commitOid).not.toBe(x);
    noteMerge('ra', res);
    await t.mainPush.idle();
    expect(forge.seen.some((r) => r.path.endsWith('git-receive-pack'))).toBe(false);
    expect(notes('ra')).toHaveLength(1);
  });

  it('a merge Emberline could not verify is never pushed, and says why', async () => {
    writeRepositorySettings(t.db, projectId, { keepMainPushed: true });
    noteMerge('r1', {
      commitSha: git(projectPath, 'rev-parse', '--short', 'HEAD'),
      commitOid: null,
      commitUnverified: true,
    });
    await t.mainPush.idle();
    expect(forge.seen.some((r) => r.path.endsWith('git-receive-pack'))).toBe(false);
    expect(notes('r1').map((n) => n.payload)).toEqual([{ reason: MERGE_UNVERIFIED_MESSAGE }]);
    expect(readRepositorySettings(t.db, projectId).lastMainPushError).toBe(MERGE_UNVERIFIED_MESSAGE);
  });

  it('main rewound to an older Emberline merge: the later merge gets the moved note, nothing is pushed', async () => {
    writeRepositorySettings(t.db, projectId, { keepMainPushed: true });
    const resA = await merge('ra', worktree('ra'));
    const resB = await merge('rb', worktree('rb'));
    git(projectPath, 'update-ref', 'refs/heads/main', resA.commitOid!);
    noteMerge('rb', resB);
    await t.mainPush.idle();
    expect(forge.seen.some((r) => r.path.endsWith('git-receive-pack'))).toBe(false);
    expect(notes('rb').map((n) => n.payload)).toEqual([{ reason: MAIN_MOVED_MESSAGE }]);
  });

  it('a push queued when core stops runs after the next start, and only for the recorded merge', async () => {
    writeRepositorySettings(t.db, projectId, { keepMainPushed: true });
    const m = merged();
    t.runs.note('r1', 'merged_to_main', m);
    await t.mainPush.stop(); // stops before the queued push ran
    expect(forge.seen.some((r) => r.path.endsWith('git-receive-pack'))).toBe(false);
    const next = new KeepMainPushed(t.db, t.runs, t.repository);
    next.start();
    next.resumePending(); // as server.ts does once core listens and the runner is connected
    await next.idle();
    expect(remoteMain()).toBe(m.commitOid);
    expect(readRepositorySettings(t.db, projectId).pendingMainPush).toBeNull();
    await next.stop();
  });

  it('after a restart, a main that moved meanwhile is not pushed and says so', async () => {
    writeRepositorySettings(t.db, projectId, { keepMainPushed: true });
    t.runs.note('r1', 'merged_to_main', merged());
    await t.mainPush.stop();
    commit(projectPath, 'agent.txt');
    const next = new KeepMainPushed(t.db, t.runs, t.repository);
    next.start();
    next.resumePending(); // as server.ts does once core listens and the runner is connected
    await next.idle();
    expect(forge.seen.some((r) => r.path.endsWith('git-receive-pack'))).toBe(false);
    expect(notes('r1').map((n) => n.payload)).toEqual([{ reason: MAIN_MOVED_MESSAGE }]);
    expect(readRepositorySettings(t.db, projectId).pendingMainPush).toBeNull();
    await next.stop();
  });

  it('after a restart, a push queued for another repository than the connected one is skipped and says so', async () => {
    writeRepositorySettings(t.db, projectId, { keepMainPushed: true });
    t.runs.note('r1', 'merged_to_main', merged());
    await t.mainPush.stop(); // stops before the queued push ran
    expect(readRepositorySettings(t.db, projectId).pendingMainPush?.origin).toBe(
      `${forge.url}/alice/app.git`,
    );
    forge.bare('alice', 'other');
    await t.repository.connect(projectId, { url: `${forge.url}/alice/other.git`, replace: true });
    const next = new KeepMainPushed(t.db, t.runs, t.repository);
    next.start();
    next.resumePending();
    await next.idle();
    expect(forge.seen.some((r) => r.path.endsWith('git-receive-pack'))).toBe(false);
    expect(notes('r1').map((n) => n.payload)).toEqual([{ reason: ORIGIN_CHANGED_MESSAGE }]);
    expect(readRepositorySettings(t.db, projectId)).toMatchObject({
      pendingMainPush: null,
      lastMainPushError: ORIGIN_CHANGED_MESSAGE,
    });
    await next.stop();
  });

  it('a push queued by 0.5.0 (no origin recorded) still runs', async () => {
    writeRepositorySettings(t.db, projectId, { keepMainPushed: true });
    const m = merged();
    t.runs.note('r1', 'merged_to_main', m);
    await t.mainPush.stop();
    const { origin: _origin, ...old } = readRepositorySettings(t.db, projectId).pendingMainPush!;
    writeRepositorySettings(t.db, projectId, { pendingMainPush: old });
    const next = new KeepMainPushed(t.db, t.runs, t.repository);
    next.start();
    next.resumePending();
    await next.idle();
    expect(remoteMain()).toBe(m.commitOid);
    await next.stop();
  });

  it('a merge into another checked-out branch says so, and nothing is pushed', async () => {
    writeRepositorySettings(t.db, projectId, { keepMainPushed: true });
    git(projectPath, 'checkout', '-q', '-b', 'side');
    const dir = worktree('s1');
    noteMerge('s1', await merge('s1', dir));
    await t.mainPush.idle();
    expect(forge.seen.some((r) => r.path.endsWith('git-receive-pack'))).toBe(false);
    expect(notes('s1').map((n) => n.payload)).toEqual([
      {
        reason:
          'The merge went into side, which is checked out in the main workspace; Keep main pushed pushes only main.',
      },
    ]);
  });

  it('a merge into main, then a branch checked out from it and main moved on: main moved, not "went into"', async () => {
    writeRepositorySettings(t.db, projectId, { keepMainPushed: true });
    const res = await merge('m1', worktree('m1'));
    git(projectPath, 'checkout', '-q', '-b', 'side');
    // Someone commits on main outside Emberline (main is not checked out).
    const outside = git(
      projectPath,
      '-c',
      'user.name=o',
      '-c',
      'user.email=o@e',
      'commit-tree',
      `${res.commitOid!}^{tree}`,
      '-p',
      res.commitOid!,
      '-m',
      'outside',
    );
    git(projectPath, 'update-ref', 'refs/heads/main', outside);
    noteMerge('m1', res);
    await t.mainPush.idle();
    expect(forge.seen.some((r) => r.path.endsWith('git-receive-pack'))).toBe(false);
    expect(notes('m1').map((n) => n.payload)).toEqual([{ reason: MAIN_MOVED_MESSAGE }]);
  });

  describe('the runner is not reachable', () => {
    /** A push stored before a restart, as `enqueue` writes it. */
    const stored = (commitOid: string) =>
      writeRepositorySettings(t.db, projectId, {
        keepMainPushed: true,
        pendingMainPush: {
          id: 'p1',
          runId: 'r1',
          commitOid,
          unverified: false,
          queuedAt: new Date().toISOString(),
        },
      });
    /** Kept, and the Repository block says it waits for the runner; the run gets no failure. */
    const keptWaiting = () => {
      expect(readRepositorySettings(t.db, projectId).pendingMainPush?.id).toBe('p1');
      expect(readRepositorySettings(t.db, projectId).lastMainPushError).toBe(RUNNER_WAITING_MESSAGE);
      expect(notes('r1')).toEqual([]);
      expect(forge.seen.some((r) => r.path.endsWith('git-receive-pack'))).toBe(false);
    };
    let ptydServer: PtydServer | undefined;
    afterEach(async () => {
      setCommandExecutor(localCommandExecutor);
      await ptydServer?.close();
      ptydServer = undefined;
    });

    it('a restart before the runner connects keeps the stored push and says it waits for the runner', async () => {
      stored(merged().commitOid);
      await t.mainPush.stop();
      setCommandExecutor(ptydCommandExecutor({ runner: t.ptyd, ops: null })); // as in production: git runs in the runner
      const next = new KeepMainPushed(t.db, t.runs, t.repository);
      next.start();
      next.resumePending();
      await next.idle();
      keptWaiting();
      await next.stop();
    });

    it('the stored push runs once core listens and the runner connects', async () => {
      const m = merged();
      stored(m.commitOid);
      setCommandExecutor(ptydCommandExecutor({ runner: t.ptyd, ops: null }));
      ptydServer = new PtydServer({ socketPath: t.config.ptydSocket });
      await ptydServer.listen();
      t.ptyd.start(); // core already listens (the git gateway)
      await t.ptyd.waitUntilConnected();
      for (let i = 0; i < 200 && readRepositorySettings(t.db, projectId).pendingMainPush; i++)
        await new Promise((r) => setTimeout(r, 50));
      await t.mainPush.idle();
      expect(readRepositorySettings(t.db, projectId).pendingMainPush).toBeNull();
      expect(remoteMain()).toBe(m.commitOid);
      expect(notes('r1')).toEqual([]);
    });

    it('the runner going away during the push keeps it for the next connection', async () => {
      const m = merged();
      setCommandExecutor(async (request) => {
        if (request.args.includes('push'))
          throw unavailable('ptyd_unavailable', 'the runner (ptyd) is not reachable');
        return localCommandExecutor(request);
      });
      writeRepositorySettings(t.db, projectId, { keepMainPushed: true });
      t.runs.note('r1', 'merged_to_main', m);
      await t.mainPush.idle();
      expect(readRepositorySettings(t.db, projectId).pendingMainPush?.commitOid).toBe(m.commitOid);
      expect(readRepositorySettings(t.db, projectId).lastMainPushError).toBe(RUNNER_WAITING_MESSAGE);
      expect(notes('r1')).toEqual([]);
      setCommandExecutor(localCommandExecutor);
      t.mainPush.resumePending();
      await t.mainPush.idle();
      expect(remoteMain()).toBe(m.commitOid);
      expect(readRepositorySettings(t.db, projectId).pendingMainPush).toBeNull();
      expect(readRepositorySettings(t.db, projectId).lastMainPushError).toBeNull();
    });

    it('switching Keep main pushed off drops the waiting note: the kept push will not run', async () => {
      stored(merged().commitOid);
      await t.mainPush.stop();
      setCommandExecutor(ptydCommandExecutor({ runner: t.ptyd, ops: null })); // the runner is not connected
      const next = new KeepMainPushed(t.db, t.runs, t.repository);
      next.start();
      next.resumePending();
      await next.idle();
      keptWaiting();
      setCommandExecutor(localCommandExecutor); // the status the switch answers with reads git
      await t.repository.update(projectId, { keepMainPushed: false });
      expect(readRepositorySettings(t.db, projectId).lastMainPushError).toBeNull();
      await next.stop();
    });

    it('switched off during the push: no waiting note is written for a push that will not run', async () => {
      const m = merged();
      setCommandExecutor(async (request) => {
        if (request.args.includes('push')) {
          // The person switches Keep main pushed off while the push is under way.
          writeRepositorySettings(t.db, projectId, { keepMainPushed: false, lastMainPushError: null });
          throw unavailable('ptyd_unavailable', 'the runner (ptyd) is not reachable');
        }
        return localCommandExecutor(request);
      });
      writeRepositorySettings(t.db, projectId, { keepMainPushed: true });
      t.runs.note('r1', 'merged_to_main', m);
      await t.mainPush.idle();
      expect(readRepositorySettings(t.db, projectId).lastMainPushError).toBeNull();
      expect(notes('r1')).toEqual([]);
    });

    it('a connected runner that does not answer: the push waits, says so, and is tried again shortly', async () => {
      const m = merged();
      await t.mainPush.stop();
      let pushes = 0;
      setCommandExecutor(async (request) => {
        if (request.args.includes('push') && ++pushes === 1)
          throw new PtydClientError('timeout', 'ptyd did not answer exec within 75000 ms');
        return localCommandExecutor(request);
      });
      writeRepositorySettings(t.db, projectId, { keepMainPushed: true });
      const next = new KeepMainPushed(t.db, t.runs, t.repository, { retryMs: 20 });
      next.start();
      try {
        t.runs.note('r1', 'merged_to_main', m);
        await next.idle();
        expect(readRepositorySettings(t.db, projectId).pendingMainPush?.commitOid).toBe(m.commitOid);
        expect(readRepositorySettings(t.db, projectId).lastMainPushError).toBe(RUNNER_WAITING_MESSAGE);
        // No reconnect comes (the runner never left): the retry timer runs it.
        for (let i = 0; i < 200 && readRepositorySettings(t.db, projectId).pendingMainPush; i++)
          await new Promise((r) => setTimeout(r, 20));
        await next.idle();
        expect(pushes).toBe(2);
        expect(remoteMain()).toBe(m.commitOid);
        expect(readRepositorySettings(t.db, projectId).pendingMainPush).toBeNull();
        expect(readRepositorySettings(t.db, projectId).lastMainPushError).toBeNull();
        expect(notes('r1')).toEqual([]);
      } finally {
        await next.stop();
      }
    });

    it('a retry that is still waiting when core stops never runs', async () => {
      const m = merged();
      await t.mainPush.stop();
      let pushes = 0;
      setCommandExecutor(async (request) => {
        if (request.args.includes('push')) {
          pushes += 1;
          throw new PtydClientError('timeout', 'ptyd did not answer exec within 75000 ms');
        }
        return localCommandExecutor(request);
      });
      writeRepositorySettings(t.db, projectId, { keepMainPushed: true });
      const next = new KeepMainPushed(t.db, t.runs, t.repository, { retryMs: 20 });
      next.start();
      t.runs.note('r1', 'merged_to_main', m);
      await next.idle();
      await next.stop();
      await new Promise((r) => setTimeout(r, 100));
      expect(pushes).toBe(1);
      expect(readRepositorySettings(t.db, projectId).pendingMainPush?.commitOid).toBe(m.commitOid);
    });
  });
});

describe('keep main pushed to an integration branch', () => {
  const INTEGRATION = 'emberline/integration';
  /** The remote's commit for `branch`, or '' when it has none. */
  const remoteBranch = (branch: string) => {
    try {
      return git(forge.bare('alice', 'app'), 'rev-parse', '--verify', '--quiet', `refs/heads/${branch}`);
    } catch {
      return '';
    }
  };

  it('a new opt-in pushes main to the integration branch, never to the default branch', async () => {
    const status = await t.repository.update(projectId, { keepMainPushed: true });
    expect(status).toMatchObject({
      pushTarget: 'integration_branch',
      integrationBranch: INTEGRATION,
      keepPushedBranch: INTEGRATION,
    });
    t.runs.note('r1', 'merged_to_main', merged());
    await t.mainPush.idle();
    expect(remoteBranch(INTEGRATION)).toBe(git(projectPath, 'rev-parse', 'HEAD'));
    expect(remoteBranch('main')).toBe('');
    // Only the integration branch's tracking ref is written; main's upstream is left alone.
    expect(git(projectPath, 'rev-parse', `refs/remotes/origin/${INTEGRATION}`)).toBe(
      git(projectPath, 'rev-parse', 'HEAD'),
    );
    expect(readRepositorySettings(t.db, projectId).lastMainPushError).toBeNull();
  });

  it('a later merge fast-forwards the integration branch', async () => {
    await t.repository.update(projectId, { keepMainPushed: true });
    t.runs.note('r1', 'merged_to_main', merged());
    await t.mainPush.idle();
    commit(projectPath, 'next.txt');
    t.runs.note('r1', 'merged_to_main', merged());
    await t.mainPush.idle();
    expect(remoteBranch(INTEGRATION)).toBe(git(projectPath, 'rev-parse', 'HEAD'));
  });

  it('someone pushed to the integration branch: nothing is forced and the failure names the branch', async () => {
    await t.repository.update(projectId, { keepMainPushed: true });
    t.runs.note('r1', 'merged_to_main', merged());
    await t.mainPush.idle();
    const elsewhere = path.join(t.dir, 'elsewhere');
    execFileSync('git', ['clone', '-q', '-b', INTEGRATION, forge.bare('alice', 'app'), elsewhere]);
    commit(elsewhere, 'theirs.txt');
    git(elsewhere, 'push', '-q', 'origin', INTEGRATION);
    const theirs = git(elsewhere, 'rev-parse', 'HEAD');
    commit(projectPath, 'ours.txt');
    t.runs.note('r1', 'merged_to_main', merged());
    await t.mainPush.idle();
    expect(remoteBranch(INTEGRATION)).toBe(theirs);
    const reason = integrationDivergedMessage(INTEGRATION);
    expect(reason).toContain(INTEGRATION);
    expect(notes('r1').map((n) => n.payload)).toEqual([{ reason }]);
    expect((await t.repository.status(projectId)).lastMainPushError).toBe(reason);
  });

  it('pushes to the integration branch the project names', async () => {
    await t.repository.update(projectId, { keepMainPushed: true, integrationBranch: 'factory/next' });
    t.runs.note('r1', 'merged_to_main', merged());
    await t.mainPush.idle();
    expect(remoteBranch('factory/next')).toBe(git(projectPath, 'rev-parse', 'HEAD'));
    expect(remoteBranch(INTEGRATION)).toBe('');
  });

  it('a project that pushed its default branch before 0.8.0 keeps pushing it', async () => {
    writeRepositorySettings(t.db, projectId, { keepMainPushed: true }); // stored without a target
    expect((await t.repository.status(projectId)).pushTarget).toBe('default_branch');
    // Switched off and on again: still the default branch (the choice is stored on the first change).
    await t.repository.update(projectId, { keepMainPushed: false });
    const status = await t.repository.update(projectId, { keepMainPushed: true });
    expect(status).toMatchObject({ pushTarget: 'default_branch', keepPushedBranch: 'main' });
    t.runs.note('r1', 'merged_to_main', merged());
    await t.mainPush.idle();
    expect(remoteMain()).toBe(git(projectPath, 'rev-parse', 'HEAD'));
    expect(remoteBranch(INTEGRATION)).toBe('');
  });

  it('another setting chooses no push target, so a push that is asked for goes to the default branch', async () => {
    const commitIdentity = { name: 'Shop', email: 'shop@example.com' };
    await t.repository.update(projectId, { commitIdentity });
    const settings = readRepositorySettings(t.db, projectId);
    expect(settings.pushTarget).toBeUndefined();
    expect(askedPushBranch(settings, 'main')).toBe('main');
    await t.repository.update(projectId, { keepMainPushed: true });
    expect(askedPushBranch(readRepositorySettings(t.db, projectId), 'main')).toBe(INTEGRATION);
  });

  it('refuses the default branch as the integration branch; a new target drops the old failure', async () => {
    await expect(t.repository.update(projectId, { integrationBranch: 'main' })).rejects.toThrow(
      /must not be main/,
    );
    await expect(t.repository.update(projectId, { integrationBranch: '-x' })).rejects.toThrow();
    writeRepositorySettings(t.db, projectId, { keepMainPushed: true, lastMainPushError: DIVERGED_MESSAGE });
    const status = await t.repository.update(projectId, { pushTarget: 'integration_branch' });
    expect(status.lastMainPushError).toBeNull();
    expect(status.keepPushedBranch).toBe(INTEGRATION);
  });
});

describe('keep pushed with a working branch', () => {
  const remoteBranch = (branch: string) => {
    try {
      return git(forge.bare('alice', 'app'), 'rev-parse', '--verify', '--quiet', `refs/heads/${branch}`);
    } catch {
      return '';
    }
  };
  /** main published once, then `develop` checked out and chosen as the working branch. */
  const onDevelop = async () => {
    await t.repository.pushMain(projectId);
    git(projectPath, 'checkout', '-q', '-b', 'develop');
    writeRepositorySettings(t.db, projectId, {
      keepMainPushed: true,
      pushTarget: 'integration_branch',
      workingBranch: 'develop',
    });
    return { main: remoteMain(), check: readRepositorySettings(t.db, projectId).lastRemoteCheck };
  };

  it('with a working branch, a merge pushes that branch and never main', async () => {
    const before = await onDevelop();
    const res = await merge('w1', worktree('w1'));
    noteMerge('w1', res);
    await t.mainPush.idle();
    expect(notes('w1')).toEqual([]);
    expect(remoteBranch('develop')).toBe(res.commitOid);
    expect(remoteMain()).toBe(before.main);
    expect(remoteBranch('emberline/integration')).toBe('');
    expect(git(projectPath, 'rev-parse', 'refs/remotes/origin/develop')).toBe(res.commitOid);
    // main's upstream and the read of origin's main are main's alone.
    expect(readRepositorySettings(t.db, projectId).lastRemoteCheck).toEqual(before.check);
    expect(readRepositorySettings(t.db, projectId).lastMainPushError).toBeNull();
    // A later merge fast-forwards it.
    const next = await merge('w2', worktree('w2'));
    noteMerge('w2', next);
    await t.mainPush.idle();
    expect(remoteBranch('develop')).toBe(next.commitOid);
    expect(remoteMain()).toBe(before.main);
  });

  it('a working branch that moved after the merge is not pushed, and someone else’s push to it is never forced', async () => {
    await onDevelop();
    const res = await merge('w3', worktree('w3'));
    commit(projectPath, 'agent.txt'); // develop moves after the merge
    noteMerge('w3', res);
    await t.mainPush.idle();
    expect(remoteBranch('develop')).toBe('');
    const [moved] = notes('w3').map((n) => (n.payload as { reason: string }).reason);
    expect(moved).toContain('develop');

    git(projectPath, 'reset', '-q', '--hard', 'HEAD~1');
    noteMerge('w3', res);
    await t.mainPush.idle();
    expect(remoteBranch('develop')).toBe(res.commitOid);
    const elsewhere = path.join(t.dir, 'elsewhere');
    execFileSync('git', ['clone', '-q', '-b', 'develop', forge.bare('alice', 'app'), elsewhere]);
    commit(elsewhere, 'theirs.txt');
    git(elsewhere, 'push', '-q', 'origin', 'develop');
    const theirs = git(elsewhere, 'rev-parse', 'HEAD');
    const ours = await merge('w4', worktree('w4'));
    noteMerge('w4', ours);
    await t.mainPush.idle();
    expect(remoteBranch('develop')).toBe(theirs);
    const [diverged] = notes('w4').map((n) => (n.payload as { reason: string }).reason);
    expect(diverged).toContain('develop');
    expect(diverged).not.toContain("project's main");
  });

  it('names the working branch as where Keep pushed goes, and a push target change keeps its failure', async () => {
    await onDevelop();
    expect(await t.repository.status(projectId)).toMatchObject({
      workingBranch: 'develop',
      keepPushedBranch: 'develop',
    });
    writeRepositorySettings(t.db, projectId, { lastMainPushError: 'develop failed' });
    // The 0.8.0 target does not apply while a working branch is stored: nothing changed for it.
    const status = await t.repository.update(projectId, { pushTarget: 'default_branch' });
    expect(status.keepPushedBranch).toBe('develop');
    expect(status.lastMainPushError).toBe('develop failed');
    // Without the working branch, the target is the 0.8.0 one again.
    writeRepositorySettings(t.db, projectId, { workingBranch: undefined });
    expect(await t.repository.status(projectId)).toMatchObject({
      workingBranch: 'main',
      keepPushedBranch: 'main',
    });
  });

  it('a merge into a branch that is not the working branch says so, and nothing is pushed', async () => {
    await onDevelop();
    git(projectPath, 'checkout', '-q', '-b', 'side');
    const before = forge.seen.filter((r) => r.path.endsWith('git-receive-pack')).length;
    noteMerge('s2', await merge('s2', worktree('s2')));
    await t.mainPush.idle();
    expect(forge.seen.filter((r) => r.path.endsWith('git-receive-pack')).length).toBe(before);
    const [reason] = notes('s2').map((n) => (n.payload as { reason: string }).reason);
    expect(reason).toContain('The merge went into side');
  });
});
