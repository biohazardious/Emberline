import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import type { Run, RunDiffSummary, RunMergeCheck } from '@emberline/protocol';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { runs } from './db/schema.js';
import { decideMerge, type MergeFacts } from './review/merge-check.js';
import { authHeaders, createTestApp, setupAndLogin, type TestApp } from './test-utils.js';

const facts = (over: Partial<MergeFacts> = {}, run: Partial<MergeFacts['run']> = {}): MergeFacts => ({
  run: {
    state: 'done',
    status: { kind: 'ready', reason: 'finished', detail: null, since: '', until: null, seen: true },
    attention: null,
    cancelled: false,
    predecessorRunId: null,
    ...run,
  },
  target: 'main',
  repository: true,
  worktree: true,
  setAside: false,
  undone: false,
  changed: true,
  merged: false,
  conflicts: [],
  comments: 0,
  carried: null,
  secrets: 0,
  ...over,
});
const status = (kind: Run['status']['kind'], reason: Run['status']['reason']): Run['status'] => ({
  kind,
  reason,
  detail: null,
  since: '',
  until: null,
  seen: false,
});
const held = (detail: string) => ({
  attention: { reason: 'held', detail, since: '', occurrence: '1' } as Run['attention'],
  status: status('needs_you', 'held'),
});
const codes = (f: MergeFacts) => decideMerge(f).reasons.map((r) => r.code);

describe('whether a run can be merged', () => {
  it('is ready only when nothing stands in the way', () => {
    expect(decideMerge(facts())).toEqual({ state: 'ready', reasons: [], canForce: false });
  });

  it('is never ready while the agent works, asks, waits, or its checks run', () => {
    for (const [state, s, code] of [
      ['working', status('working', 'running'), 'running'],
      ['waiting_input', status('needs_you', 'question'), 'question'],
      ['queued', status('waiting', 'slot'), 'waiting'],
      ['rate_limited', status('waiting', 'usage_limit'), 'waiting'],
      ['done', status('working', 'checks'), 'checks_running'],
    ] as const) {
      const verdict = decideMerge(facts({}, { state, status: s }));
      expect(verdict.state).toBe('active');
      expect(verdict.reasons.map((r) => r.code)).toEqual([code]);
      expect(verdict.canForce).toBe(false);
    }
  });

  it('names the open comments, the carried ones and a hold, and lets a person merge past them', () => {
    const verdict = decideMerge(
      facts({ comments: 3, carried: { count: 2, fromRun: 'r0' } }, held('Build checks failed')),
    );
    expect(verdict).toMatchObject({ state: 'blocked', canForce: true });
    expect(verdict.reasons.map((r) => r.text)).toEqual([
      '1 blocking comment is open.',
      'Check that 2 blocking comments from the previous attempt were addressed.',
      'Build checks failed.',
    ]);
  });

  it('cannot be forced past a conflict, a lost worktree or a history Match origin replaced', () => {
    const conflict = decideMerge(facts({ conflicts: ['a.ts', 'b.ts'] }, held('Merge failed')));
    expect(conflict.reasons).toEqual([
      { code: 'conflict', text: 'It conflicts with main in 2 files.', files: ['a.ts', 'b.ts'] },
    ]);
    expect(conflict.canForce).toBe(false);
    expect(decideMerge(facts({ worktree: false })).canForce).toBe(false);
    expect(codes(facts({ setAside: true }))).toEqual(['set_aside']);
    expect(codes(facts({ repository: false }))).toEqual(['no_repository']);
    // The result that was not kept still carries the mark of its side.
    expect(codes(facts({ worktree: false }, { contender: 'a', status: status('done', 'not_kept') }))).toEqual(
      ['not_kept'],
    );
  });

  it('a merge that failed before but goes through now still says so once, a settled review hold does not', () => {
    expect(codes(facts({}, held('Merge failed')))).toEqual(['held']);
    expect(decideMerge(facts({}, held('Blocking review comments'))).state).toBe('ready');
  });

  it('knows a merged run and one that changed nothing', () => {
    expect(decideMerge(facts({ merged: true, changed: false })).state).toBe('merged');
    expect(decideMerge(facts({ changed: false })).state).toBe('empty');
  });

  it('warns about a failed or stopped run and about secrets', () => {
    expect(codes(facts({}, { state: 'failed' }))).toEqual(['failed']);
    expect(codes(facts({}, { cancelled: true }))).toEqual(['stopped']);
    expect(codes(facts({ secrets: 1 }))).toEqual(['secret']);
  });
});

describe('GET /api/runs/:id/merge-check', () => {
  let t: TestApp;
  let cookie: string;
  beforeEach(async () => {
    t = await createTestApp();
    cookie = await setupAndLogin(t.app);
  });
  afterEach(async () => {
    vi.restoreAllMocks();
    await t.close();
  });
  const api = (method: 'GET' | 'POST', url: string, payload?: object) =>
    t.app.inject({ method, url, payload, headers: authHeaders(cookie) });
  const git = (cwd: string, ...args: string[]) =>
    execFileSync('git', ['-c', 'user.email=t@example.com', '-c', 'user.name=t', '-C', cwd, ...args], {
      encoding: 'utf8',
    });

  /** A finished run on its own branch with one uncommitted file. */
  async function finishedRun() {
    const { project } = (await api('POST', '/api/projects', { name: 'Verdict', initGit: false })).json();
    git(project.path, 'init', '-q', '-b', 'main');
    writeFileSync(path.join(project.path, 'shared.txt'), 'one\n');
    git(project.path, 'add', '-A');
    git(project.path, 'commit', '-q', '-m', 'init');
    const run = { id: 'r1' };
    const worktree = path.join(path.dirname(project.path), '.worktrees', run.id);
    mkdirSync(path.dirname(worktree), { recursive: true });
    git(project.path, 'worktree', 'add', '-q', '-b', 'run-1', worktree);
    t.db
      .insert(runs)
      .values({
        id: run.id,
        projectId: project.id,
        agent: 'claude',
        state: 'done',
        prompt: 'x',
        branch: 'run-1',
        worktreePath: worktree,
        hookTokenHash: 'x',
        stateChangedAt: new Date(),
        createdAt: new Date(),
      })
      .run();
    writeFileSync(path.join(worktree, 'new.ts'), 'export const a = 1;\n');
    return { project: project as { id: string; path: string }, run, worktree };
  }
  const check = async (id: string) =>
    (await api('GET', `/api/runs/${id}/merge-check`)).json() as RunMergeCheck;

  it('answers for uncommitted work, and sees a conflict before the merge is tried', async () => {
    const { project, run, worktree } = await finishedRun();
    const ready = await check(run.id);
    expect(ready).toMatchObject({ state: 'ready', target: 'main', reasons: [], reviewedAt: null });
    expect(ready.checks.map((c) => [c.id, c.state])).toEqual([
      ['build', 'pending'],
      ['secrets', 'passed'],
      ['hygiene', 'passed'],
      ['conflicts', 'passed'],
    ]);

    writeFileSync(path.join(worktree, 'shared.txt'), 'theirs\n');
    writeFileSync(path.join(project.path, 'shared.txt'), 'ours\n');
    git(project.path, 'commit', '-q', '-am', 'main moved');
    const before = git(worktree, 'status', '--porcelain');
    expect(await check(run.id)).toMatchObject({
      state: 'blocked',
      canForce: false,
      reasons: [{ code: 'conflict', files: ['shared.txt'] }],
    });
    // Asking changes nothing in the worktree.
    expect(git(worktree, 'status', '--porcelain')).toBe(before);
  });

  it('shows only what is new since changes were asked for, untracked files included', async () => {
    const { project, run, worktree } = await finishedRun();
    writeFileSync(path.join(worktree, 'old.ts'), 'export const old = 1;\n');
    expect((await api('GET', `/api/runs/${run.id}/diff?scope=review`)).statusCode).toBe(409);
    vi.spyOn(t.runs, 'prompt').mockImplementation(async (id) => t.runs.getRun(id));
    const sent = await api('POST', `/api/runs/${run.id}/review/request-changes`, { note: 'More.' });
    expect(sent.statusCode).toBe(200);
    expect((await check(run.id)).reviewedAt).not.toBeNull();
    const none = (await api('GET', `/api/runs/${run.id}/diff?scope=review`)).json() as RunDiffSummary;
    expect(none.files).toEqual([]);

    writeFileSync(path.join(worktree, 'new.ts'), 'export const a = 2;\n');
    git(worktree, 'add', '-A');
    git(worktree, 'commit', '-q', '-m', 'work');
    const since = (await api('GET', `/api/runs/${run.id}/diff?scope=review`)).json() as RunDiffSummary;
    expect(since.files.map((f) => [f.path, f.status, f.additions, f.deletions])).toEqual([
      ['new.ts', 'modified', 1, 1],
    ]);
    const file = (await api('GET', `/api/runs/${run.id}/diff/file?scope=review&path=new.ts`)).json();
    expect(file).toMatchObject({ original: 'export const a = 1;\n', modified: 'export const a = 2;\n' });

    const refs = () => git(project.path, 'for-each-ref', '--format=%(refname)', 'refs/emberline/');
    expect(refs().trim()).toBe(`refs/emberline/review/${run.id}`);
    await t.runs.remove(run.id);
    expect(refs()).toBe('');
  });
});
