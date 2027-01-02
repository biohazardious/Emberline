import { execFileSync } from 'node:child_process';
import { eq } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { runEvents, runs } from '../db/schema.js';
import { authHeaders as sessionHeaders, createTestApp, setupAndLogin, type TestApp } from '../test-utils.js';
import { gitCredentialForRemote } from './account-store.js';
import { parseForgeRemote } from './service.js';

const SERVER = 'https://tfs.example.com/tfs/DefaultCollection';
const TOKEN = 'azure-pat-secret';
const BASIC = `Basic ${Buffer.from(`:${TOKEN}`).toString('base64')}`;

interface Call {
  method: string;
  path: string;
  version: string | null;
  authorization: string | null;
  body: unknown;
}
const reply = (body: unknown, status = 200) =>
  new Response(typeof body === 'string' ? body : JSON.stringify(body), { status });

describe('parseForgeRemote with Azure DevOps', () => {
  it('knows its addresses on any host, with and without a project, over https and ssh', () => {
    const remote = parseForgeRemote(`${SERVER}/My%20Shop/_git/api`, 'auto', null, 'main', 'emberline/run-1');
    expect(remote).toMatchObject({
      provider: 'azure',
      host: 'tfs.example.com',
      repoWebUrl: `${SERVER}/My%20Shop/_git/api`,
      compareUrl: `${SERVER}/My%20Shop/_git/api/pullrequestcreate?sourceRef=emberline%2Frun-1&targetRef=main`,
    });
    for (const url of [
      `${SERVER}/_git/api`,
      'ssh://tfs.example.com:22/tfs/DefaultCollection/Shop/_git/api',
      'https://dev.azure.com/acme/shop/_git/api',
      'https://acme.visualstudio.com/shop/_git/api',
    ])
      expect(parseForgeRemote(url)?.provider, url).toBe('azure');
    expect(parseForgeRemote('https://github.com/acme/_git')?.provider).toBe('github');
  });
});

describe('an Azure DevOps account', () => {
  let t: TestApp;
  let cookie: string;
  let calls: Call[];
  /** Answers by `METHOD path`; anything else is a 404. */
  let answers: Record<string, (call: Call) => Response>;

  beforeEach(async () => {
    calls = [];
    answers = {
      'GET /_apis/connectionData': () =>
        reply({
          authenticatedUser: {
            providerDisplayName: 'Dana',
            properties: { Account: { $type: 'System.String', $value: 'dana@example.com' } },
          },
        }),
      'GET /Shop/_apis/git/repositories/api': () => reply({ id: 'repo-1', name: 'api' }),
    };
    t = await createTestApp();
    t.forgeFetch.current = async (url, init) => {
      const { pathname, searchParams } = new URL(url);
      const headers = new Headers(init?.headers);
      const call: Call = {
        method: init?.method ?? 'GET',
        path: decodeURIComponent(pathname.replace('/tfs/DefaultCollection', '')),
        version: searchParams.get('api-version'),
        authorization: headers.get('authorization'),
        body: init?.body ? JSON.parse(String(init.body)) : null,
      };
      calls.push(call);
      return answers[`${call.method} ${call.path}`]?.(call) ?? reply({ message: 'nothing here' }, 404);
    };
    cookie = await setupAndLogin(t.app);
  });
  afterEach(async () => t.close());

  const send = (method: 'GET' | 'POST', url: string, payload?: object) =>
    t.app.inject({ method, url, payload, headers: sessionHeaders(cookie) });
  const add = (serverUrl = SERVER) =>
    send('POST', '/api/forge/accounts', { provider: 'azure', serverUrl, token: TOKEN });

  async function run(repoUrl = `${SERVER}/Shop/_git/api`) {
    const { project } = (await send('POST', '/api/projects', { name: 'Shop', initGit: true })).json();
    execFileSync('git', ['-C', project.path, 'remote', 'add', 'origin', repoUrl]);
    const now = new Date();
    t.db
      .insert(runs)
      .values({
        id: 'run-1',
        projectId: project.id,
        agent: 'claude',
        state: 'done',
        worktreePath: `${t.dir}/none`,
        branch: 'emberline/run-1',
        hookTokenHash: 'h',
        stateChangedAt: now,
        createdAt: now,
        title: 'Prices',
      })
      .run();
    return { id: 'run-1', projectId: project.id as string };
  }

  it('is added with a check of the token, and git gets it for its repositories only', async () => {
    const res = await add();
    expect(res.statusCode).toBe(201);
    expect(res.json()).toMatchObject({ provider: 'azure', serverUrl: SERVER, username: 'dana@example.com' });
    expect(calls).toMatchObject([{ path: '/_apis/connectionData', authorization: BASIC }]);
    const credential = { serverUrl: SERVER, username: 'emberline', token: TOKEN, anyCase: true };
    expect(gitCredentialForRemote(t.db, `${SERVER}/My%20Shop/_git/api`, {})).toEqual(credential);
    // The server takes its paths in any case.
    const other = 'https://tfs.example.com/tfs/defaultcollection/Shop/_git/api';
    expect(gitCredentialForRemote(t.db, other, {})).toEqual(credential);
    expect(gitCredentialForRemote(t.db, 'https://tfs.example.com/tfs/Other/_git/api', {})).toBeNull();
  });

  it('refuses a token the server does not take, or lets through without a name', async () => {
    answers['GET /_apis/connectionData'] = () => reply('', 401);
    expect((await add()).json().error).toBe('token_refused');
    answers['GET /_apis/connectionData'] = () =>
      reply({ authenticatedUser: { providerDisplayName: 'Anonymous' } });
    expect((await add()).json().error).toBe('token_refused');
    answers['GET /_apis/connectionData'] = () => reply('<html>Sign in</html>');
    expect((await add()).json().message).toContain('did not answer like a Azure DevOps server');
  });

  it('opens a pull request and follows its state and its build', async () => {
    await add();
    answers['POST /Shop/_apis/git/repositories/api/pullrequests'] = () =>
      reply({ pullRequestId: 7, title: 'Add prices', status: 'active', isDraft: true }, 201);
    answers['GET /Shop/_apis/git/repositories/api/pullrequests/7'] = () =>
      reply({ pullRequestId: 7, title: 'Add prices', status: 'completed', isDraft: false });
    answers['GET /Shop/_apis/build/builds'] = () =>
      reply({ value: [{ status: 'completed', result: 'succeeded' }] });
    const { id } = await run();
    const res = await send('POST', `/api/runs/${id}/forge/pr`, {
      title: 'Add prices',
      body: 'x'.repeat(5000),
      draft: true,
      pushFirst: false,
    });
    expect(res.json().pullRequest).toMatchObject({
      provider: 'azure',
      number: 7,
      url: `${SERVER}/Shop/_git/api/pullrequest/7`,
      state: 'open',
      draft: true,
    });
    expect(calls.find((c) => c.method === 'POST')?.body).toEqual({
      sourceRefName: 'refs/heads/emberline/run-1',
      targetRefName: 'refs/heads/main',
      title: 'Add prices',
      description: 'x'.repeat(4000),
      isDraft: true,
    });
    expect((await send('GET', `/api/runs/${id}/forge`)).json().pullRequest).toMatchObject({
      provider: 'azure',
      state: 'merged',
      ciStatus: 'success',
    });
    expect(t.db.select().from(runEvents).where(eq(runEvents.type, 'pr_created')).all()).toHaveLength(1);
  });

  it('asks an older server again in the version it knows', async () => {
    await add();
    const old = (answer: () => Response) => (call: Call) =>
      call.version === '5.0'
        ? reply({ typeKey: 'VssVersionOutOfRangeException', message: 'out of range' }, 400)
        : answer();
    answers['GET /Shop/_apis/git/repositories/api'] = old(() => reply({ id: 'repo-1' }));
    answers['POST /Shop/_apis/git/repositories/api/pullrequests'] = old(() => reply({ pullRequestId: 8 }));
    const { id } = await run();
    const res = await send('POST', `/api/runs/${id}/forge/pr`, { title: 'x', pushFirst: false });
    expect(res.json().pullRequest).toMatchObject({ number: 8, state: 'open', draft: false });
  });

  it('finds a repository whose address leaves out the project of the same name', async () => {
    await add();
    answers['GET /_apis/git/repositories/api'] = () => reply({ message: 'needs a project' }, 400);
    answers['GET /api/_apis/git/repositories/api'] = () => reply({ id: 'repo-2' });
    answers['POST /api/_apis/git/repositories/api/pullrequests'] = () => reply({ pullRequestId: 9 });
    const { id } = await run(`${SERVER}/_git/api`);
    const res = await send('POST', `/api/runs/${id}/forge/pr`, { title: 'x', pushFirst: false });
    expect(res.json().pullRequest).toMatchObject({ number: 9, url: `${SERVER}/_git/api/pullrequest/9` });
  });

  it("tells the server's reason when it refuses, without the token", async () => {
    await add();
    answers['POST /Shop/_apis/git/repositories/api/pullrequests'] = () =>
      reply({ message: `TF401179: An active pull request already exists. ${TOKEN}` }, 409);
    const { id } = await run();
    const res = await send('POST', `/api/runs/${id}/forge/pr`, { title: 'x', pushFirst: false });
    expect(res.statusCode).toBe(409);
    expect(res.json().message).toContain('Azure DevOps refused the request (409): TF401179');
    expect(res.body).not.toContain(TOKEN);
  });

  it('lists the projects of the collection and creates a repository in one', async () => {
    await add();
    answers['GET /_apis/projects'] = () => reply({ count: 1, value: [{ id: 'p', name: 'My Shop' }] });
    answers['POST /My Shop/_apis/git/repositories'] = () => reply({ id: 'repo-3', name: 'web' }, 201);
    const account = t.forge.accounts.list().accounts[0]!;
    expect((await send('GET', `/api/forge/accounts/${account.id}/owners`)).json()).toEqual({
      owners: [{ id: 'My Shop', name: 'My Shop', kind: 'organization' }],
    });
    const created = await t.forge.accounts.createRepository(t.forge.accounts.record(account.id), {
      owner: 'My Shop',
      name: 'web',
      private: true,
    });
    expect(created.fullPath).toBe('My%20Shop/_git/web');
    expect(calls.at(-1)?.body).toEqual({ name: 'web' });
  });

  describe('its work items', () => {
    const target = { remote: parseForgeRemote(`${SERVER}/Shop/_git/api`)!, token: TOKEN };
    const item = (id: number, fields: object = {}) => ({
      id,
      rev: 3,
      fields: {
        'System.TeamProject': 'Shop',
        'System.WorkItemType': 'Bug',
        'System.State': 'Active',
        'System.Title': `Item ${id}`,
        'System.Description':
          '<div>The <b>basket</b> is empty &amp; slow.</div><ul><li>one</li><li>two</li></ul>',
        'System.Tags': 'emberline; P1',
        'System.CreatedBy': { displayName: 'Dana', uniqueName: 'dana@example.com' },
        'System.ChangedDate': '2026-12-01T10:00:00Z',
        ...fields,
      },
    });
    let items: ReturnType<typeof item>[];
    const wiql = () =>
      (calls.find((c) => c.path === '/Shop/_apis/wit/wiql')!.body as { query: string }).query;

    beforeEach(async () => {
      await add();
      items = [item(5), item(4, { 'System.State': 'Fixed' })];
      const states = [
        { name: 'Active', category: 'InProgress' },
        { name: 'Fixed', category: 'Completed' },
        { name: 'Dropped', category: 'Removed' },
      ];
      Object.assign(answers, {
        'GET /Shop/_apis/wit/workitemtypes': () => reply({ value: [{ name: 'Bug', states }] }),
        'POST /Shop/_apis/wit/wiql': () => reply({ workItems: items.map(({ id }) => ({ id })) }),
        'GET /Shop/_apis/wit/workitems': () => reply({ value: items.toReversed() }),
        'GET /Shop/_apis/wit/workitems/5': () => reply(items[0]),
        'PATCH /Shop/_apis/wit/workitems/5': () => reply(items[0]),
      });
    });

    it('are listed like issues, closed by the states of their own process', async () => {
      const { items: all, nextPage } = await t.forge.issues.list(target, {
        state: 'all',
        labels: 'emberline',
      });
      expect(nextPage).toBeNull();
      expect(all.map((i) => [i.number, i.state])).toEqual([
        [5, 'open'],
        [4, 'closed'],
      ]);
      expect(all[0]).toMatchObject({
        externalId: '5',
        title: 'Item 5',
        body: 'The basket is empty & slow.\n\n- one\n\n- two',
        labels: ['emberline', 'P1'],
        author: 'dana@example.com',
        url: `${SERVER}/Shop/_workitems/edit/5`,
      });
      expect(wiql()).toContain("[System.Tags] CONTAINS 'emberline'");
      expect(wiql()).not.toContain('[System.State]');
    });

    it('are asked for by state and words, which cannot end the query', async () => {
      const open = await t.forge.issues.list(target, { search: "it's", perPage: 1 });
      expect(wiql()).toContain("[System.Title] CONTAINS 'it''s'");
      expect(wiql()).toContain("[System.State] NOT IN ('fixed', 'dropped')");
      expect(open.items.map((i) => i.number)).toEqual([5]);
      expect(open.nextPage).toBe(2);
    });

    it('of another project are not taken', async () => {
      items[0] = item(5, { 'System.TeamProject': 'Other' });
      await expect(t.forge.issues.get(target, 5)).rejects.toMatchObject({ statusCode: 404 });
    });

    it('have comments, and are commented on and closed', async () => {
      answers['GET /Shop/_apis/wit/workitems/5/updates'] = () =>
        reply({
          value: [
            { revisedBy: { uniqueName: 'dana@example.com' }, fields: { 'System.Title': { newValue: 'x' } } },
            {
              revisedBy: { uniqueName: 'lee@example.com' },
              fields: {
                'System.History': { newValue: '<p>Only on phones</p>' },
                'System.ChangedDate': { newValue: '2026-12-02T10:00:00Z' },
              },
            },
          ],
        });
      expect(await t.forge.issues.comments(target, 5)).toEqual([
        { author: 'lee@example.com', text: 'Only on phones', at: '2026-12-02T10:00:00Z' },
      ]);
      await t.forge.issues.comment(target, 5, 'a <b>');
      expect(calls.at(-1)?.body).toEqual([
        { op: 'add', path: '/fields/System.History', value: 'a &lt;b&gt;' },
      ]);
      await t.forge.issues.close(target, 5);
      expect(calls.at(-1)?.body).toEqual([{ op: 'add', path: '/fields/System.State', value: 'Fixed' }]);
    });
  });

  it('has no release page', async () => {
    await add();
    const { projectId } = await run();
    await expect(
      t.forge.createRelease(projectId, { tag: 'v1.0.0', name: 'v1.0.0', notes: '' }),
    ).rejects.toMatchObject({ code: 'forge_unsupported' });
  });
});
