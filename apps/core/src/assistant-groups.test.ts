/** The assistant in the chat of a group, and what it does with groups, through the real API routes. */
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { type AssistantMessage, messageTranslator, type ProjectGroup } from '@emberline/protocol';
import turkish from '@emberline/protocol/i18n/tr';
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import { writeProjectSettings } from './db/project-settings.js';
import { assistantRequests, projects, runs, tickets } from './db/schema.js';
import { conflict } from './errors.js';
import { type AgentHarness, startAgentHarness } from './test-agent-harness.js';

let h: AgentHarness;
let shop: string;
let api: string;

beforeEach(async () => {
  const tools = mkdtempSync(path.join(tmpdir(), 'assistant-tools-'));
  onTestFinished(() => rmSync(tools, { recursive: true, force: true }));
  mkdirSync(path.join(tools, 'bin'));
  const cli = path.join(tools, 'bin', 'claude');
  vi.stubEnv('EMBERLINE_TOOLS_DIR', tools);
  vi.stubEnv('ANTHROPIC_API_KEY', 'sk-ant-api03-abcdefghijklmnopqrstuvwxyz0123456789');
  h = await startAgentHarness();
  writeFileSync(
    cli,
    `#!/bin/sh\n{ printf '%s\\n' "$@"; cat; } > "${h.t.dir}/asked"\ncat "${h.t.dir}/answer.json"\n`,
    { mode: 0o755 },
  );
  vi.stubEnv('EMBERLINE_CLAUDE_COMMAND', cli);
  h.t.scheduler.dispose();
  shop = await newProject('Shop web');
  api = await newProject('Shop api');
  await settings({ enabled: true, route: { agent: 'claude', model: 'haiku' } });
});
afterEach(async () => {
  vi.unstubAllEnvs();
  await h.close();
});

const newProject = async (name: string): Promise<string> =>
  (await h.api('POST', '/api/projects', { name })).json().project.id;
const settings = (patch: object) => h.api('PATCH', '/api/assistant', patch);
const newGroup = async (name: string, projectIds: string[]): Promise<ProjectGroup> => {
  const res = await h.api('POST', '/api/project-groups', { name, projectIds });
  expect(res.statusCode, res.body).toBeLessThan(300);
  return res.json();
};
const groups = async () =>
  (await h.api('GET', '/api/project-groups'))
    .json<ProjectGroup[]>()
    .map((g) => ({ name: g.name, projects: g.projects.map((p) => p.projectId).sort() }));
const answers = (output: object) =>
  writeFileSync(
    path.join(h.t.dir, 'answer.json'),
    JSON.stringify({
      structured_output: { reply: 'Fine.', tasks: [], ...output },
      usage: { input_tokens: 900, output_tokens: 100 },
    }),
  );
const asked = () => readFileSync(path.join(h.t.dir, 'asked'), 'utf8');

type About = { projectId?: string; groupId?: string };
const chat = async (about: About): Promise<AssistantMessage[]> =>
  (
    await h.api('GET', `/api/assistant/messages?${new URLSearchParams(about as Record<string, string>)}`)
  ).json();
const say = async (about: About, text = 'Do it'): Promise<AssistantMessage> => {
  const res = await h.api('POST', '/api/assistant/messages', { projectId: null, ...about, text });
  expect(res.statusCode, res.body).toBe(201);
  const { id } = res.json<AssistantMessage[]>().at(-1)!;
  return vi.waitFor(async () => {
    const answer = (await chat(about)).find((m) => m.id === id);
    if (answer) expect(answer.state).not.toBe('thinking');
    // A new project can take it along at once.
    return answer ?? ({ id } as AssistantMessage);
  }, 10_000);
};
const press = async (id: number, body: object = {}): Promise<AssistantMessage> => {
  const res = await h.api('POST', `/api/assistant/messages/${id}/start`, body);
  expect(res.statusCode, res.body).toBe(200);
  return res.json();
};
const task = (project: string, more: object = {}) => ({
  id: project,
  kind: 'task',
  project,
  persona: 'coder',
  title: `Work on ${project}`,
  body: 'Words.',
  after: [] as string[],
  ...more,
});
const board = () => h.t.db.select().from(tickets).all();
const everyProject = () => h.t.db.select().from(projects).all();

describe('the chat of a group', () => {
  let groupId: string;
  beforeEach(async () => {
    groupId = (await newGroup('Shop', [shop, api])).id;
  });

  it('starts tasks in several projects with one yes, each named and followed for itself', async () => {
    answers({ tasks: [task('shop-api'), task('shop-web', { after: ['shop-api'] })], merge: true });
    const card = await say({ groupId });
    expect(asked()).toContain('shop-api');
    expect(card).toMatchObject({
      groupId,
      projectId: null,
      decision: 'open',
      refused: null,
      proposal: { kind: 'group_tasks', groupId, tasks: [{ projectId: api }, { projectId: shop }] },
      aftermaths: { [api]: {}, [shop]: {} },
    });
    expect(board()).toHaveLength(0);
    const started = await press(card.id);
    expect(started).toMatchObject({
      decision: 'started',
      startError: null,
      request: { open: true },
      tickets: [
        { projectId: api, waitsFor: [] },
        { projectId: shop, waitsFor: ['SA-1 (Shop api)'] },
      ],
    });
    expect(h.t.db.select().from(assistantRequests).all()).toMatchObject([
      { projectId: api, chatId: null, chatGroupId: groupId, state: 'open' },
      { projectId: shop, chatId: null, chatGroupId: groupId, state: 'open' },
    ]);
    // Neither project's own chat, nor the one about all of them, has any of it.
    for (const about of [{ projectId: shop }, { projectId: api }, {}]) expect(await chat(about)).toEqual([]);
    const stop = await h.api('POST', `/api/assistant/messages/${card.id}/stop`, {});
    expect(stop.json()).toMatchObject({ request: { open: false, stopped: true } });
  });

  it('goes back to a message in it, and leaves the other chats and the started work alone', async () => {
    answers({ tasks: [] });
    await say({ projectId: shop }, 'In the shop');
    answers({ tasks: [task('shop-api'), task('shop-web')] });
    const card = await say({ groupId }, 'In both');
    await press(card.id);
    answers({ tasks: [] });
    await say({ groupId }, 'Thanks');
    const [first] = await chat({ groupId });
    const res = await h.api('POST', `/api/assistant/messages/${first!.id}/go-back`);
    expect(res.json(), res.body).toMatchObject([
      { id: card.id, decision: 'started', request: { open: true } },
    ]);
    expect(await chat({ projectId: shop })).toHaveLength(2);
    expect(board()).toHaveLength(2);
  });

  it('makes one project of the group an ordinary card, and reaches none outside of it', async () => {
    await newProject('Bank');
    answers({ tasks: [task('shop-web')] });
    expect(await say({ groupId })).toMatchObject({ proposal: { kind: 'tasks', projectId: shop } });
    answers({ tasks: [task('bank')] });
    expect(await say({ groupId })).toMatchObject({ proposal: null, refused: expect.any(String) });
  });

  it('gives every project of the group the same task when it says all', async () => {
    answers({ tasks: [task('all', { id: 'docs', title: 'Write the docs' })] });
    expect(await say({ groupId })).toMatchObject({
      proposal: {
        kind: 'group_tasks',
        tasks: [{ title: 'Write the docs' }, { title: 'Write the docs' }],
      },
    });
  });

  it('starts in the others when one project cannot, and names that one', async () => {
    answers({ tasks: [task('shop-api'), task('shop-web')] });
    const card = await say({ groupId });
    const start = h.t.tickets.start.bind(h.t.tickets);
    vi.spyOn(h.t.tickets, 'start').mockImplementation((id, ...rest) => {
      if (board().find((t) => t.id === id)!.projectId === api) throw new Error('disk full');
      return start(id, ...rest);
    });
    const now = await press(card.id);
    expect(now).toMatchObject({ decision: 'started', startError: 'Could not start in Shop api: disk full' });
    expect(messageTranslator(turkish, 'tr')(now.startError!)).toContain('Shop api projesinde başlayamadı');
    expect(h.t.db.select().from(runs).all()).toMatchObject([{ projectId: shop }]);
  });

  it('goes on with the other projects when a step fails in one', async () => {
    answers({
      actions: [
        { do: 'add_schedule', project: 'shop-api', name: 'Nightly', value: '0 3 * * *', text: 'Look.' },
        { do: 'add_schedule', project: 'shop-api', name: 'Weekly', value: '0 3 * * 1', text: 'Look.' },
        { do: 'add_schedule', project: 'shop-web', name: 'Nightly', value: '0 3 * * *', text: 'Look.' },
      ],
    });
    const card = await say({ groupId });
    expect(card.refused).toBeNull();
    await h.api('DELETE', `/api/projects/${api}`);
    const now = await press(card.id, { timeZone: 'Europe/Istanbul' });
    expect(now).toMatchObject({
      decision: 'open',
      proposal: {
        actions: [
          { projectId: api, state: 'open', error: expect.any(String) },
          { projectId: api, state: 'open', error: expect.stringContaining('was not tried') },
          { projectId: shop, state: 'done', error: null },
        ],
      },
    });
    answers({ actions: [{ do: 'push', project: 'shop-api' }] });
    expect((await say({ groupId })).proposal).toBeNull();
  });

  it('puts a new project into the group, and the talk stays', async () => {
    answers({
      new_project: { name: 'Shop db', description: 'The data.' },
      tasks: [task('new', { id: 'first', title: 'Build the database' })],
    });
    const card = await say({ groupId }, 'Create a simple database and add it to the group');
    expect(card).toMatchObject({
      proposal: { newProject: { group: { id: groupId, name: 'Shop', projects: [] } } },
    });
    const now = await press(card.id);
    const made = everyProject().find((p) => p.name === 'Shop db')!;
    expect(now).toMatchObject({ groupId, decision: 'started', tickets: [{ projectId: made.id }] });
    expect(await groups()).toEqual([{ name: 'Shop', projects: [shop, api, made.id].sort() }]);
    expect(await chat({ projectId: made.id })).toEqual([]);
    expect(await chat({ groupId })).toHaveLength(2);
  });

  it('does what can be undone by itself in Half auto, and waits before a delete', async () => {
    await settings({ mode: 'half_auto' });
    answers({ actions: [{ do: 'rename_group', value: 'Store' }] });
    await say({ groupId });
    await vi.waitFor(async () => expect((await groups())[0]!.name).toBe('Store'), 10_000);
    answers({ actions: [{ do: 'delete_project', project: 'shop-api' }] });
    const card = await say({ groupId });
    await new Promise((resolve) => setTimeout(resolve, 300));
    expect((await chat({ groupId })).find((m) => m.id === card.id)).toMatchObject({ decision: 'open' });
    expect(everyProject()).toHaveLength(2);
  });

  it('goes with its group, and answers nobody without one', async () => {
    answers({});
    await say({ groupId });
    expect((await h.api('DELETE', `/api/project-groups/${groupId}`)).statusCode).toBeLessThan(300);
    expect(await chat({ groupId })).toEqual([]);
    const gone = await h.api('POST', '/api/assistant/messages', { projectId: null, groupId, text: 'Hi' });
    expect(gone.statusCode).toBe(404);
    const both = await h.api('POST', '/api/assistant/messages', { projectId: shop, groupId, text: 'Hi' });
    expect(both.statusCode).toBe(400);
  });
});

describe('making and changing groups', () => {
  it.each([
    ['from the chat of a project', () => ({ projectId: shop })],
    ['from the chat about all projects', () => ({})],
  ])('groups projects that are there, %s', async (_, about) => {
    answers({ actions: [{ do: 'create_group', name: 'Shop', project: 'shop-web, shop-api' }] });
    const card = await say(about(), 'grupla');
    expect(card).toMatchObject({
      refused: null,
      proposal: { actions: [{ id: 'create_group', group: { id: null, name: 'Shop' } }] },
    });
    expect(asked()).toContain('`shop-api`');
    expect(await groups()).toEqual([]);
    expect(await press(card.id)).toMatchObject({ decision: 'started' });
    expect(await groups()).toEqual([{ name: 'Shop', projects: [shop, api].sort() }]);
  });

  it('adds, takes out and renames, and moves a project only by taking it out first', async () => {
    await newGroup('Shop', [shop]);
    const bank = await newProject('Bank');
    await newGroup('Money', [bank]);
    const act = async (...actions: object[]) => {
      answers({ actions });
      return say({ projectId: shop });
    };
    await press((await act({ do: 'add_to_group', name: 'shop', project: 'shop-api' })).id);
    await press((await act({ do: 'rename_group', name: 'Shop', value: 'Store' })).id);
    expect(await act({ do: 'add_to_group', name: 'Store', project: 'bank' })).toMatchObject({
      proposal: null,
      refused: 'Bank is already in the group Money.',
    });
    await press(
      (
        await act(
          { do: 'leave_group', project: 'bank' },
          { do: 'add_to_group', name: 'Store', project: 'bank' },
        )
      ).id,
    );
    await press((await act({ do: 'leave_group', project: 'shop-api' })).id);
    expect(await groups()).toContainEqual({ name: 'Store', projects: [shop, bank].sort() });
  });

  it('makes a new project and a group of both with one card, before the first task starts', async () => {
    answers({
      new_project: {
        name: 'Shop app',
        description: 'The pages.',
        group: 'Shop',
        group_with: 'shop-web',
        uses: 'shop-web',
      },
      tasks: [task('new', { id: 'first', title: 'Build the pages' })],
    });
    const card = await say({ projectId: shop }, 'Write a frontend for it, as a group');
    expect(card).toMatchObject({
      proposal: { newProject: { group: { id: null, name: 'Shop', projects: [{ id: shop }], uses: [shop] } } },
    });
    const start = vi.spyOn(h.t.tickets, 'startInOrder');
    let before: unknown;
    const real = start.getMockImplementation() ?? Object.getPrototypeOf(h.t.tickets).startInOrder;
    start.mockImplementationOnce(async function (this: unknown, ...args) {
      before = await groups();
      return real.apply(h.t.tickets, args);
    });
    await press(card.id);
    const made = everyProject().find((p) => p.name === 'Shop app')!;
    expect(before).toEqual([{ name: 'Shop', projects: [shop, made.id].sort() }]);
    const [group] = (await h.api('GET', '/api/project-groups')).json<ProjectGroup[]>();
    expect(group!.projects.find((p) => p.projectId === made.id)).toMatchObject({ uses: [shop] });
  });

  it('puts a new project into the group that is there, from the chat of one of its projects', async () => {
    await newGroup('Shop', [shop, api]);
    for (const [i, more] of [{ group: 'Shop' }, { group_with: 'shop-web' }].entries()) {
      answers({
        new_project: { name: `Shop db ${i}`, description: 'The data.', ...more },
        tasks: [task('new', { id: 'first' })],
      });
      const card = await say({ projectId: shop }, 'Create a simple database and add it to the group');
      expect(card).toMatchObject({ proposal: { newProject: { group: { name: 'Shop', projects: [] } } } });
      await press(card.id);
    }
    expect((await groups())[0]!.projects).toHaveLength(4);
  });

  it('is not made twice when the tasks fail the first time', async () => {
    answers({
      new_project: { name: 'Shop db', description: '', group: 'Shop', group_with: 'shop-web' },
      tasks: [task('new', { id: 'first' })],
    });
    const { id } = await say({ projectId: shop });
    const failing = vi.spyOn(h.t.tickets, 'startInOrder').mockRejectedValueOnce(new Error('disk full'));
    expect((await h.api('POST', `/api/assistant/messages/${id}/start`, {})).statusCode).toBe(500);
    failing.mockRestore();
    await press(id);
    expect(await groups()).toHaveLength(1);
    expect((await groups())[0]!.projects).toHaveLength(2);
  });

  it('tells a cloud model nothing of a project that uses only local models', async () => {
    writeProjectSettings(h.t.db, api, { localOnly: true });
    answers({ actions: [{ do: 'create_group', name: 'Shop', project: 'shop-web, shop-api' }] });
    const card = await say({ projectId: shop });
    expect(asked()).not.toContain('`shop-api`');
    expect(card.proposal).toBeNull();
  });
});

describe('from the chat of one project', () => {
  it('groups two projects and starts the app of each with one press, and goes on when one cannot', async () => {
    const start = vi.spyOn(h.t.runs.mainPreviews, 'start').mockImplementation(async (id) => {
      if (id === shop) throw conflict('disk full');
      return undefined as never;
    });
    for (const project of ['all', 'shop-web, shop-api']) {
      answers({
        actions: [
          { do: 'create_group', name: 'Shop', project: 'shop-web, shop-api' },
          { do: 'run_app', project },
        ],
      });
      const card = await say({ projectId: shop }, 'Group both and run them');
      expect(card).toMatchObject({
        refused: null,
        proposal: {
          actions: [
            { id: 'create_group' },
            { id: 'run_app', projectId: shop },
            { id: 'run_app', projectId: api },
          ],
        },
      });
      if (project === 'all') continue;
      expect(await press(card.id)).toMatchObject({
        decision: 'open',
        proposal: {
          actions: [
            { state: 'done', group: { id: expect.any(String), name: 'Shop' } },
            { state: 'open', error: 'disk full' },
            { state: 'done' },
          ],
        },
      });
    }
    expect(start).toHaveBeenCalledTimes(2);
    // Asked again, only what is left of it is on the card.
    const again = await say({ projectId: shop }, 'Group both and run them');
    expect(again).toMatchObject({
      refused: 'These projects are in this group already.',
      proposal: { actions: [{ projectId: shop }, { projectId: api }] },
    });
  });

  it('goes on in the chat of the group with one press, which hears what was said before', async () => {
    const { id: groupId } = await newGroup('Shop', [shop, api]);
    answers({ reply: 'It has a dark theme.' });
    await say({ projectId: shop }, 'What does the shop look like?');
    answers({ tasks: [task('shop-web'), task('shop-api')] });
    const card = await say({ projectId: shop }, 'Show dates in both');
    expect(card).toMatchObject({
      decision: 'open',
      refused: null,
      proposal: { kind: 'group_chat', groupId },
    });
    expect(await chat({ groupId })).toEqual([]);
    expect(await press(card.id)).toMatchObject({ decision: 'started' });
    await vi.waitFor(async () => {
      const [question, answer] = await chat({ groupId });
      expect(question).toMatchObject({ role: 'person', text: 'Show dates in both' });
      expect(answer).toMatchObject({ proposal: { kind: 'group_tasks' }, decision: 'open' });
    }, 10_000);
    expect(asked()).toContain('It has a dark theme.');
  });

  it('goes on there by itself in Half auto', async () => {
    const { id: groupId } = await newGroup('Shop', [shop, api]);
    await settings({ mode: 'half_auto' });
    answers({ look: [{ what: 'files', project: 'shop-api' }] });
    await say({ projectId: shop }, 'Which files has the API?');
    await vi.waitFor(async () => expect(await chat({ groupId })).toHaveLength(2), 10_000);
  });
});

describe('several new projects of one message', () => {
  const work = (project: string, more: object = {}) => ({
    id: project,
    kind: 'task',
    project,
    persona: 'coder',
    title: `Build ${project}`,
    body: 'Set it up and build it.',
    after: [],
    files: [],
    ...more,
  });
  const tavla = {
    // The frontend first, and an order that contradicts the one they need.
    tasks: [work('Tavla Web'), work('Tavla API', { after: ['Tavla Web'] })],
    new_group: {
      name: 'Tavla',
      contract: 'POST /api/games starts a game: {level: 1-5}',
      projects: [
        { name: 'Tavla API', description: 'The rules of the game.', uses: '' },
        { name: 'Tavla Web', description: 'The board.', uses: 'Tavla API' },
      ],
    },
  };

  it('makes both with their group and the agreement between them, and runs the app at the end', async () => {
    const start = vi.spyOn(h.t.runs.mainPreviews, 'start').mockResolvedValue(undefined as never);
    // The project it is asked from has a group of its own, which stays as it is.
    const { id: other } = await newGroup('Shop', [shop, api]);
    await settings({ mode: 'half_auto' });
    answers(tavla);
    await h.api('POST', '/api/assistant/messages', { projectId: shop, text: 'Write a tavla app' });
    const group = await vi.waitFor(async () => {
      const found = (await h.api('GET', '/api/project-groups'))
        .json<ProjectGroup[]>()
        .find((g) => g.id !== other);
      expect(found?.projects[1]).toBeDefined();
      expect(await chat({ groupId: found!.id })).toHaveLength(2);
      return found!;
    }, 10_000);
    const all = h.t.db.select().from(projects).all();
    const [backend, web] = ['Tavla API', 'Tavla Web'].map((name) => all.find((p) => p.name === name)!.id);
    expect(group.name).toBe('Tavla');
    expect(group.projects.find((p) => p.projectId === backend)).toMatchObject({
      role: 'The rules of the game.',
      contractFile: 'API.md',
      uses: [],
    });
    expect(group.projects.find((p) => p.projectId === web)).toMatchObject({
      contractFile: '',
      uses: [backend],
    });

    const made = h.t.db.select().from(tickets).all();
    const [first, second] = [backend, web].map((id) => made.find((x) => x.projectId === id)!);
    for (const ticket of [first!, second!]) expect(ticket.body).toContain('POST /api/games starts a game');
    expect(first!.body).toMatch(/Write what this project offers.* into `API.md`/);
    const [question, card] = await chat({ groupId: group.id });
    expect(question).toMatchObject({ role: 'person', text: 'Write a tavla app' });
    expect(card).toMatchObject({ decision: 'started', refused: null, startError: null });
    expect(card!.tickets.find((x) => x.id === second!.id)!.waitsFor).toEqual([`${first!.key} (Tavla API)`]);
    // The chat it was asked in says where it went.
    expect(await chat({ projectId: shop })).toMatchObject([
      { report: { kind: 'moved', movedTo: { groupId: group.id, name: 'Tavla' } } },
    ]);

    expect(start).not.toHaveBeenCalled();
    for (const ticket of [first!, second!])
      await h.api('PATCH', `/api/tickets/${ticket.id}`, { status: 'done' });
    await vi.waitFor(() => expect(start).toHaveBeenCalled(), 10_000);
    // The backend is started by the app that uses it.
    expect(start.mock.calls.map(([id]) => id)).toEqual([web]);
    await vi.waitFor(async () =>
      expect((await chat({ groupId: group.id })).at(-1)).toMatchObject({
        decision: 'started',
        proposal: { actions: [{ id: 'run_app', projectId: web, state: 'done' }] },
      }),
    );
  });

  it('puts them into a group that is there, and makes nothing before the press', async () => {
    const { id: groupId } = await newGroup('Shop', [shop, api]);
    answers({
      ...tavla,
      new_group: {
        ...tavla.new_group,
        name: '',
        projects: [
          tavla.new_group.projects[0],
          { name: 'Tavla Web', description: '', uses: 'Tavla API, shop-api' },
        ],
      },
    });
    const card = await say({ groupId });
    expect(card).toMatchObject({
      decision: 'open',
      gone: null,
      proposal: { kind: 'group_tasks', groupId: '', newProjects: { id: groupId, name: 'Shop' } },
    });
    expect(h.t.db.select().from(projects).all()).toHaveLength(2);
    expect(await press(card.id)).toMatchObject({ decision: 'started', groupId, startError: null });
    expect((await groups())[0]!.projects).toHaveLength(4);
    expect((await chat({ groupId })).filter((m) => m.report)).toEqual([]);
  });

  it('makes a new project beside work in those that are there', async () => {
    const { id: groupId } = await newGroup('Shop', [shop, api]);
    answers({
      new_project: { name: 'Shop db', description: 'Keeps what was sold.' },
      tasks: [work('new'), work('shop-api', { id: 'use', after: ['new'] })],
    });
    const card = await say({ groupId });
    expect(card).toMatchObject({
      refused: null,
      proposal: {
        newProjects: { id: groupId, made: [{ name: 'Shop db' }] },
        tasks: [{ id: 'new' }, { id: 'use', projectId: api, after: ['new'] }],
      },
    });
    expect(await press(card.id)).toMatchObject({ decision: 'started', startError: null });
    const all = h.t.db.select().from(tickets).all();
    expect(all.map((x) => x.projectId)).toContain(api);
    expect((await groups())[0]!.projects).toHaveLength(3);
  });

  it('gives a new project its first task when the model forgot it, and takes the step for its group', async () => {
    await newGroup('Shop', [shop, api]);
    answers({
      new_project: { name: 'Shop db', description: 'Keeps what was sold.' },
      actions: [{ do: 'add_to_group', name: 'Shop', project: 'shop-web, shop-db' }],
    });
    expect(await say({ projectId: shop }, 'Make a db and add it to the group')).toMatchObject({
      refused: null,
      proposal: {
        kind: 'tasks',
        newProject: { name: 'Shop db', group: { name: 'Shop' } },
        tasks: [{ title: 'Shop db', body: 'Keeps what was sold.' }],
      },
    });
  });

  it('asks once more before it takes a group that the person did not name', async () => {
    await newGroup('Shop', [shop, api]);
    answers({ ...tavla, new_group: { ...tavla.new_group, name: 'Shop' } });
    await say({}, 'Write a tavla app');
    expect(asked()).toContain('It chose a group that was not named.');
    await say({}, 'Write a tavla app in the group shop');
    expect(asked()).not.toContain('It chose a group that was not named.');
  });

  it('makes no card when a project has no task, and asks once more how they talk to each other', async () => {
    answers({ ...tavla, tasks: [work('Tavla Web')] });
    expect(await say({})).toMatchObject({
      proposal: null,
      refused: 'Every new project starts with a task of its own.',
    });
    answers({ ...tavla, new_group: { ...tavla.new_group, contract: '' } });
    // The second time it does without: the backend writes down what it offers, and the frontend waits for it.
    expect(await say({})).toMatchObject({ refused: null, proposal: { kind: 'group_tasks' } });
    expect(asked()).toContain('It did not say how the new projects talk to each other.');
    expect(await groups()).toEqual([]);
  });
});

it('leaves talk about the project where it is when a new one is made from its chat', async () => {
  answers({ reply: 'Use `curl http://192.168.1.2/api`.' });
  await say({ projectId: shop }, 'How do I try it with curl?');
  answers({ reply: 'Should it show a history too?' });
  await say({ projectId: shop }, 'I want a frontend for it');
  answers({
    new_project: { name: 'Shop app', description: 'The pages.' },
    tasks: [task('new', { id: 'first' })],
  });
  const card = await say({ projectId: shop }, 'Yes');
  const { projectId } = await press(card.id);
  expect((await chat({ projectId: projectId! })).map((m) => m.text)).toEqual([
    'I want a frontend for it',
    'Should it show a history too?',
    'Yes',
    'Fine.',
  ]);
  expect((await chat({ projectId: shop })).map((m) => m.text).slice(0, 2)).toEqual([
    'How do I try it with curl?',
    'Use `curl http://192.168.1.2/api`.',
  ]);
});
