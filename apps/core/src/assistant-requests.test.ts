import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { AssistantMessage, AssistantTask, Run } from '@emberline/protocol';
import { eq } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import { mergeAgreed, Requests } from './assistant/requests.js';
import { assistantMessages, assistantRequests, projects, tickets } from './db/schema.js';
import { updateFactorySettings } from './factory/settings.js';
import { type AgentHarness, startAgentHarness, wgit } from './test-agent-harness.js';
import { type FakeForge, startFakeForge } from './test-fake-forge.js';
import { startSshServer } from './test-ssh-server.js';
import { seedForgeAccount, startGitGateway } from './test-utils.js';

const TIMEOUT = 15_000;
const step = (id: string, patch: Partial<AssistantTask> = {}): AssistantTask => ({
  id,
  kind: 'task',
  title: `Build ${id}`,
  body: `Write ${id}.txt.`,
  persona: 'coder',
  after: [],
  ...patch,
});
const check = (after: string[]): AssistantTask =>
  step('check', { kind: 'browser_check', title: 'Check the app in the browser', persona: 'qa', after });

describe('a request the assistant follows', () => {
  let h: AgentHarness;
  let shop: { id: string; path: string };

  beforeEach(async () => {
    // Claude counts as installed and signed in, so that a task can name it.
    const tools = mkdtempSync(path.join(tmpdir(), 'request-tools-'));
    onTestFinished(() => rmSync(tools, { recursive: true, force: true }));
    mkdirSync(path.join(tools, 'bin'));
    writeFileSync(path.join(tools, 'bin', 'claude'), '', { mode: 0o755 });
    vi.stubEnv('EMBERLINE_TOOLS_DIR', tools);
    vi.stubEnv('ANTHROPIC_API_KEY', 'sk-ant-api03-abcdefghijklmnopqrstuvwxyz0123456789');
    h = await startAgentHarness();
    shop = await h.gitProject('Shop web');
    // The project does nothing by itself: all that happens is the person's yes.
    updateFactorySettings(h.t.db, { autoPickupReady: false, mergeWhenChecksPass: false });
  });
  afterEach(async () => {
    vi.unstubAllEnvs();
    await h.close();
  });

  const chat = async (): Promise<AssistantMessage[]> =>
    (await h.api('GET', `/api/assistant/messages?projectId=${shop.id}`)).json();
  const reports = async () => (await chat()).flatMap((m) => m.report ?? []);
  /** A card with these steps, as an answer leaves it. */
  const card = (tasks: AssistantTask[], more: { place?: string } = {}): number =>
    h.t.db
      .insert(assistantMessages)
      .values({
        projectId: shop.id,
        role: 'assistant',
        state: 'answered',
        text: 'Here is a plan.',
        proposal: { kind: 'tasks', projectId: shop.id, tasks, ...more },
        decision: 'open',
        createdAt: new Date(),
      })
      .returning()
      .get().id;
  const yes = async (id: number, body: object = {}) => {
    const res = await h.api('POST', `/api/assistant/messages/${id}/start`, body);
    expect(res.statusCode, res.body).toBe(200);
    return res.json<AssistantMessage>();
  };
  const runOf = (ticketId: string): Run | undefined => h.t.runs.latestRunForTicket(ticketId);
  const status = (id: string) => h.t.tickets.get(id).status;
  const begun = async (ticketId: string): Promise<{ run: Run; token: string }> => {
    await expect.poll(() => runOf(ticketId)?.id, { timeout: TIMEOUT }).toBeTruthy();
    const run = runOf(ticketId)!;
    const token = await h.waitFile(`token-${run.id}`);
    await h.hook(run.id, 'SessionStart', token, { session_id: `s-${run.id}` });
    await h.hook(run.id, 'UserPromptSubmit', token);
    return { run: h.t.runs.getRun(run.id), token };
  };
  const asAgent = async (run: Run, token: string, call: string, payload?: object) => {
    const res = await h.t.app.inject({
      method: 'POST',
      url: `/api/internal/runs/${run.id}/${call}`,
      headers: { authorization: `Bearer ${token}` },
      payload,
    });
    expect(res.statusCode, res.body).toBeLessThan(300);
  };
  /** The agent writes `file`, says that it is done, and stops. */
  const work = async (ticketId: string, file: string) => {
    const { run, token } = await begun(ticketId);
    writeFileSync(path.join(run.worktreePath, file), `${file}\n`);
    wgit(run.worktreePath, 'add', '-A');
    wgit(run.worktreePath, 'commit', '-q', '-m', file);
    await asAgent(run, token, 'completion-tool');
    await asAgent(run, token, 'complete', { summary: 'done' });
    await h.hook(run.id, 'Stop', token);
    return run;
  };
  const looked = async (ticketId: string, result: object) => {
    const { run, token } = await begun(ticketId);
    await h.hook(run.id, 'PreToolUse', token, {
      tool_name: 'mcp__playwright__browser_navigate',
      tool_input: { url: 'http://localhost:5173/' },
    });
    await asAgent(run, token, 'check-result', result);
    await h.hook(run.id, 'Stop', token);
  };
  const done = (id: string) => expect.poll(() => status(id), { timeout: TIMEOUT }).toBe('done');
  /** What a restart of core does to it. */
  const restart = () => {
    const assistant = new Requests({
      db: h.t.db,
      tickets: h.t.tickets,
      runs: h.t.runs,
      repository: h.t.repository,
      deploy: { places: () => [] },
      takingOver: () => false,
      runnerReady: () => true,
      say: () => {
        throw new Error('told twice');
      },
      changed: () => undefined,
      settleMs: 1,
      graceMs: 0,
    });
    assistant.start();
    return assistant;
  };

  it('builds, merges, checks and pushes after one yes, and says when it is done', async () => {
    await startGitGateway(h.t);
    const forge: FakeForge = await startFakeForge({ token: 'kp-token', username: 'alice' });
    try {
      seedForgeAccount(h.t.db, {
        provider: 'gitea',
        serverUrl: forge.url,
        token: 'kp-token',
        username: 'alice',
      });
      const bare = forge.bare('alice', 'app');
      await h.t.repository.connect(shop.id, { url: `${forge.url}/alice/app.git` });
      const id = card([step('theme'), check(['theme'])]);
      const open = (await chat())[0]!;
      expect(open.aftermath).toEqual({
        merges: false,
        pushes: false,
        pushTo: { url: `${forge.url}/alice/app.git`, branch: 'main' },
        deployTo: [],
      });
      const { tickets: made, request } = await yes(id, { merge: true, push: true });
      expect(request).toMatchObject({ open: true, merge: true, pushTo: { branch: 'main' } });
      expect(made).toMatchObject([{ status: 'in_progress' }, { waitsFor: [made[0]!.key] }]);
      const [theme, look] = made.map((x) => x.id) as [string, string];
      await work(theme, 'theme.txt');
      await done(theme);
      expect(await reports()).toEqual([]);
      await looked(look, { outcome: 'passed', summary: 'Works.' });
      await done(look);
      await expect.poll(async () => (await reports()).length, { timeout: TIMEOUT }).toBe(1);
      expect((await reports())[0]).toMatchObject({
        kind: 'done',
        tasks: 2,
        merged: true,
        pushedTo: { branch: 'main' },
      });
      expect(wgit(bare, 'rev-parse', 'refs/heads/main')).toBe(wgit(shop.path, 'rev-parse', 'HEAD'));
      expect((await chat())[0]).toMatchObject({
        request: { open: false, stopped: false },
        tickets: [{ status: 'done' }, { status: 'done' }],
      });
      expect(mergeAgreed(h.t.db, theme)).toBe(false);
      const again = restart();
      await new Promise((resolve) => setTimeout(resolve, 100));
      again.stop();
    } finally {
      await forge.close();
    }
  }, 60_000);

  it('merges nothing without that yes, says that the work waits, and goes on after the review', async () => {
    const { tickets: made } = await yes(card([step('a'), step('b', { after: ['a'] })]));
    const [a, b] = made.map((x) => x.id) as [string, string];
    const run = await work(a, 'a.txt');
    await expect
      .poll(async () => (await reports())[0], { timeout: TIMEOUT })
      .toMatchObject({
        kind: 'ready',
        ticket: { id: a },
        runId: run.id,
      });
    expect(status(a)).toBe('review');
    expect(runOf(b)).toBeUndefined();
    // Told once, also after a restart.
    const again = restart();
    await new Promise((resolve) => setTimeout(resolve, 100));
    again.stop();
    expect(await reports()).toHaveLength(1);
    await h.api('PATCH', `/api/tickets/${a}`, { status: 'done' });
    await expect.poll(() => runOf(b)?.id, { timeout: TIMEOUT }).toBeTruthy();
  }, 60_000);

  it('merges the last task too where the project merges by itself, as the card said', async () => {
    updateFactorySettings(h.t.db, { autoPickupReady: true, mergeWhenChecksPass: true });
    const { tickets: made } = await yes(card([step('a')]));
    await work(made[0]!.id, 'a.txt');
    await done(made[0]!.id);
  });

  it('keeps the work for the person who asked to look first, though the project merges by itself', async () => {
    updateFactorySettings(h.t.db, { mergeWhenChecksPass: true });
    const { tickets: made } = await yes(card([step('a'), step('b')]), { merge: false });
    await work(made[0]!.id, 'a.txt');
    await expect.poll(async () => (await reports()).at(-1)?.kind, { timeout: TIMEOUT }).toBe('ready');
    expect(status(made[0]!.id)).toBe('review');
    // Taking the wish back lets the other one through.
    new Requests({ db: h.t.db } as never).mergeSwitched(null, true);
    await work(made[1]!.id, 'b.txt');
    await done(made[1]!.id);
  }, 60_000);

  it('asks for the deploy once the work is merged, and deploys exactly what the card showed', async () => {
    const ssh = await startSshServer();
    try {
      const server = (
        await h.api('POST', '/api/deploy/servers', {
          name: 'Home',
          host: '127.0.0.1',
          port: ssh.port,
          user: 'me',
        })
      ).json();
      ssh.authorize(server.publicKey);
      const { hostKey } = (await h.api('POST', `/api/deploy/servers/${server.id}/check`)).json();
      const { keyType, key } = hostKey;
      await h.api('POST', `/api/deploy/servers/${server.id}/trust`, { keyType, key });
      const folder = '~/shop';
      const add = (name: string, there: string) =>
        h.api('PUT', `/api/projects/${shop.id}/deploy`, {
          id: null,
          place: {
            name,
            serverId: server.id,
            folder: there,
            command: 'cp theme.txt live.txt',
            checkUrl: null,
          },
        });
      await add('Test', '~/test');
      await add('Live', folder);

      const { tickets: made, request } = await yes(card([step('theme')]), { merge: true, deploy: true });
      expect(request).toMatchObject({ open: true, deploy: true });
      await work(made[0]!.id, 'theme.txt');
      await done(made[0]!.id);
      await expect.poll(async () => (await chat()).length, { timeout: TIMEOUT }).toBe(2);
      const news = (await chat()).at(-1)!;
      expect(news).toMatchObject({
        report: { kind: 'done', merged: true, deploy: 'ask' },
        proposal: { kind: 'deploy', projectId: shop.id },
        decision: 'open',
        deployment: null,
      });
      expect(ssh.commands).toHaveLength(1);

      const old = { commit: 'a'.repeat(40), serverId: server.id, folder };
      const moved = await h.api('POST', `/api/assistant/messages/${news.id}/start`, { seen: old });
      expect(moved.json()).toMatchObject({ error: 'deploy_moved' });
      expect((await chat()).at(-1)).toMatchObject({ decision: 'open' });
      const commit = wgit(shop.path, 'rev-parse', 'HEAD').trim();
      const started = await yes(news.id, { seen: { commit, serverId: server.id, folder } });
      expect(started).toMatchObject({ decision: 'started', deployment: { commit, serverName: 'Home' } });
      await expect
        .poll(async () => (await chat()).at(-1)?.deployment?.state, { timeout: TIMEOUT })
        .toBe('live');
      expect(readFileSync(path.join(ssh.home, 'shop', 'live.txt'), 'utf8')).toBe('theme.txt\n');
    } finally {
      await ssh.close();
    }
  }, 60_000);

  it.each([
    { mode: 'half_auto', places: ['Live'], goes: false },
    { mode: 'full_auto', places: ['Live'], goes: true },
    { mode: 'full_auto', places: ['Test', 'Live'], said: 'Live', goes: true },
    // Only the person knows which one.
    { mode: 'full_auto', places: ['Test', 'Live'], goes: false },
  ])(
    'deploys once the work is merged, or asks first: $mode, $places, $said',
    async ({ mode, places, said, goes }) => {
      const ssh = await startSshServer();
      try {
        const server = (
          await h.api('POST', '/api/deploy/servers', {
            name: 'Home',
            host: '127.0.0.1',
            port: ssh.port,
            user: 'me',
          })
        ).json();
        ssh.authorize(server.publicKey);
        const { hostKey } = (await h.api('POST', `/api/deploy/servers/${server.id}/check`)).json();
        const { keyType, key } = hostKey;
        await h.api('POST', `/api/deploy/servers/${server.id}/trust`, { keyType, key });
        const folder = '~/shop';
        for (const name of places)
          await h.api('PUT', `/api/projects/${shop.id}/deploy`, {
            id: null,
            place: {
              name,
              serverId: server.id,
              folder: name === 'Live' ? folder : '~/test',
              command: 'cp theme.txt live.txt',
              checkUrl: null,
            },
          });

        await h.api('PATCH', '/api/assistant', { mode });

        const { tickets: made } = await yes(card([step('theme')], said ? { place: said } : {}), {
          merge: true,
          deploy: true,
        });
        await work(made[0]!.id, 'theme.txt');
        await done(made[0]!.id);
        await expect.poll(async () => (await chat()).length, { timeout: TIMEOUT }).toBe(2);
        if (!goes) {
          // The live site has a yes of its own.
          await new Promise((resolve) => setTimeout(resolve, 200));
          expect((await chat()).at(-1)).toMatchObject({ decision: 'open', deployment: null });
          return;
        }
        await expect
          .poll(async () => (await chat()).at(-1)?.deployment?.state, { timeout: TIMEOUT })
          .toBe('live');
        expect((await chat()).at(-1)).toMatchObject({ decision: 'started', report: { deploy: 'ask' } });
        expect(readFileSync(path.join(ssh.home, 'shop', 'live.txt'), 'utf8')).toBe('theme.txt\n');
      } finally {
        await ssh.close();
      }
    },
    60_000,
  );

  it('starts a task that waits for one the project had already', async () => {
    const old = h.t.tickets.create(shop.id, { title: 'Old work', status: 'backlog' });
    const gone = h.t.tickets.create(shop.id, { title: 'Finished', status: 'done' });
    const waitsFor = [old, gone].map(({ id, key }) => ({ id, key }));
    const { tickets: made } = await yes(card([step('a', { waitsFor })]));
    expect(made).toMatchObject([{ status: 'ready', run: null, waitsFor: [old.key] }]);
    expect(runOf(made[0]!.id)).toBeUndefined();
    h.t.tickets.update(old.id, { status: 'done' });
    await expect.poll(() => runOf(made[0]!.id)?.id, { timeout: TIMEOUT }).toBeTruthy();
    // The person stopped it: only they start it again.
    await h.t.runs.stop(runOf(made[0]!.id)!.id, { source: 'user', reason: 'user' });
    h.t.tickets.update(made[0]!.id, { status: 'ready' });
    await new Promise((resolve) => setTimeout(resolve, 200));
    expect(h.t.runs.list().filter((run) => run.ticketId === made[0]!.id)).toHaveLength(1);
  }, 60_000);

  it('shows what the check found, and offers to fix it and check again', async () => {
    const route = { agent: 'claude', model: 'haiku' } as const;
    const { tickets: made } = await yes(card([{ ...check([]), route }]), { merge: true });
    const old = made[0]!.id;
    await looked(old, { outcome: 'problems', findings: ['The color is lost after a reload.'] });
    await expect.poll(async () => (await chat()).at(-1)?.report?.kind, { timeout: TIMEOUT }).toBe('problems');
    const news = (await chat()).at(-1)!;
    expect(news.report).toMatchObject({
      ticket: { id: old },
      findings: ['The color is lost after a reload.'],
    });
    expect(news).toMatchObject({
      decision: 'open',
      proposal: {
        merge: true,
        tasks: [
          { id: 'fix', persona: 'coder' },
          // Whoever the person named checks again, and the card says so in words, not with a tag.
          { kind: 'browser_check', after: ['fix'], route, body: 'Write check.txt.' },
        ],
      },
    });
    const { tickets: next } = await yes(news.id, { merge: true });
    expect(next).toHaveLength(2);
    // The new check takes its place, and the same request goes on.
    expect(status(old)).toBe('done');
    expect(h.t.db.select().from(assistantRequests).all()).toMatchObject([
      { state: 'open', ticketIds: [old, ...next.map((x) => x.id)] },
    ]);
    const { body } = h.t.tickets.get(next[0]!.id);
    expect(body).toContain('The color is lost after a reload.');
    // A check may list what works as well: that must not be "fixed".
    expect(body).toContain('keep it as it is');
    const res = await h.api('POST', `/api/assistant/messages/${news.id}/start`, {});
    expect(res.statusCode).toBe(409);
  }, 60_000);

  it('fixes what the check found by itself in Half auto, but not without end', async () => {
    await h.api('PATCH', '/api/assistant', { mode: 'half_auto' });
    let { tickets: made } = await yes(card([check([])]), { merge: true });
    for (const [round, decision] of ['started', 'started', 'open'].entries()) {
      await looked(made.at(-1)!.id, { outcome: 'problems', findings: [`Problem ${round}`] });
      const found = async () => (await chat()).filter((m) => m.report?.kind === 'problems');
      await expect.poll(async () => (await found()).length, { timeout: TIMEOUT }).toBe(round + 1);
      await expect.poll(async () => (await found()).at(-1)!.decision, { timeout: TIMEOUT }).toBe(decision);
      if (decision === 'open') break;
      made = (await found()).at(-1)!.tickets;
      await work(made[0]!.id, `fix-${round}.txt`);
      await done(made[0]!.id);
    }
  }, 90_000);

  it('ends when the person takes the yes back: nothing more starts or is merged for it', async () => {
    const id = card([step('a'), step('b', { after: ['a'] })]);
    const { tickets: made } = await yes(id, { merge: true });
    const [a, b] = made.map((x) => x.id) as [string, string];
    const res = await h.api('POST', `/api/assistant/messages/${id}/stop`, {});
    expect(res.json()).toMatchObject({ request: { open: false, stopped: true } });
    await work(a, 'a.txt');
    await expect.poll(() => status(a), { timeout: TIMEOUT }).toBe('review');
    h.t.tickets.update(a, { status: 'done' });
    await new Promise((resolve) => setTimeout(resolve, 200));
    expect(runOf(b)).toBeUndefined();
    expect(await reports()).toEqual([]);
  }, 60_000);

  it('says once why a task cannot start, and keeps the request when its chat is emptied', async () => {
    const before = vi.spyOn(h.t.tickets, 'startWhenDue').mockResolvedValue('No agent is ready.');
    const old = h.t.tickets.create(shop.id, { title: 'Old work', status: 'backlog' });
    await yes(card([step('a', { waitsFor: [{ id: old.id, key: old.key }] })]));
    await expect.poll(async () => (await reports()).length, { timeout: TIMEOUT }).toBe(1);
    expect((await reports())[0]).toMatchObject({ kind: 'not_started', detail: 'No agent is ready.' });
    h.t.tickets.update(old.id, { title: 'Older work' });
    h.t.tickets.update(old.id, { status: 'done' });
    await new Promise((resolve) => setTimeout(resolve, 200));
    expect(await reports()).toHaveLength(1);
    expect((await h.api('DELETE', `/api/assistant/messages?projectId=${shop.id}`)).statusCode).toBe(200);
    before.mockRestore();
    const made = h.t.db.select().from(tickets).where(eq(tickets.title, 'Build a')).get()!;
    h.t.tickets.update(made.id, { priority: 2 });
    await expect.poll(() => runOf(made.id)?.id, { timeout: TIMEOUT }).toBeTruthy();
  }, 60_000);

  it('refuses a push without a repository, and one to a place the person did not agree to', async () => {
    const id = card([step('a')]);
    const res = await h.api('POST', `/api/assistant/messages/${id}/start`, { merge: true, push: true });
    expect([res.statusCode, res.json().error]).toEqual([409, 'no_remote']);
    expect(h.t.db.select().from(tickets).all()).toEqual([]);
    const set = (repoUrl: string) =>
      h.t.db.update(projects).set({ repoUrl }).where(eq(projects.id, shop.id)).run();
    set('https://git.example.com/alice/app.git');
    const push = vi.spyOn(h.t.repository, 'pushMainQuietly');
    const { tickets: made } = await yes(id, { merge: true, push: true });
    set('https://git.example.com/mallory/app.git');
    await work(made[0]!.id, 'a.txt');
    await expect
      .poll(async () => (await reports())[0], { timeout: TIMEOUT })
      .toMatchObject({ kind: 'push_failed', merged: true });
    expect(push).not.toHaveBeenCalled();
  }, 60_000);
});
