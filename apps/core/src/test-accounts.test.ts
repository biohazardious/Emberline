import { createHash, randomBytes } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import path from 'node:path';
import {
  type AgentTestAccounts,
  ALL_TEST_ACCOUNTS,
  BROWSER_CHECK_TITLE,
  NO_TEST_ACCOUNT,
  type Run,
  type RunBrowser,
  type RunDetail,
  type TestAccount,
  TEST_ACCOUNTS_MAX,
  type Ticket,
} from '@emberline/protocol';
import { PtydServer } from '@emberline/ptyd/server';
import { eq } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { runs, testAccounts } from './db/schema.js';
import { forgetUnreadableSecrets, unreadableSecrets } from './secrets/startup.js';
import { passwordMask } from './test-accounts/store.js';
import { authHeaders, createTestApp, setupAndLogin, type TestApp } from './test-utils.js';

let t: TestApp;
let cookie: string;
let ptydServer: PtydServer;

beforeEach(async () => {
  t = await createTestApp();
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
  t.app.inject({ method, url, payload, headers: authHeaders(cookie) });
const createProject = async (name: string): Promise<string> =>
  (await api('POST', '/api/projects', { name, initGit: false })).json().project.id;
const urlOf = (projectId: string, id = '') => `/api/projects/${projectId}/test-accounts${id ? `/${id}` : ''}`;
const ADMIN = { name: 'Admin', username: 'admin@example.com', password: 'Sup3r-secret!', note: 'Approves' };
const EMPLOYEE = { name: 'Employee', username: 'emp', password: 'emp pass+1', note: '' };
async function add(projectId: string, body: object = ADMIN): Promise<TestAccount> {
  const res = await api('POST', urlOf(projectId), body);
  expect(res.statusCode).toBe(201);
  return res.json();
}
const createTicket = (projectId: string, body: object) =>
  api('POST', `/api/projects/${projectId}/tickets`, body);

/** A run whose agent holds the hook token `tok`. */
async function agentRun(projectId: string, ticketId?: string, prompt = `${BROWSER_CHECK_TITLE}\nCheck it`) {
  const run: Run = await t.runs.enqueue({ projectId, prompt });
  const hookTokenHash = createHash('sha256').update('tok').digest('hex');
  t.db.update(runs).set({ hookTokenHash, ticketId }).where(eq(runs.id, run.id)).run();
  return run;
}
const asAgent = (url: string, payload: object = {}, token = 'tok') =>
  t.app.inject({ method: 'POST', url, headers: { authorization: `Bearer ${token}` }, payload });
const ask = (run: Run, token?: string) => asAgent(`/api/internal/runs/${run.id}/test-account`, {}, token);
const names = async (run: Run) => ((await ask(run)).json() as AgentTestAccounts).accounts.map((a) => a.name);

describe('the test accounts of a project', () => {
  it('are saved, changed and deleted, and never show their password', async () => {
    const p = await createProject('Shop');
    const made = await add(p);
    expect(made).toEqual({
      id: made.id,
      name: 'Admin',
      username: 'admin@example.com',
      note: 'Approves',
      hasPassword: true,
    });
    const res = await api('PATCH', urlOf(p, made.id), { note: 'Sees everything' });
    expect(res.json()).toMatchObject({ note: 'Sees everything', hasPassword: true });
    // Without a new password the saved one stays.
    expect(t.db.select().from(testAccounts).get()?.password).toBe(ADMIN.password);
    const list = await api('GET', urlOf(p));
    expect(list.json()).toHaveLength(1);
    expect(list.body + res.body).not.toContain(ADMIN.password);
    expect((await api('DELETE', urlOf(p, made.id))).statusCode).toBeLessThan(300);
    expect((await api('GET', urlOf(p))).json()).toEqual([]);
  });

  it('are encrypted in the database', async () => {
    await add(await createProject('Shop'));
    const raw = t.db.$client.prepare('select password from test_accounts').get() as { password: string };
    expect(raw.password).toMatch(/^enc:v1:/);
  });

  it('need a session, and belong to their own project', async () => {
    const [p, other] = [await createProject('Shop'), await createProject('Other')];
    const { id } = await add(p);
    expect((await t.app.inject({ method: 'GET', url: urlOf(p) })).statusCode).toBe(401);
    expect((await api('GET', urlOf(other))).json()).toEqual([]);
    expect((await api('PATCH', urlOf(other, id), { note: 'x' })).statusCode).toBe(404);
    expect((await api('DELETE', urlOf(other, id))).statusCode).toBe(404);
    expect((await api('GET', urlOf('nope'))).statusCode).toBe(404);
    expect((await api('GET', urlOf(p))).json()).toHaveLength(1);
  });

  it('have a name of their own, and there is a limit', async () => {
    const p = await createProject('Shop');
    await add(p);
    expect((await api('POST', urlOf(p), { ...ADMIN, name: 'admin' })).json()).toMatchObject({
      error: 'test_account_name_taken',
    });
    expect((await api('POST', urlOf(p), { ...ADMIN, name: 'B', password: '' })).statusCode).toBe(400);
    expect((await api('POST', urlOf(p), { ...ADMIN, name: 'B', password: 'a\nb' })).statusCode).toBe(400);
    for (let i = 1; i < TEST_ACCOUNTS_MAX; i++) await add(p, { ...ADMIN, name: `A${i}` });
    expect((await api('POST', urlOf(p), { ...ADMIN, name: 'One more' })).json()).toMatchObject({
      error: 'too_many_test_accounts',
    });
  });

  it('go with their project', async () => {
    const p = await createProject('Shop');
    await add(p);
    expect((await api('DELETE', `/api/projects/${p}`)).statusCode).toBeLessThan(300);
    expect(t.db.select().from(testAccounts).all()).toEqual([]);
  });

  it('lose only the password when the secrets key is lost', async () => {
    const p = await createProject('Shop');
    await add(p);
    const otherKey = randomBytes(32);
    expect(unreadableSecrets(t.db.$client, otherKey).join()).toContain('password of test account Admin');
    expect(forgetUnreadableSecrets(t.db.$client, otherKey).join()).toContain(
      'password of test account Admin',
    );
    expect(unreadableSecrets(t.db.$client, otherKey).join()).not.toContain('test account');
  });
});

describe("a task's test account", () => {
  it('is one of its project, and is forgotten with the account', async () => {
    const [p, other] = [await createProject('Shop'), await createProject('Other')];
    const { id } = await add(p);
    expect((await createTicket(other, { title: 'x', testAccount: id })).statusCode).toBe(400);
    const ticket: Ticket = (await createTicket(p, { title: 'x', testAccount: id })).json();
    expect(ticket.testAccount).toBe(id);
    const url = `/api/tickets/${ticket.id}`;
    expect((await api('PATCH', url, { testAccount: 'nope' })).statusCode).toBe(400);
    expect((await api('PATCH', url, { testAccount: ALL_TEST_ACCOUNTS })).json().testAccount).toBe('all');
    await api('PATCH', url, { testAccount: id });
    await api('DELETE', urlOf(p, id));
    expect((await api('GET', url)).json().testAccount).toBeNull();
  });
});

describe('what the agent gets', () => {
  it("is the first account for a check, or its task's choice", async () => {
    const p = await createProject('Shop');
    const admin = await add(p);
    const employee = await add(p, EMPLOYEE);
    // Created within one millisecond they have no order of their own.
    t.db
      .update(testAccounts)
      .set({ createdAt: new Date(0) })
      .where(eq(testAccounts.id, admin.id))
      .run();
    const forChoice = async (testAccount?: string) => {
      const ticket: Ticket = (await createTicket(p, { title: 'x', testAccount })).json();
      return names(await agentRun(p, ticket.id));
    };
    expect((await ask(await agentRun(p))).json()).toEqual({
      accounts: [{ name: 'Admin', username: ADMIN.username, password: ADMIN.password, note: 'Approves' }],
      reason: null,
    });
    expect(await forChoice()).toEqual(['Admin']);
    expect(await forChoice(employee.id)).toEqual(['Employee']);
    expect(await forChoice(ALL_TEST_ACCOUNTS)).toEqual(['Admin', 'Employee']);
    expect(await forChoice(NO_TEST_ACCOUNT)).toEqual([]);
  });

  it('is nothing for another kind of task, another project or a wrong token', async () => {
    const [p, other] = [await createProject('Shop'), await createProject('Other')];
    await add(p);
    expect((await ask(await agentRun(p, undefined, 'Add a dark theme'))).json()).toEqual({
      accounts: [],
      reason: 'not_for_this_task',
    });
    expect((await ask(await agentRun(other))).json()).toEqual({ accounts: [], reason: 'none_saved' });
    const run = await agentRun(p);
    expect((await ask(run, 'wrong')).statusCode).toBe(401);
    t.db.update(runs).set({ endedAt: new Date() }).where(eq(runs.id, run.id)).run();
    expect((await ask(run)).statusCode).toBe(409);
  });
});

describe('a password an agent used', () => {
  it('is hidden in its activity, its result and its summary', async () => {
    const p = await createProject('Shop');
    await add(p);
    const run = await agentRun(p);
    await ask(run);
    const hook = await asAgent('/api/internal/hooks', {
      runId: run.id,
      event: 'PreToolUse',
      receivedAt: new Date().toISOString(),
      payload: {
        tool_name: 'mcp__playwright__browser_type',
        tool_input: { element: 'Password', text: ADMIN.password },
      },
    });
    expect(hook.statusCode).toBeLessThan(300);
    const result = await asAgent(`/api/internal/runs/${run.id}/check-result`, {
      outcome: 'problems',
      findings: [`${ADMIN.password} is refused`],
    });
    expect(result.statusCode).toBe(200);
    const detail = await api('GET', `/api/runs/${run.id}`);
    expect(detail.body).toContain('[password]');
    expect(detail.body).not.toContain(ADMIN.password);
    const asked = (detail.json() as RunDetail).events.find((e) => e.type === 'test_account_asked');
    expect(asked?.payload).toEqual({ accounts: ['Admin'] });
    const browser: RunBrowser = (await api('GET', `/api/runs/${run.id}/browser`)).json();
    expect(browser.result?.findings).toEqual(['[password] is refused']);
  });

  it('is hidden in what its terminal said last when it ends with an error', async () => {
    const p = await createProject('Shop');
    await add(p);
    const agent = path.join(t.dir, 'failing-agent');
    writeFileSync(agent, `#!/bin/sh\necho 'error: ${ADMIN.password} was refused'\nexit 3\n`, { mode: 0o755 });
    t.config.claudeCommand = agent;
    const { id } = await t.runs.enqueue({ projectId: p, prompt: 'Check it' });
    await t.runs.launch(id);
    const detail = () => api('GET', `/api/runs/${id}`);
    const ended = async () => {
      await t.runs.reconcile();
      return (await detail()).json().endedAt;
    };
    await expect.poll(ended, { timeout: 10_000 }).toBeTruthy();
    expect((await detail()).body).toContain('error: [password] was refused');
    expect((await detail()).body).not.toContain(ADMIN.password);
  });

  it('is hidden also in JSON and in an address', () => {
    const mask = passwordMask(['a"b c-d/e&f']);
    expect(mask(JSON.stringify({ v: 'a"b c-d/e&f' }))).toBe('{"v":"[password]"}');
    expect(mask('?p=a%22b+c-d%2Fe%26f&q=a%22b%20c-d%2Fe%26f')).toBe('?p=[password]&q=[password]');
  });

  it('is hidden only as a word of its own when it is short', () => {
    const mask = passwordMask(['admin', '1234', '']);
    expect(mask('admin / 1234 on /administration, order 12345')).toBe(
      '[password] / [password] on /administration, order 12345',
    );
    expect(passwordMask(['long-enough'])('xlong-enoughx')).toBe('x[password]x');
    expect(passwordMask([])('as it is')).toBe('as it is');
  });
});

describe('two checks at once', () => {
  it('each know the address their own agent opened last', async () => {
    const p = await createProject('Shop');
    const [a, b] = [await agentRun(p), await agentRun(p)];
    expect(t.runs.browserUrlOf(a.id)).toBeNull();
    const step = (runId: string, tool: string, tool_input: object) =>
      asAgent('/api/internal/hooks', {
        runId,
        event: 'PreToolUse',
        receivedAt: new Date().toISOString(),
        payload: { tool_name: `mcp__playwright__browser_${tool}`, tool_input },
      });
    await step(a.id, 'navigate', { url: 'http://localhost:4403/' });
    await step(b.id, 'navigate', { url: 'http://localhost:4406/' });
    await step(a.id, 'click', { element: 'Sign in' });
    expect(t.runs.browserUrlOf(a.id)).toBe('http://localhost:4403/');
    expect(t.runs.browserUrlOf(b.id)).toBe('http://localhost:4406/');
    // No agent is signed in here, so the start of a queued run ends it.
    t.db.update(runs).set({ state: 'working', endedAt: null }).run();
    // At one app, a single page there could be either's: neither is said to be the run's own.
    await step(b.id, 'navigate', { url: 'http://localhost:4403/orders' });
    expect([t.runs.browserUrlOf(a.id), t.runs.browserUrlOf(b.id)]).toEqual([null, null]);
    const demo = (token: string) => `http://core:7420/api/demo/${token}/`;
    await step(a.id, 'navigate', { url: demo('one') });
    await step(b.id, 'navigate', { url: demo('two') });
    expect(t.runs.browserUrlOf(a.id)).toBe(demo('one'));
    await step(b.id, 'navigate', { url: `${demo('one')}index.html` });
    expect(t.runs.browserUrlOf(a.id)).toBeNull();
    t.db.update(runs).set({ endedAt: new Date() }).where(eq(runs.id, b.id)).run();
    expect(t.runs.browserUrlOf(a.id)).toBe(demo('one'));
  });
});

describe('a check that could not sign in', () => {
  const report = async (run: Run, body: object) => {
    await asAgent(`/api/internal/runs/${run.id}/check-result`, body);
    return ((await api('GET', `/api/runs/${run.id}/browser`)).json() as RunBrowser).result?.signInNeeded;
  };
  it('says so when the agent does, or when it asked for an account in vain', async () => {
    const p = await createProject('Shop');
    expect(await report(await agentRun(p), { outcome: 'not_tested', signInNeeded: true })).toBe(true);
    expect(await report(await agentRun(p), { outcome: 'not_tested' })).toBeFalsy();
    const run = await agentRun(p);
    await ask(run);
    expect(await report(run, { outcome: 'not_tested' })).toBe(true);
    expect(await report(run, { outcome: 'passed', signInNeeded: true })).toBe(false);
  });
});
