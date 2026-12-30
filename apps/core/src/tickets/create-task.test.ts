import { readFileSync } from 'node:fs';
import type { CreateTaskResponse, StartCheck, Ticket } from '@emberline/protocol';
import { PtydServer } from '@emberline/ptyd/server';
import { eq } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it, onTestFinished } from 'vitest';
import { quotaWindows, runs, tickets } from '../db/schema.js';
import { splitTaskPrompt } from '../factory/orchestration.js';
import { updateFactorySettings } from '../factory/settings.js';
import { authHeaders, createTestApp, setupAndLogin, type TestApp } from '../test-utils.js';
import { startCheck } from './start-check.js';

let t: TestApp;
let cookie: string;
let projectId: string;

beforeEach(async () => {
  t = await createTestApp();
  cookie = await setupAndLogin(t.app);
  projectId = (await api('POST', '/api/projects', { name: 'Tasks' })).json().project.id;
});
afterEach(() => t.close());

const api = (method: 'GET' | 'POST' | 'PATCH', url: string, payload?: object) =>
  t.app.inject({ method, url, headers: authHeaders(cookie), ...(payload ? { payload } : {}) });
const create = async (body: object) => {
  const res = await api('POST', `/api/projects/${projectId}/tasks`, body);
  expect(res.statusCode, res.body).toBe(201);
  return res.json() as CreateTaskResponse;
};
const board = () => t.db.select().from(tickets).where(eq(tickets.projectId, projectId)).all();

describe('splitTaskPrompt', () => {
  it('takes the first line as the title and the rest as the text', () => {
    expect(splitTaskPrompt('Add a dark theme')).toEqual({ title: 'Add a dark theme', text: '' });
    expect(splitTaskPrompt(' Add a dark theme\n\nUse the tokens.\n')).toEqual({
      title: 'Add a dark theme',
      text: 'Use the tokens.',
    });
  });
  it('keeps everything in the text when the first line is no title', () => {
    const long = `Please ${'look at every page '.repeat(12)}`.trim();
    const { title, text } = splitTaskPrompt(long);
    expect(title.length).toBeLessThanOrEqual(120);
    expect(title.endsWith('…')).toBe(true);
    expect(text).toBe(long);
  });
  it('names the files when there is nothing else', () => {
    expect(splitTaskPrompt('', ['mock.png', 'spec.md']).title).toBe('Work from mock.png and 1 more');
  });
});

describe('POST /api/projects/:id/tasks', () => {
  it('saves a task to the Backlog for one agent, without a run', async () => {
    const res = await create({
      prompt: 'Fix the login\nIt loops.',
      persona: 'qa',
      permissionMode: 'plan',
      start: false,
    });
    expect(res).toMatchObject({
      ticket: {
        title: 'Fix the login',
        body: 'It loops.',
        persona: 'qa',
        permissionMode: 'plan',
        status: 'backlog',
      },
      run: null,
      startError: null,
    });
    expect(t.db.select().from(runs).all()).toHaveLength(0);
  });

  it('keeps the picked agent and model on the task, so a later start uses them', async () => {
    const { ticket } = await create({
      prompt: 'Fix the login [Preferred Agent: claude · Model: opus]\nMore',
      agent: 'codex',
      start: false,
    });
    expect(ticket.body).toContain('[Preferred Agent: codex · Model: auto]');
  });

  it('starts it, and an ordinary task gets no planning instructions', async () => {
    // Only the runner is real here: nothing leaves the queue.
    t.scheduler.dispose();
    const ptyd = new PtydServer({ socketPath: t.config.ptydSocket });
    await ptyd.listen();
    onTestFinished(() => ptyd.close());
    t.ptyd.start();
    await t.ptyd.waitUntilConnected();
    const { ticket, run, startError } = await create({ prompt: 'Fix the login' });
    expect(startError).toBeNull();
    expect(run).toMatchObject({ ticketId: ticket.id, persona: 'coder' });
    expect(ticket.status).toBe('in_progress');
    expect(t.db.select().from(runs).all()[0]?.prompt).not.toContain('new-tickets.json');
  });

  it('plans several tasks when asked, started by themselves or not', async () => {
    const { ticket } = await create({ prompt: 'A shop', plan: true, autoStart: false, start: false });
    expect(ticket).toMatchObject({ title: 'Plan: A shop', persona: 'product_owner', status: 'backlog' });
    expect(ticket.body).toContain('new-tickets.json');
    expect(ticket.body).toContain('"autoDispatch": false');
    expect(t.tickets.isAutoChainActive(projectId)).toBe(false);
  });

  it('stores the attached files and tells the agent where they are', async () => {
    const { ticket } = await create({
      attachments: [
        { name: '../my mock.png', mimeType: 'image/png', dataBase64: Buffer.from('png').toString('base64') },
      ],
      start: false,
    });
    const stored = /`([^`]+my-mock\.png)` \(image\)/.exec(ticket.body)?.[1];
    expect(stored).toContain('/.emberline/attachments/');
    expect(readFileSync(stored!, 'utf8')).toBe('png');
  });

  it('adds files to a saved task, to the list it has and above the line that names its agent', async () => {
    const file = (name: string) => ({
      name,
      mimeType: 'text/plain',
      dataBase64: Buffer.from(name).toString('base64'),
    });
    const patch = async (id: string, body: object) => {
      const res = await api('PATCH', `/api/tickets/${id}`, body);
      expect(res.statusCode, res.body).toBe(200);
      return (res.json() as Ticket).body;
    };
    const { ticket } = await create({ prompt: 'Fix it\nIt loops.', agent: 'codex', start: false });
    const once = await patch(ticket.id, { attachments: [file('one.txt')] });
    expect(once).toMatch(/It loops\.[^]*one\.txt[^]*\[Preferred Agent: codex/);
    const stored = /`([^`]+one\.txt)`/.exec(once)?.[1];
    expect(readFileSync(stored!, 'utf8')).toBe('one.txt');
    const twice = await patch(ticket.id, { body: `Now\n${once}`, attachments: [file('two.txt')] });
    expect(twice).toMatch(/^Now[^]*one\.txt[^]*two\.txt[^]*\[Preferred Agent: codex/);
    expect(twice.match(/^#+ .*/gm)).toHaveLength(1);
  });

  it('refuses an empty task and one that is too long, and leaves nothing behind', async () => {
    for (const body of [{ prompt: '  ' }, { prompt: 'x'.repeat(12_001) }]) {
      const res = await api('POST', `/api/projects/${projectId}/tasks`, body);
      expect(res.statusCode).toBe(400);
    }
    expect(board()).toHaveLength(0);
  });

  it('keeps the task when its start fails, and says why', async () => {
    t.tickets.start = () => Promise.reject(new Error('no space left'));
    const res = await create({ prompt: 'Fix the login' });
    expect(res).toMatchObject({ run: null, startError: 'no space left' });
    expect(board().map((row) => row.status satisfies Ticket['status'] | string)).toEqual(['backlog']);
  });
});

describe('the start check', () => {
  const scheduler = (busy = 0) => ({
    state: () => ({ busy, maxConcurrentRuns: 2, windows: [] }),
    startable: t.scheduler.startable.bind(t.scheduler),
  });
  const tools = (...missing: string[]) => ({
    presence: (agent: string) => ({ installed: !missing.includes(agent), installing: false, error: null }),
  });
  const limit = (resetsAt: Date | null) =>
    t.db
      .insert(quotaWindows)
      .values({
        id: 'w1',
        agent: 'claude',
        credential: 'login',
        pool: '*',
        exhaustedAt: new Date(),
        resetsAt,
        resumeAt: new Date(Date.now() + 3_600_000),
        source: 'hook',
      })
      .run();

  beforeEach(() => {
    process.env.ANTHROPIC_API_KEY = 'test';
    process.env.OPENAI_API_KEY = 'test';
    updateFactorySettings(t.db, { enabledProviders: ['claude', 'codex'] });
  });
  afterEach(() => {
    delete process.env.ANTHROPIC_API_KEY;
    delete process.env.OPENAI_API_KEY;
  });

  it('has nothing to say when the task can start', () => {
    expect(startCheck(t.db, scheduler(), tools(), {})).toMatchObject({
      route: { agent: 'claude' },
      problem: null,
      instead: null,
    });
  });

  it('names a missing CLI and an agent that could take the task', () => {
    expect(startCheck(t.db, scheduler(), tools('claude'), {})).toMatchObject({
      problem: { kind: 'not_installed' },
      instead: { agent: 'codex' },
    });
    expect(startCheck(t.db, scheduler(), tools('claude', 'codex'), {}).instead).toBeNull();
  });

  it('says who is signed out', () => {
    delete process.env.ANTHROPIC_API_KEY;
    expect(startCheck(t.db, scheduler(), tools(), {}).problem).toEqual({ kind: 'signed_out' });
  });

  it('says until when a usage limit keeps it waiting', () => {
    limit(new Date(Date.now() + 3_500_000));
    const check: StartCheck = startCheck(t.db, scheduler(), tools(), {});
    expect(check.problem).toMatchObject({ kind: 'usage_limit', until: expect.any(String) });
    expect(check.instead).toMatchObject({ agent: 'codex' });
  });

  it('gives no time while the reset is unknown', () => {
    limit(null);
    expect(startCheck(t.db, scheduler(), tools(), {}).problem).toEqual({ kind: 'usage_limit', until: null });
  });

  it('follows the fallback the scheduler would take', () => {
    limit(null);
    updateFactorySettings(t.db, {
      quotaPolicy: { newRuns: 'fallback', inFlight: 'wait' },
      personaRoutes: {
        coder: [
          { agent: 'claude', model: 'opus', credential: 'login' },
          { agent: 'codex', model: 'auto', credential: 'login' },
        ],
      },
    });
    expect(startCheck(t.db, scheduler(), tools(), {})).toMatchObject({
      route: { agent: 'codex' },
      problem: null,
    });
  });

  it('says when every slot is taken', () => {
    expect(startCheck(t.db, scheduler(2), tools(), {}).problem).toEqual({
      kind: 'no_slot',
      max: 2,
      canRaise: true,
    });
  });

  it('answers over HTTP, for a saved task with the agent it was given', async () => {
    const { ticket } = await create({ prompt: 'Fix the login', agent: 'codex', start: false });
    const saved = await api('GET', `/api/start-check?ticketId=${ticket.id}`);
    expect(saved.json().route.agent).toBe('codex');
    const res = await api('GET', '/api/start-check?persona=qa&agent=codex');
    expect(res.statusCode).toBe(200);
    expect(res.json().route.agent).toBe('codex');
  });
});
