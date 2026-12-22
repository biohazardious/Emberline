import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import type { GitCommitsPage, RunMergeCheck, RunMergeUndo, Ticket } from '@emberline/protocol';
import { eq } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { runs } from '../db/schema.js';
import { isEmberlineMergeCommit } from '../factory/merge.js';
import { updateFactorySettings } from '../factory/settings.js';
import { authHeaders, createTestApp, setupAndLogin, startGitGateway, type TestApp } from '../test-utils.js';
import { conflictTicketText, undoMessage, undoneNote } from './merge-undo.js';

let t: TestApp;
let cookie: string;
let projectId: string;
let dir: string;

const git = (cwd: string, ...args: string[]) =>
  execFileSync('git', ['-C', cwd, '-c', 'user.name=t', '-c', 'user.email=t@e', ...args], {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  }).trim();
const send = (method: 'GET' | 'POST' | 'PATCH', url: string, payload?: object) =>
  t.app.inject({ method, url, headers: authHeaders(cookie), ...(payload ? { payload } : {}) });
const write = (cwd: string, file: string, text: string) => writeFileSync(path.join(cwd, file), text);
const read = (file: string) => readFileSync(path.join(dir, file), 'utf8');

const preview = (runId: string) => send('GET', `/api/runs/${runId}/merge-undo`);
/** Does what the preview offers. */
const act = async (runId: string) => {
  const { action, head } = (await preview(runId)).json<RunMergeUndo>();
  return send('POST', `/api/runs/${runId}/merge-undo`, { action, head });
};
const ticketOf = async (id: string) =>
  (await send('GET', `/api/projects/${projectId}/tickets`)).json<Ticket[]>().find((x) => x.id === id)!;
const check = async (runId: string) =>
  (await send('GET', `/api/runs/${runId}/merge-check`)).json<RunMergeCheck>();
const merge = (runId: string) => send('POST', `/api/projects/${projectId}/sync-worktree`, { runId });

/** A finished run (with a ticket) whose work is `files`, not merged yet. */
async function finishedRun(id: string, files: Record<string, string>, withTicket = true) {
  const ticket = withTicket
    ? (await send('POST', `/api/projects/${projectId}/tickets`, { title: id, body: 'Do it.' })).json<Ticket>()
    : null;
  const worktreePath = path.join(t.dir, `wt-${id}`);
  git(dir, 'worktree', 'add', '-q', '-b', `emberline/${id}`, worktreePath);
  for (const [file, text] of Object.entries(files)) write(worktreePath, file, text);
  const now = new Date();
  t.db
    .insert(runs)
    .values({
      id,
      projectId,
      ticketId: ticket?.id ?? null,
      agent: 'claude',
      state: 'done',
      title: id,
      worktreePath,
      branch: `emberline/${id}`,
      hookTokenHash: `h-${id}`,
      stateChangedAt: now,
      createdAt: now,
      endedAt: now,
    })
    .run();
  return { id, worktreePath, ticket };
}

async function mergedRun(id: string, files: Record<string, string>, withTicket = true) {
  const run = await finishedRun(id, files, withTicket);
  expect((await merge(id)).json()).toMatchObject({ ok: true, alreadyMerged: false });
  if (run.ticket) await send('PATCH', `/api/tickets/${run.ticket.id}`, { status: 'done' });
  return run;
}

beforeEach(async () => {
  t = await createTestApp();
  await startGitGateway(t);
  cookie = await setupAndLogin(t.app);
  const made = await send('POST', '/api/projects', { name: 'Undo App', initGit: true });
  ({ id: projectId, path: dir } = made.json<{ project: { id: string; path: string } }>().project);
  write(dir, 'app.txt', 'one\ntwo\nthree\n');
  git(dir, 'add', 'app.txt');
  git(dir, 'commit', '-q', '-m', 'feat: app');
});
afterEach(() => t.close());

describe('undoing one merge', () => {
  it('takes only that work out, keeps what was merged later, and sends its ticket to Backlog', async () => {
    const bad = await mergedRun('bad', { 'bad.txt': 'bad\n', 'app.txt': 'ONE changed\ntwo\nthree\n' });
    await mergedRun('good', { 'good.txt': 'good\n' });
    const head = git(dir, 'rev-parse', 'HEAD');

    expect((await preview('bad')).json()).toMatchObject({
      action: 'undo',
      branch: 'main',
      head,
      commits: [{ subject: `Merge ${bad.ticket!.key} (emberline/bad)` }],
      later: 1,
      files: ['app.txt', 'bad.txt'],
      fileCount: 2,
      conflicts: [],
      dirty: false,
      ticket: { key: bad.ticket!.key, to: 'backlog' },
    });
    // Looking changes nothing.
    expect(git(dir, 'rev-parse', 'HEAD')).toBe(head);

    const res = await act('bad');
    expect(res.statusCode).toBe(200);
    const { sha } = res.json<{ sha: string }>();
    expect(git(dir, 'rev-parse', 'HEAD')).toBe(sha);
    expect(git(dir, 'rev-parse', 'HEAD^')).toBe(head);
    expect(git(dir, 'status', '--porcelain')).toBe('');
    expect(git(dir, 'log', '-1', '--format=%s')).toBe(`Revert "Merge ${bad.ticket!.key} (emberline/bad)"`);
    expect(existsSync(path.join(dir, 'bad.txt'))).toBe(false);
    expect(read('app.txt')).toBe('one\ntwo\nthree\n');
    expect(read('good.txt')).toBe('good\n');

    const ticket = await ticketOf(bad.ticket!.id);
    expect(ticket.status).toBe('backlog');
    expect(ticket.body).toContain('Do it.\n\nMerge undone on ');
    expect(ticket.body).toContain(`git revert ${sha.slice(0, 12)}`);
    expect(t.runs.getRun('bad').status).toMatchObject({ kind: 'done', reason: 'undone' });
    // Keep main pushed publishes it as Emberline's own commit.
    expect(isEmberlineMergeCommit(dir, sha)).toBe(true);
  });

  it('brings the merge back, and can undo it once more', async () => {
    const run = await mergedRun('work', { 'work.txt': 'work\n' });
    await act('work');
    expect(await check('work')).toMatchObject({
      state: 'blocked',
      undo: 'restore',
      canForce: false,
      reasons: [{ code: 'undone' }],
    });

    expect((await preview('work')).json()).toMatchObject({
      action: 'restore',
      files: ['work.txt'],
      ticket: { to: 'done' },
    });
    expect((await act('work')).statusCode).toBe(200);
    expect(read('work.txt')).toBe('work\n');
    expect(git(dir, 'log', '-1', '--format=%s')).toBe(`Reapply "Merge ${run.ticket!.key} (emberline/work)"`);
    expect(await ticketOf(run.ticket!.id)).toMatchObject({ status: 'done', body: 'Do it.' });
    expect(t.runs.getRun('work').status.reason).toBe('merged');
    expect(await check('work')).toMatchObject({ state: 'merged', undo: 'undo' });

    expect((await act('work')).statusCode).toBe(200);
    expect(existsSync(path.join(dir, 'work.txt'))).toBe(false);
  });

  it('undoes every merge of a run that was merged twice', async () => {
    const run = await mergedRun('twice', { 'a.txt': 'a\n' });
    write(run.worktreePath, 'a.txt', 'a2\n');
    write(run.worktreePath, 'b.txt', 'b\n');
    expect((await merge('twice')).json()).toMatchObject({ ok: true, alreadyMerged: false });
    expect((await preview('twice')).json<RunMergeUndo>().commits).toHaveLength(2);
    expect((await act('twice')).statusCode).toBe(200);
    expect(existsSync(path.join(dir, 'a.txt'))).toBe(false);
    expect(existsSync(path.join(dir, 'b.txt'))).toBe(false);
  });

  it('works for a run without a ticket, and its merge is known in the history', async () => {
    await mergedRun('loose', { 'loose.txt': 'x\n' }, false);
    const page = (await send('GET', `/api/projects/${projectId}/git/commits`)).json<GitCommitsPage>();
    expect(page.commits.map((c) => c.mergedRunId)).toEqual([
      'loose',
      ...page.commits.slice(1).map(() => null),
    ]);
    expect((await preview('loose')).json()).toMatchObject({ action: 'undo', ticket: null });
    expect((await act('loose')).statusCode).toBe(200);
    expect(existsSync(path.join(dir, 'loose.txt'))).toBe(false);
  });

  it('names the files later work changed in the same place, changes nothing, and makes one ticket for it', async () => {
    await mergedRun('first', { 'app.txt': 'ONE changed\ntwo\nthree\n' });
    await mergedRun('second', { 'app.txt': 'ONE changed again\ntwo\nthree\n' });
    const head = git(dir, 'rev-parse', 'HEAD');
    expect((await preview('first')).json()).toMatchObject({ conflicts: ['app.txt'], conflictTicketId: null });
    expect((await act('first')).json()).toMatchObject({ error: 'undo_conflict' });
    expect(git(dir, 'rev-parse', 'HEAD')).toBe(head);
    expect(git(dir, 'status', '--porcelain')).toBe('');

    const made = (await send('POST', '/api/runs/first/merge-undo/ticket')).json<{ ticketId: string }>();
    const ticket = await ticketOf(made.ticketId);
    expect(ticket.body).toContain('- app.txt');
    expect(ticket.body).toMatch(/git revert --no-edit -m 1 [0-9a-f]{40}/);
    expect((await send('POST', '/api/runs/first/merge-undo/ticket')).json()).toEqual(made);
    expect((await preview('first')).json()).toMatchObject({ conflictTicketId: made.ticketId });
  });

  it('is refused over uncommitted edits, after new commits, and while the agent works', async () => {
    await mergedRun('work', { 'work.txt': 'work\n' });
    const seen = (await preview('work')).json<RunMergeUndo>();
    write(dir, 'app.txt', 'my edit\n');
    expect((await preview('work')).json()).toMatchObject({ dirty: true });
    expect((await act('work')).json()).toMatchObject({ error: 'workspace_dirty' });
    expect(read('app.txt')).toBe('my edit\n');

    git(dir, 'commit', '-q', '-am', 'my edit');
    const late = await send('POST', '/api/runs/work/merge-undo', { action: 'undo', head: seen.head });
    expect(late.json()).toMatchObject({ error: 'moved' });

    t.db.update(runs).set({ state: 'working' }).where(eq(runs.id, 'work')).run();
    expect((await preview('work')).json()).toMatchObject({ error: 'run_unfinished' });
    expect(read('work.txt')).toBe('work\n');
  });

  it('says so when there is nothing to undo', async () => {
    await finishedRun('open', { 'open.txt': 'x\n' });
    expect((await preview('open')).json()).toMatchObject({ error: 'not_merged' });
    await mergedRun('gone', { 'gone.txt': 'x\n' });
    git(dir, 'rm', '-q', 'gone.txt');
    git(dir, 'commit', '-q', '-m', 'remove it by hand');
    expect((await preview('gone')).json()).toMatchObject({ error: 'nothing_left' });
  });

  it('offers the undo again when a roll back took the undoing off the branch', async () => {
    await mergedRun('work', { 'work.txt': 'work\n' });
    const merged = git(dir, 'rev-parse', 'HEAD');
    await act('work');
    git(dir, 'reset', '-q', '--hard', merged);
    expect((await preview('work')).json()).toMatchObject({ action: 'undo' });
    git(dir, 'reset', '-q', '--hard', `${merged}^`);
    expect((await preview('work')).json()).toMatchObject({ error: 'not_merged' });
    expect((await check('work')).undo).toBeNull();
  });
});

describe('a run whose merge was undone', () => {
  it('is not merged again, not even as "already merged", and its new work is not merged without the old', async () => {
    const run = await mergedRun('work', { 'work.txt': 'work\n' });
    await act('work');
    const head = git(dir, 'rev-parse', 'HEAD');
    expect((await merge('work')).json()).toMatchObject({ error: 'run_undone', ticketId: run.ticket!.id });
    write(run.worktreePath, 'more.txt', 'more\n');
    expect((await merge('work')).json()).toMatchObject({ error: 'run_undone' });
    expect(git(dir, 'rev-parse', 'HEAD')).toBe(head);

    await act('work');
    expect((await merge('work')).json()).toMatchObject({ ok: true, alreadyMerged: false });
    expect(read('more.txt')).toBe('more\n');
    expect(read('work.txt')).toBe('work\n');
  });

  it('is built on by a new branch that reverts the undoing first', async () => {
    await mergedRun('work', { 'work.txt': 'work\n' });
    const { sha } = (await act('work')).json<{ sha: string }>();
    const next = await finishedRun('next', {});
    git(next.worktreePath, 'revert', '--no-edit', sha);
    write(next.worktreePath, 'work.txt', 'fixed\n');
    expect((await merge('next')).json()).toMatchObject({ ok: true });
    expect(read('work.txt')).toBe('fixed\n');
  });

  it('leaves its ticket in Backlog when the factory picks Backlog up by itself', async () => {
    const run = await mergedRun('work', { 'work.txt': 'work\n' });
    await act('work');
    updateFactorySettings(t.db, { autoPickupReady: true, autoPickupBacklog: true });
    expect(await t.tickets.dispatchNextReadyTicket(projectId)).toEqual([]);
    expect((await ticketOf(run.ticket!.id)).status).toBe('backlog');
  });
});

describe('the texts', () => {
  it('never nests Revert and Reapply', () => {
    const commit = { oid: 'abc', subject: 'Merge A-1 (x)' };
    expect(undoMessage('undo', [commit])).toBe('Revert "Merge A-1 (x)"\n\nThis reverts commit abc.');
    expect(undoMessage('restore', [{ oid: 'abc', subject: 'Revert "Merge A-1 (x)"' }])).toMatch(
      /^Reapply "Merge A-1 \(x\)"\n/,
    );
    expect(undoMessage('undo', [{ oid: 'abc', subject: 'Reapply "Merge A-1 (x)"' }])).toMatch(
      /^Revert "Merge A-1 \(x\)"\n/,
    );
  });

  it('keeps one note on the ticket, and none of the person’s text is lost', () => {
    const once = undoneNote('Mine.', 'main', 'aaa');
    const twice = undoneNote(once, 'main', 'bbb');
    expect(twice).toContain('Mine.');
    expect(twice).not.toContain('aaa');
    expect(undoneNote(twice, 'main', null)).toBe('Mine.');
    const full = 'x'.repeat(50_000);
    expect(undoneNote(full, 'main', 'aaa').startsWith(full)).toBe(true);
  });

  it('asks the agent for the reversal, newest merge first', () => {
    const { body } = conflictTicketText(
      {
        action: 'undo',
        branch: 'main',
        commits: [
          { oid: 'b2', shortSha: 'b2', subject: 's', merge: true },
          { oid: 'a1', shortSha: 'a1', subject: 's', merge: false },
        ],
      },
      'A-1',
      ['x.ts'],
    );
    expect(body).toContain('- `git revert --no-edit -m 1 b2`\n- `git revert --no-edit a1`');
  });
});
