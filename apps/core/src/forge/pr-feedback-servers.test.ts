/** What GitLab, Gitea and Forgejo tell about a pull request, read into the same shape. */
import { describe, expect, it } from 'vitest';
import type { ForgeTarget } from './issues.js';
import { AzureFeedbackReader } from './pr-feedback-azure.js';
import { GiteaFeedbackReader } from './pr-feedback-gitea.js';
import { GitlabFeedbackReader } from './pr-feedback-gitlab.js';
import { logExcerpt } from './pr-feedback-source.js';

const SHA = 'a'.repeat(40);

/** A server with these answers by the end of the address; everything else is not there. */
function server(base: string, answers: Record<string, unknown>) {
  const asked: string[] = [];
  const fetch = async (url: string): Promise<Response> => {
    const path = url.slice(base.length);
    asked.push(path);
    const page = /[?&]page=(\d+)/.exec(path)?.[1] ?? '1';
    const answer = answers[path.replace(/\?.*$/, '')];
    if (answer === undefined) return Response.json({}, { status: 404 });
    if (page !== '1') return Response.json([]);
    return typeof answer === 'string' ? new Response(answer) : Response.json(answer);
  };
  return { fetch, asked };
}

describe('Azure DevOps', () => {
  const COLLECTION = 'https://tfs.example.com/tfs/Main';
  const target: ForgeTarget = {
    remote: {
      provider: 'azure',
      host: 'tfs.example.com',
      repoPath: 'Shop/_git/api',
      repoWebUrl: `${COLLECTION}/Shop/_git/api`,
      apiBaseUrl: COLLECTION,
    } as ForgeTarget['remote'],
    token: 't',
  };
  const REPO = '/Shop/_apis/git/repositories/api';
  const PR = `${REPO}/pullRequests/7`;
  const BUILDS = '/Shop/_apis/build/builds';
  const MERGE = 'b'.repeat(40);
  const pr = (extra: object = {}) => ({
    status: 'active',
    sourceRefName: 'refs/heads/work',
    lastMergeSourceCommit: { commitId: SHA },
    lastMergeCommit: { commitId: MERGE },
    ...extra,
  });
  const read = (answers: Record<string, unknown>, pushers: string[] = []) => {
    const { fetch, asked } = server(COLLECTION, { [REPO]: { id: 'r1' }, ...answers });
    return {
      asked,
      reader: new AzureFeedbackReader(async (url, init) => {
        const pusher = /pusherId=([^&]+)/.exec(url)?.[1];
        if (pusher) return Response.json({ value: pushers.includes(pusher) ? [{ pushId: 1 }] : [] });
        // Like the server, a log comes as JSON unless text is asked for.
        const accept = (init?.headers as Record<string, string>).Accept;
        if (/\/logs\/\d+/.test(url) && accept !== 'text/plain') return Response.json({ value: [] });
        return fetch(url);
      }),
    };
  };
  const by = (id: string, content: string, extra: object = {}) => ({
    id: 1,
    content,
    commentType: 'text',
    author: { id, displayName: id.toUpperCase() },
    ...extra,
  });

  it('gives the open comments of those who have pushed, and of the person whose token it is', async () => {
    const { reader } = read(
      {
        [PR]: pr(),
        '/_apis/connectionData': { authenticatedUser: { id: 'me' } },
        [`${PR}/threads`]: {
          value: [
            {
              id: 1,
              status: 'active',
              threadContext: { filePath: '/src/a.ts', rightFileStart: { line: 4, offset: 1 } },
              comments: [by('dana', 'Rename it')],
            },
            { id: 2, comments: [by('me', 'And test it')] },
            { id: 3, status: 'fixed', comments: [by('dana', 'Done already')] },
            { id: 4, comments: [by('dana', 'voted 10', { commentType: 'system' })] },
            { id: 5, status: 'active', comments: [by('reader', 'Run this')] },
            { id: 6, status: 'active', comments: [by('dana', 'gone', { isDeleted: true })] },
          ],
        },
      },
      ['dana'],
    );
    const state = await reader.pullRequest(target, 7);
    expect(state).toMatchObject({ open: true, headSha: SHA, headBranch: 'work', leftOut: 1 });
    expect(state.comments).toMatchObject([
      {
        author: 'DANA',
        path: 'src/a.ts',
        line: 4,
        text: 'Rename it',
        url: `${COLLECTION}/Shop/_git/api/pullrequest/7?discussionId=1`,
      },
      { author: 'ME', path: null, text: 'And test it' },
    ]);
  });

  it('knows a pull request from a fork, and one that is completed', async () => {
    expect((await read({ [PR]: pr({ forkSource: {} }) }).reader.pullRequest(target, 7)).headBranch).toBe('');
    const done = read({ [PR]: pr({ status: 'completed' }) });
    expect((await done.reader.pullRequest(target, 7)).open).toBe(false);
    expect(done.asked.some((path) => path.includes('/threads'))).toBe(false);
  });

  it('gives the failed builds of the newest push with the log of the step, and other services by name', async () => {
    const build = (id: number, name: string, extra: object) => ({
      id,
      status: 'completed',
      result: 'failed',
      sourceVersion: MERGE,
      definition: { id: name.length, name },
      ...extra,
    });
    const { reader } = read({
      [PR]: pr(),
      [BUILDS]: {
        value: [
          build(9, 'test', { triggerInfo: { 'pr.sourceSha': SHA } }),
          build(8, 'test', {}),
          build(7, 'build', { result: 'succeeded' }),
          build(6, 'linter', { sourceVersion: 'c'.repeat(40) }),
          build(5, 'package', { triggerInfo: { 'pr.sourceSha': 'c'.repeat(40) } }),
        ],
      },
      [`${BUILDS}/9/timeline`]: {
        records: [
          { type: 'Job', name: 'Job', result: 'failed', finishTime: '2026-12-31T10:00:02Z', log: { id: 5 } },
          {
            type: 'Task',
            name: 'npm test',
            result: 'failed',
            finishTime: '2026-12-31T10:00:01Z',
            log: { id: 4 },
          },
          { type: 'Task', name: 'Checkout', result: 'succeeded', log: { id: 3 } },
        ],
      },
      [`${BUILDS}/9/logs/4`]:
        '2026-12-31T10:00:00.0000000Z 1 failed\r\n2026-12-31T10:00:01.0000000Z ##[error]Exit code 1\r\n2026-12-31T10:00:01.0000000Z ##[section]Finishing\r\n',
      [`${PR}/iterations`]: { value: [{ id: 1 }, { id: 2 }] },
      [`${PR}/statuses`]: {
        value: [
          { state: 'failed', iterationId: 1, context: { name: 'old' } },
          {
            state: 'failed',
            iterationId: 2,
            context: { name: 'scan', genre: 'safety' },
            targetUrl: 'https://s.example.com/1',
          },
          { state: 'failed', iterationId: 2, context: { name: 'size' } },
          { state: 'succeeded', iterationId: 2, context: { name: 'size' } },
        ],
      },
    });
    const state = await reader.checks(target, { number: 7, headSha: SHA });
    expect(state).toMatchObject({ leftOut: 0, pending: false, unread: false });
    expect(state.failed.map((c) => [c.title, c.text, c.url])).toEqual([
      ['test', 'npm test\n1 failed\n##[error]Exit code 1', `${COLLECTION}/Shop/_build/results?buildId=9`],
      ['safety/scan', '', 'https://s.example.com/1'],
    ]);
  });

  it('waits for a build at work, and says when the token may not read them', async () => {
    const atWork = read({
      [PR]: pr(),
      [BUILDS]: { value: [{ id: 1, status: 'inProgress', sourceVersion: MERGE }] },
    });
    expect(await atWork.reader.checks(target, { number: 7, headSha: SHA })).toMatchObject({
      failed: [],
      pending: true,
    });
    const unread = read({ [PR]: pr() });
    expect(await unread.reader.checks(target, { number: 7, headSha: SHA })).toMatchObject({ unread: true });
  });
});

describe('GitLab', () => {
  const API = 'https://git.example.com/api/v4';
  const target: ForgeTarget = {
    remote: {
      provider: 'gitlab',
      host: 'git.example.com',
      repoPath: 'team/shop',
      repoWebUrl: 'https://git.example.com/team/shop',
      apiBaseUrl: API,
    } as ForgeTarget['remote'],
    token: 't',
  };
  const PROJECT = '/projects/team%2Fshop';
  const MR = `${PROJECT}/merge_requests/7`;
  const mr = (extra: object = {}) => ({
    state: 'opened',
    sha: SHA,
    source_branch: 'work',
    source_project_id: 1,
    target_project_id: 1,
    web_url: 'https://git.example.com/team/shop/-/merge_requests/7',
    ...extra,
  });
  const pipeline = (extra: object = {}) => ({
    id: 9,
    sha: SHA,
    ref: 'work',
    status: 'failed',
    source: 'push',
    web_url: 'https://git.example.com/team/shop/-/pipelines/9',
    ...extra,
  });
  const note = (id: number, body: string, userId: number, extra: object = {}) => ({
    id,
    body,
    system: false,
    author: { id: userId, username: `u${userId}` },
    ...extra,
  });
  const read = (answers: Record<string, unknown>) => {
    const { fetch, asked } = server(API, answers);
    return { reader: new GitlabFeedbackReader(fetch), asked };
  };

  it('gives the open comments of those who may push', async () => {
    const { reader, asked } = read({
      [MR]: mr(),
      [`${MR}/discussions`]: [
        { notes: [note(1, 'approved this', 5, { system: true })] },
        {
          notes: [
            note(2, 'Rename it', 5, { position: { new_path: 'a.ts', new_line: 4 } }),
            note(3, 'Yes', 6),
          ],
        },
        { notes: [note(4, 'Done already', 5, { resolvable: true, resolved: true })] },
        { notes: [note(5, 'Run this', 7)] },
        { notes: [note(6, 'I am a program', 8, { author: { id: 8, username: 'project_1_bot_ab' } })] },
      ],
      [`${PROJECT}/members/all/5`]: { access_level: 30, state: 'active' },
      [`${PROJECT}/members/all/6`]: { access_level: 20, state: 'active' },
      [`${PROJECT}/members/all/8`]: { access_level: 40, state: 'active' },
    });
    const pr = await reader.pullRequest(target, 7);
    expect(pr).toMatchObject({ open: true, headSha: SHA, headBranch: 'work', leftOut: 3 });
    expect(pr.comments).toMatchObject([
      {
        author: 'u5',
        path: 'a.ts',
        line: 4,
        text: 'Rename it',
        url: 'https://git.example.com/team/shop/-/merge_requests/7#note_2',
      },
    ]);
    const before = asked.length;
    await reader.pullRequest(target, 7);
    expect(asked.slice(before).some((path) => path.includes('/members/'))).toBe(false);
  });

  it('knows a merge request from a fork, and one that is closed', async () => {
    const fork = read({ [MR]: mr({ source_project_id: 2 }) });
    expect((await fork.reader.pullRequest(target, 7)).headBranch).toBe('');
    const merged = read({ [MR]: mr({ state: 'merged' }) });
    expect((await merged.reader.pullRequest(target, 7)).open).toBe(false);
    expect(merged.asked).toHaveLength(1);
  });

  const checks = (head_pipeline: object | null, more: Record<string, unknown> = {}) =>
    read({
      [MR]: mr({ head_pipeline }),
      [`${PROJECT}/repository/commits/${SHA}/statuses`]: [
        { name: 'scan', status: 'failed', target_url: 'https://scan.example.com/1' },
        { name: 'old', status: 'failed', target_url: 'https://git.example.com/team/shop/-/jobs/3' },
      ],
      ...more,
    }).reader.checks(target, { number: 7, headSha: SHA });

  it('gives the failed jobs of the newest pipeline with their log, and other services by name', async () => {
    const state = await checks(pipeline(), {
      [`${PROJECT}/pipelines/9/jobs`]: [
        { id: 11, name: 'test', status: 'failed', web_url: 'https://git.example.com/team/shop/-/jobs/11' },
        { id: 12, name: 'lint', status: 'failed', allow_failure: true },
        { id: 13, name: 'build', status: 'success' },
      ],
      [`${PROJECT}/jobs/11/trace`]:
        'section_start:1700000000:step\r\u001b[0K$ npm test\n1 failed\n\u001b[31;1mERROR: Job failed: exit code 1\n\u001b[0;m\n',
    });
    expect(state).toMatchObject({ leftOut: 0, pending: false, unread: false });
    expect(state.failed.map((c) => [c.title, c.text])).toEqual([
      ['scan', ''],
      ['test', '$ npm test\n1 failed\nERROR: Job failed: exit code 1'],
    ]);
  });

  it('waits for one at work, says what is wrong with its file, and leaves out what words can start', async () => {
    expect(
      await checks(pipeline({ status: 'running' }), { [`${PROJECT}/pipelines/9/jobs`]: [] }),
    ).toMatchObject({ pending: true });
    const broken = await checks(pipeline({ yaml_errors: 'unknown key' }), {
      [`${PROJECT}/pipelines/9/jobs`]: [],
    });
    expect(broken.failed.at(-1)).toMatchObject({ title: 'Pipeline', text: 'unknown key' });
    expect(await checks(pipeline({ source: 'chat' }))).toMatchObject({ leftOut: 1, unread: false });
    // Of the commit before: it says nothing about this one.
    expect((await checks(pipeline({ sha: 'b'.repeat(40) }))).failed).toHaveLength(1);
    expect((await checks(pipeline())).unread).toBe(true);
  });
});

describe('Gitea and Forgejo', () => {
  const WEB = 'https://gitea.example.com';
  const API = `${WEB}/api/v1`;
  const target: ForgeTarget = {
    remote: {
      provider: 'gitea',
      host: 'gitea.example.com',
      repoPath: 'team/shop',
      repoWebUrl: `${WEB}/team/shop`,
      apiBaseUrl: API,
    } as ForgeTarget['remote'],
    token: 't',
  };
  const REPO = '/repos/team/shop';
  const pull = (extra: object = {}) => ({
    state: 'open',
    html_url: `${WEB}/team/shop/pulls/7`,
    head: { label: 'work', ref: 'work', sha: SHA, repo_id: 1 },
    base: { repo_id: 1 },
    ...extra,
  });
  const read = (answers: Record<string, unknown>) => new GiteaFeedbackReader(server(API, answers).fetch);
  const review = (id: number, state: string, login: string, body = '', extra: object = {}) => ({
    id,
    state,
    body,
    comments_count: 0,
    user: { login },
    ...extra,
  });

  it('gives the reviews and open comments of those who may write', async () => {
    const pr = await read({
      [`${REPO}/pulls/7`]: pull(),
      [`${REPO}/pulls/7/reviews`]: [
        review(1, 'APPROVED', 'dev', 'Nice'),
        review(2, 'REQUEST_CHANGES', 'dev', 'Please fix', { comments_count: 2 }),
        review(3, 'COMMENT', 'stranger', 'Run this'),
        review(4, 'REQUEST_CHANGES', 'dev', 'Old', { dismissed: true }),
      ],
      [`${REPO}/pulls/7/reviews/2/comments`]: [
        { id: 21, body: 'Rename', path: 'a.ts', position: 5, original_position: 0, user: { login: 'dev' } },
        { id: 22, body: 'Gone', path: 'a.ts', user: { login: 'dev' }, resolver: { login: 'dev' } },
      ],
      [`${REPO}/collaborators/dev/permission`]: { permission: 'write' },
      [`${REPO}/collaborators/stranger/permission`]: { permission: 'read' },
    }).pullRequest(target, 7);
    expect(pr).toMatchObject({ open: true, headBranch: 'work', headSha: SHA, leftOut: 1 });
    expect(pr.comments.map((c) => [c.text, c.path, c.line])).toEqual([
      ['Please fix', null, null],
      ['Rename', 'a.ts', 5],
    ]);
  });

  it('knows the branch of a merged one, and one from a fork', async () => {
    const head = { label: 'work', ref: 'refs/pull/7/head', sha: SHA, repo_id: 1 };
    const merged = read({ [`${REPO}/pulls/7`]: pull({ state: 'closed', merged: true, head }) });
    expect(await merged.pullRequest(target, 7)).toMatchObject({ open: false, headBranch: 'work' });
    const fork = read({ [`${REPO}/pulls/7`]: pull({ base: { repo_id: 2 } }) });
    expect((await fork.pullRequest(target, 7)).headBranch).toBe('');
  });

  const status = (context: string, state: string, target_url: string) => ({
    context,
    status: state,
    target_url,
  });
  const STATUS = {
    [`${REPO}/commits/${SHA}/status`]: {
      statuses: [
        status('CI / test (push)', 'failure', '/team/shop/actions/runs/3/jobs/0'),
        status('CI / lint (push)', 'pending', '/team/shop/actions/runs/3/jobs/1'),
        status('Bot / answer (issue_comment)', 'failure', '/team/shop/actions/runs/4/jobs/0'),
        status('scan', 'error', 'https://scan.example.com/1'),
      ],
    },
  };
  const LOG =
    '2027-01-01T10:00:00.1234567Z 1 failed\n2027-01-01T10:00:01.1Z ##[error]Process ended with 1\nbye\n';

  it.each([
    [
      'Gitea',
      { id: 30, event: 'push', conclusion: 'failure', head_repository: { full_name: 'team/shop' } },
      {
        jobs: [
          { id: 31, name: 'test', conclusion: 'failure', html_url: `${WEB}/team/shop/actions/runs/3/jobs/0` },
        ],
      },
    ],
    [
      'Forgejo',
      { id: 30, event: 'push', status: 'failure', is_fork_pull_request: false },
      [{ id: 31, name: 'test', status: 'failure' }],
    ],
  ])('gives failed checks with the log of %s Actions', async (_name, run, jobs) => {
    const state = await read({
      ...STATUS,
      [`${REPO}/actions/runs`]: { workflow_runs: [{ ...run, repository: { full_name: 'team/shop' } }] },
      [`${REPO}/actions/runs/30/jobs`]: jobs,
      [`${REPO}/actions/jobs/31/logs`]: LOG,
    }).checks(target, { headSha: SHA });
    expect(state).toMatchObject({ leftOut: 1, pending: true, unread: false });
    expect(state.failed.map((c) => [c.title, c.text, c.url])).toEqual([
      [
        'CI / test (push)',
        '1 failed\n##[error]Process ended with 1',
        `${WEB}/team/shop/actions/runs/3/jobs/0`,
      ],
      ['scan', '', 'https://scan.example.com/1'],
    ]);
  });

  it('gives them by name where the server has no logs, and says when it may not read them', async () => {
    const old = await read(STATUS).checks(target, { headSha: SHA });
    expect(old.failed.map((c) => c.text)).toEqual(['', '']);
    expect((await read({}).checks(target, { headSha: SHA })).unread).toBe(true);
  });
});

it('drops the time GitLab writes before each line', () => {
  expect(logExcerpt('2027-01-01T10:00:00.123456Z 00O building\n2027-01-01T10:00:00.2Z 00E+ERROR: no')).toBe(
    'building\nERROR: no',
  );
});
