import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import type { AgentFileRejected, ProjectRoadmapState, Run, Ticket } from '@emberline/protocol';
import { eq } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { runs } from './db/schema.js';
import { authHeaders, createTestApp, setupAndLogin, type TestApp } from './test-utils.js';

let t: TestApp;
let cookie: string;

beforeEach(async () => {
  t = await createTestApp();
  cookie = await setupAndLogin(t.app);
});

afterEach(async () => {
  await t.close();
});

const api = (method: 'GET' | 'POST' | 'PATCH' | 'DELETE', url: string, payload?: object) =>
  t.app.inject({ method, url, payload, headers: authHeaders(cookie) });

async function createProject(): Promise<{ id: string; path: string }> {
  return (await api('POST', '/api/projects', { name: 'Roadmap App' })).json().project;
}

const createTask = async (projectId: string, title: string): Promise<Ticket> =>
  (await api('POST', `/api/projects/${projectId}/tickets`, { title })).json();

const planOf = async (projectId: string): Promise<ProjectRoadmapState> =>
  (await api('GET', `/api/projects/${projectId}/roadmap`)).json();

const itemTitles = (state: ProjectRoadmapState) =>
  state.milestones.flatMap((m) => m.items.map((i) => i.title));

describe('roadmap.json', () => {
  it('keeps every item when edits arrive concurrently', async () => {
    const project = await createProject();
    const titles = Array.from({ length: 12 }, (_, i) => `Concurrent item ${i}`);
    const responses = await Promise.all([
      ...titles.map((title) => api('POST', `/api/projects/${project.id}/roadmap/items`, { title })),
      api('GET', `/api/projects/${project.id}/roadmap`),
      api('GET', `/api/projects/${project.id}/roadmap`),
    ]);
    for (const res of responses) expect(res.statusCode).toBeLessThan(300);

    const state: ProjectRoadmapState = (await api('GET', `/api/projects/${project.id}/roadmap`)).json();
    expect(itemTitles(state)).toEqual(expect.arrayContaining(titles));
    expect(readdirSync(path.join(project.path, '.emberline')).some((f) => f.endsWith('.tmp'))).toBe(false);
  });

  it('backs up an unreadable roadmap.json instead of silently replacing it', async () => {
    const project = await createProject();
    const file = path.join(project.path, '.emberline', 'roadmap.json');
    await api('GET', `/api/projects/${project.id}/roadmap`);
    expect(existsSync(file)).toBe(true);
    writeFileSync(file, '{"milestones": [ truncated');

    const res = await api('GET', `/api/projects/${project.id}/roadmap`);
    expect(res.statusCode).toBe(200);
    const backups = readdirSync(path.dirname(file)).filter((f) => f.startsWith('roadmap.json.corrupt-'));
    expect(backups).toHaveLength(1);
  });

  it('serves an item an older core wrote for Gemini CLI on the persona route instead', async () => {
    const project = await createProject();
    const file = path.join(project.path, '.emberline', 'roadmap.json');
    await api('GET', `/api/projects/${project.id}/roadmap`);
    const stored = JSON.parse(readFileSync(file, 'utf8')) as {
      milestones: { items: Record<string, unknown>[] }[];
    };
    const items: Record<string, unknown>[] = [];
    stored.milestones.push({
      id: 'ms-x',
      code: 'M1',
      title: 'Shop',
      description: '',
      status: 'planned',
      items,
    } as never);
    items.push({
      id: 'item-gemini',
      milestoneId: 'x',
      title: 'Old Gemini item',
      description: 'x',
      category: 'feature',
      persona: 'coder',
      preferredAgent: 'gemini',
      preferredModel: 'gemini-pro',
      priority: 2,
      status: 'planned',
      ticketId: null,
      ticketKey: null,
      createdAt: new Date().toISOString(),
    });
    writeFileSync(file, JSON.stringify(stored));

    const res = await api('GET', `/api/projects/${project.id}/roadmap`);
    expect(res.statusCode).toBe(200);
    const item = (res.json() as ProjectRoadmapState).milestones
      .flatMap((m) => m.items)
      .find((i) => i.id === 'item-gemini');
    expect(item).toMatchObject({ preferredAgent: 'claude', preferredModel: 'opus' });
  });

  it('re-creates the ticket of a dispatched item when it was deleted from the board', async () => {
    const project = await createProject();
    const added: ProjectRoadmapState = (
      await api('POST', `/api/projects/${project.id}/roadmap/items`, { title: 'Ship the thing' })
    ).json();
    const item = added.milestones.flatMap((m) => m.items).find((i) => i.title === 'Ship the thing')!;
    const dispatch = () =>
      api('POST', `/api/projects/${project.id}/roadmap/dispatch`, { itemIds: [item.id], autoStart: false });

    const first = await dispatch();
    expect(first.statusCode).toBe(200);
    const ticketId = first.json().createdTickets[0].id as string;
    expect((await api('DELETE', `/api/tickets/${ticketId}`)).statusCode).toBeLessThan(300);

    const second = await dispatch();
    expect(second.statusCode).toBe(200);
    expect(second.json().createdTickets).toHaveLength(1);
    expect(second.json().createdTickets[0].id).not.toBe(ticketId);
  });
});

describe('starting one thing of the plan', () => {
  it('starts that one alone, and leaves the switch for ready tasks as it is', async () => {
    const project = await createProject();
    const other = (
      await api('POST', `/api/projects/${project.id}/tickets`, { title: 'Other', status: 'ready' })
    ).json() as { id: string };
    const added: ProjectRoadmapState = (
      await api('POST', `/api/projects/${project.id}/roadmap/items`, { title: 'Ship the thing' })
    ).json();
    const item = added.milestones.flatMap((m) => m.items).find((i) => i.title === 'Ship the thing')!;
    const start = vi
      .spyOn(t.tickets, 'start')
      .mockImplementation((id) => Promise.resolve({ ticket: t.tickets.get(id), run: {} as Run }));
    const res = await api('POST', `/api/projects/${project.id}/roadmap/dispatch`, {
      itemIds: [item.id],
      autoStart: true,
    });
    expect(res.statusCode, res.body).toBe(200);
    const begun = start.mock.calls.map(([id]) => id);
    expect(begun).toContain(res.json().createdTickets[0].id);
    expect(begun).not.toContain(other.id);
    expect(t.tickets.autoStart(project.id).enabled).toBe(false);
  });
});

describe('a plan without ready-made milestones', () => {
  const read = async (id: string) =>
    (await api('GET', `/api/projects/${id}/roadmap`)).json() as ProjectRoadmapState;
  const outline = (state: ProjectRoadmapState) =>
    state.milestones.map((m) => [m.title, ...m.items.map((i) => i.title)]);
  const add = (id: string, what: 'items' | 'milestones', title: string) =>
    api('POST', `/api/projects/${id}/roadmap/${what}`, { title });

  it('starts empty, and keeps tasks apart until there is a milestone', async () => {
    const project = await createProject();
    expect((await read(project.id)).milestones).toEqual([]);

    await add(project.id, 'items', 'Print larger numbers');
    expect(outline(await read(project.id))).toEqual([['Tasks without a milestone', 'Print larger numbers']]);

    await add(project.id, 'milestones', 'Open the shop');
    await add(project.id, 'items', 'Take card payments');
    const ticket = await api('POST', `/api/projects/${project.id}/tickets`, { title: 'Show opening hours' });
    expect(ticket.statusCode).toBeLessThan(300);
    const state = await read(project.id);
    expect(outline(state)).toEqual([
      ['Open the shop', 'Take card payments', 'Show opening hours'],
      ['Tasks without a milestone', 'Print larger numbers'],
    ]);

    // The last milestone can go; its tasks stay.
    const shop = state.milestones[0]!;
    const removed = await api('DELETE', `/api/projects/${project.id}/roadmap/milestones/${shop.id}`);
    expect(removed.statusCode).toBe(200);
    expect(outline(await read(project.id))).toEqual([
      ['Tasks without a milestone', 'Print larger numbers', 'Take card payments', 'Show opening hours'],
    ]);
  });

  it('reads the checklists of PROJECT.md under their headings, without the ones of the template', async () => {
    const project = await createProject();
    writeFileSync(
      path.join(project.path, 'PROJECT.md'),
      [
        '## 6. Milestones & Delivery Checklist',
        '- [ ] **M1 — Foundation & Architecture:** Core repository skeleton, build pipeline, and domain contracts.',
        '## 7. Winter sale',
        '- [x] Mark the reduced prices',
        '- [ ] Count down to the last day',
      ].join('\n'),
    );
    const state = await read(project.id);
    expect(outline(state)).toEqual([
      ['Winter sale', 'Mark the reduced prices', 'Count down to the last day'],
    ]);
  });

  it('takes a long item of a checklist once, however often the plan is made', async () => {
    const project = await createProject();
    const long = (n: number) => `Show the opening hours ${'of every shop '.repeat(10)}`.slice(0, n - 1) + '!';
    writeFileSync(
      path.join(project.path, 'PROJECT.md'),
      ['## Shops', `- [ ] ${long(105)}`, `- [ ] ${long(130)}`].join('\n'),
    );
    for (let i = 0; i < 2; i++)
      await api('POST', `/api/projects/${project.id}/roadmap/auto-generate`, { mode: 'instant' });
    const titles = itemTitles(await read(project.id)).filter((title) => title.startsWith('Show the'));
    expect(titles).toEqual([long(105), long(130).slice(0, 110).trim()]);
  });

  it('does not bring back an idea the person dismissed or made a task of', async () => {
    const project = await createProject();
    await read(project.id);
    const write = (...titles: string[]) =>
      writeFileSync(
        path.join(project.path, '.emberline', 'brainstorm-suggestions.json'),
        JSON.stringify({ suggestions: titles.map((title) => ({ title })) }),
      );
    write('Gift cards', 'Loyalty points', 'Opening hours');
    const ideas = (await read(project.id)).suggestions;
    const id = (title: string) => ideas.find((s) => s.title === title)!.id;
    await api('DELETE', `/api/projects/${project.id}/roadmap/items/${id('Gift cards')}`);
    await api('POST', `/api/projects/${project.id}/roadmap/dispatch`, {
      suggestionIds: [id('Loyalty points')],
      autoStart: false,
    });
    write('gift cards', 'Loyalty points', 'Opening hours', 'Table booking');
    expect((await read(project.id)).suggestions.map((s) => s.title).sort()).toEqual([
      'Opening hours',
      'Table booking',
    ]);
  });

  it('gives a task the agent of its new persona, unless a person chose one', async () => {
    const project = await createProject();
    const routes = {
      coder: [{ agent: 'claude', model: 'opus', credential: 'login' }],
      ui_ux: [{ agent: 'codex', model: 'auto', credential: 'login' }],
    };
    const before = (await api('GET', '/api/factory/settings')).json();
    await api('PATCH', '/api/factory/settings', {
      enabledProviders: ['claude', 'codex'],
      personaRoutes: { ...before.personaRoutes, ...routes },
    });
    const items = `/api/projects/${project.id}/roadmap/items`;
    const item = (await api('POST', items, { title: 'Ana sayfa' })).json().milestones[0].items[0];
    expect(item).toMatchObject({ persona: 'coder', preferredAgent: 'claude' });
    const change = async (patch: object) =>
      (await api('PATCH', `${items}/${item.id}`, patch)).json().milestones[0].items[0];
    expect(await change({ persona: 'ui_ux' })).toMatchObject({ persona: 'ui_ux', preferredAgent: 'codex' });
    await change({ preferredAgent: 'codex' });
    expect(await change({ persona: 'coder' })).toMatchObject({ persona: 'coder', preferredAgent: 'codex' });
  });

  it('drops the empty ready-made milestones of an older version and leaves the used ones', async () => {
    const project = await createProject();
    await read(project.id);
    const file = path.join(project.path, '.emberline', 'roadmap.json');
    const ready = (id: string, title: string, items: object[] = []) => ({
      id,
      code: id.slice(3).toUpperCase(),
      title,
      description: '',
      status: 'planned',
      items,
    });
    const item = {
      ...(await api('POST', `/api/projects/${project.id}/roadmap/items`, { title: 'Old task' })).json(),
    }.milestones[0].items[0];
    writeFileSync(
      file,
      JSON.stringify({
        milestones: [
          ready('ms-m1', 'An older name — Architecture, Data Schema & Core Setup'),
          ready('ms-m2', 'Core Domain Logic, Services & Primary Workflows', [item]),
          ready('ms-m3', 'Interactive UI/UX, Views & Responsive Polish'),
          { ...ready('ms-m5', 'My own'), id: 'ms-12345678' },
        ],
        suggestions: [],
        updatedAt: '',
      }),
    );
    await add(project.id, 'items', 'New task');
    expect(outline(await read(project.id))).toEqual([
      ['Core Domain Logic, Services & Primary Workflows', 'Old task'],
      ['My own', 'New task'],
    ]);
  });

  it('writes a plan beside the milestones of the person, not over them', async () => {
    const project = await createProject();
    await add(project.id, 'milestones', 'Open the shop');
    writeFileSync(
      path.join(project.path, '.emberline', 'roadmap-generated.json'),
      JSON.stringify({
        milestones: [
          { code: 'M1', title: 'Bookings', items: [{ title: 'Calendar', description: 'Slots.' }] },
        ],
      }),
    );
    expect(outline(await read(project.id))).toEqual([['Open the shop'], ['Bookings', 'Calendar']]);

    const res = await api('POST', `/api/projects/${project.id}/roadmap/auto-generate`, { mode: 'instant' });
    expect(res.statusCode).toBe(200);
    const state = await read(project.id);
    expect(outline(state).slice(0, 2)).toEqual([['Open the shop'], ['Bookings', 'Calendar']]);
    expect(new Set(state.milestones.map((m) => m.code)).size).toBe(state.milestones.length);
  });
});

describe('the order of the plan', () => {
  const PLAN = {
    milestones: [
      {
        code: 'M7',
        title: 'Shop',
        items: [
          { ref: 'pay', dependsOn: ['Cart', 'nowhere'], title: 'Pay' },
          { ref: 'cart', dependsOn: ['pay'], title: 'Cart' },
          { title: 'Imprint' },
        ],
      },
    ],
  };

  async function planned() {
    const project = await createProject();
    await planOf(project.id);
    mkdirSync(path.join(project.path, '.emberline'), { recursive: true });
    writeFileSync(path.join(project.path, '.emberline/roadmap-generated.json'), JSON.stringify(PLAN));
    const items = (await planOf(project.id)).milestones.flatMap((m) => m.items);
    const item = (title: string) => items.find((i) => i.title === title)!;
    const dispatch = async (...titles: string[]): Promise<Ticket[]> => {
      const res = await api('POST', `/api/projects/${project.id}/roadmap/dispatch`, {
        itemIds: titles.map((title) => item(title).id),
        autoStart: false,
      });
      expect(res.statusCode, res.body).toBe(200);
      return res.json().createdTickets;
    };
    return { project, item, dispatch };
  }

  it('is read from the file of the agent, without a circle or what is not there', async () => {
    const { item } = await planned();
    expect(item('Pay').dependsOn).toEqual([item('Cart').id]);
    expect(item('Cart').dependsOn).toEqual([]);
    expect(item('Imprint').dependsOn).toBeUndefined();
  });

  it('goes to the tasks made together', async () => {
    const { dispatch } = await planned();
    const made = await dispatch('Pay', 'Cart', 'Imprint');
    const task = (title: string) => t.tickets.get(made.find((one) => one.title === title)!.id);
    expect(task('Pay').dependsOn).toEqual([task('Cart').id]);
    expect(task('Cart').dependsOn).toEqual([]);
    expect(task('Imprint').dependsOn).toEqual([]);
  });

  it('goes to a task that was made before the one it needs, and keeps what a person took off', async () => {
    const { dispatch } = await planned();
    const [pay] = await dispatch('Pay');
    const [cart] = await dispatch('Cart');
    expect(t.tickets.get(pay!.id).dependsOn).toEqual([cart!.id]);
    t.tickets.update(pay!.id, { dependsOn: [] });
    await dispatch('Imprint');
    expect(t.tickets.get(pay!.id).dependsOn).toEqual([]);
  });

  it('is changed by a person, never into a circle', async () => {
    const { project, item } = await planned();
    const change = async (title: string, needs: string[]) => {
      const res = await api('PATCH', `/api/projects/${project.id}/roadmap/items/${item(title).id}`, {
        dependsOn: needs.map((need) => item(need).id),
      });
      expect(res.statusCode, res.body).toBe(200);
      const all = (res.json() as ProjectRoadmapState).milestones.flatMap((m) => m.items);
      return all.find((i) => i.title === title)!.dependsOn;
    };
    expect(await change('Imprint', ['Pay'])).toEqual([item('Pay').id]);
    expect(await change('Cart', ['Imprint'])).toEqual([]);
    await api('DELETE', `/api/projects/${project.id}/roadmap/items/${item('Pay').id}`);
    const left = (await planOf(project.id)).milestones.flatMap((m) => m.items);
    expect(left.find((i) => i.title === 'Imprint')!.dependsOn).toEqual([]);
  });
});

describe('a new task that waits for another', () => {
  const make = (projectId: string, body: object) =>
    api('POST', `/api/projects/${projectId}/tasks`, { prompt: 'Add the basket', ...body });

  it('has the priority, and starts by itself after the other one', async () => {
    const project = await createProject();
    const first = await createTask(project.id, 'Database');
    const start = vi.spyOn(t.tickets, 'start');
    const res = await make(project.id, { priority: 3, dependsOn: [first.id], start: true });
    expect(res.statusCode, res.body).toBeLessThan(300);
    const { ticket, run, startError } = res.json();
    expect({ run, startError }).toEqual({ run: null, startError: null });
    expect(ticket).toMatchObject({ status: 'ready', priority: 3, dependsOn: [first.id] });
    expect(t.tickets.waitingToStart(project.id)).toEqual([ticket.id]);
    expect(start).not.toHaveBeenCalled();
  });

  it('is not kept when the other one is not there', async () => {
    const project = await createProject();
    const res = await make(project.id, { dependsOn: ['gone'] });
    expect(res.statusCode).toBe(400);
    expect(t.tickets.list(project.id)).toEqual([]);
  });
});

describe('roadmap-generated.json from an agent', () => {
  const GENERATED = '.emberline/roadmap-generated.json';
  const REJECTED = '.emberline/roadmap-generated.rejected.json';

  async function readWith(content: string) {
    const project = await createProject();
    await api('GET', `/api/projects/${project.id}/roadmap`);
    const notices: AgentFileRejected[] = [];
    t.tickets.on('notice', (n) => n.kind === 'agent_file_rejected' && notices.push(n));
    mkdirSync(path.join(project.path, '.emberline'), { recursive: true });
    writeFileSync(path.join(project.path, GENERATED), content);
    const res = await api('GET', `/api/projects/${project.id}/roadmap`);
    expect(res.statusCode).toBe(200);
    return { project, state: res.json() as ProjectRoadmapState, notices };
  }

  const plan = (item: object) =>
    JSON.stringify({
      visionSummary: 'A booking studio.',
      milestones: [{ code: 'M7', title: 'Bookings', items: [item] }],
    });

  it('merges a valid plan and consumes the file', async () => {
    const { project, state, notices } = await readWith(
      plan({ title: 'Booking calendar', description: 'Pick a slot.', persona: 'ui_ux', priority: 1 }),
    );
    expect(state.visionSummary).toBe('A booking studio.');
    const ms = state.milestones.find((m) => m.code === 'M7')!;
    expect(ms.title).toBe('Bookings');
    expect(ms.items).toEqual([
      expect.objectContaining({
        title: 'Booking calendar',
        description: 'Pick a slot.',
        persona: 'ui_ux',
        priority: 1,
      }),
    ]);
    expect(notices).toEqual([]);
    expect(existsSync(path.join(project.path, GENERATED))).toBe(false);
    expect(existsSync(path.join(project.path, REJECTED))).toBe(false);
  });

  it('keeps malformed JSON as rejected and says why', async () => {
    const content = '{"milestones": [ truncated';
    const { project, state, notices } = await readWith(content);
    expect(itemTitles(state)).not.toContain('truncated');
    expect(notices).toHaveLength(1);
    expect(notices[0]).toMatchObject({
      kind: 'agent_file_rejected',
      projectId: project.id,
      file: GENERATED,
      rejectedAs: REJECTED,
    });
    expect(notices[0]!.issue).toMatch(/^invalid JSON: /);
    expect(existsSync(path.join(project.path, GENERATED))).toBe(false);
    expect(readFileSync(path.join(project.path, REJECTED), 'utf8')).toBe(content);
  });

  it('rejects an unknown persona, naming the item it is on', async () => {
    const { project, state, notices } = await readWith(plan({ title: 'Design pass', persona: 'designer' }));
    expect(itemTitles(state)).not.toContain('Design pass');
    expect(state.milestones.some((m) => m.code === 'M7')).toBe(false);
    expect(notices).toHaveLength(1);
    expect(notices[0]!.issue).toMatch(/^milestones\.0\.items\.0\.persona: /);
    expect(existsSync(path.join(project.path, REJECTED))).toBe(true);
  });

  it('rejects a description longer than a roadmap item may be', async () => {
    const { state, notices } = await readWith(plan({ title: 'Huge', description: 'x'.repeat(10_001) }));
    expect(itemTitles(state)).not.toContain('Huge');
    expect(notices).toHaveLength(1);
    expect(notices[0]!.issue).toMatch(/^milestones\.0\.items\.0\.description: /);
  });

  it('a rejected file is read once: the next read neither notices nor merges it again', async () => {
    const { project, notices } = await readWith(plan({ title: 'Bad', persona: 'designer' }));
    await api('GET', `/api/projects/${project.id}/roadmap`);
    expect(notices).toHaveLength(1);
  });
});

describe('changing the plan by hand', () => {
  const plan = async (project: { id: string }) =>
    (await api('GET', `/api/projects/${project.id}/roadmap`)).json() as ProjectRoadmapState;

  it('renames a milestone, and keeps that name when the plan is written again', async () => {
    const project = await createProject();
    const root = `/api/projects/${project.id}/roadmap`;
    await api('POST', `${root}/milestones`, { title: 'Open the shop' });
    await api('POST', `${root}/items`, { title: 'Take card payments' });
    const [shop] = (await plan(project)).milestones;
    const renamed = await api('PATCH', `${root}/milestones/${shop!.id}`, { title: '  Sell online ' });
    expect(renamed.statusCode, renamed.body).toBe(200);
    expect(renamed.json().milestones[0]).toMatchObject({ id: shop!.id, title: 'Sell online' });
    expect(renamed.json().milestones[0].items).toHaveLength(1);
    await api('POST', `${root}/auto-generate`, { mode: 'instant' });
    expect((await plan(project)).milestones.map((m) => m.title)).toContain('Sell online');
    expect((await api('PATCH', `${root}/milestones/${shop!.id}`, { title: ' ' })).statusCode).toBe(400);
    expect((await api('PATCH', `${root}/milestones/gone`, { title: 'X' })).statusCode).toBe(404);
    expect((await api('PATCH', `${root}/milestones/ms-other`, { title: 'X' })).statusCode).toBe(404);
  });

  it('moves a task to another milestone with its new text, or changes nothing when that one is gone', async () => {
    const project = await createProject();
    const root = `/api/projects/${project.id}/roadmap`;
    for (const title of ['First', 'Second']) await api('POST', `${root}/milestones`, { title });
    await api('POST', `${root}/items`, { title: 'Take card payments' });
    const before = await plan(project);
    const item = before.milestones.flatMap((m) => m.items)[0]!;
    const to = before.milestones.find((m) => m.id !== item.milestoneId)!;
    const change = (body: object) => api('PATCH', `${root}/items/${item.id}`, body);
    expect((await change({ title: 'Lost', milestoneId: 'gone' })).statusCode).toBe(404);
    expect((await plan(project)).milestones.flatMap((m) => m.items)[0]!.title).toBe('Take card payments');
    const res = await change({ title: 'Take cards', description: 'And cash.', milestoneId: to.id });
    const moved = (res.json() as ProjectRoadmapState).milestones.find((m) => m.id === to.id)!.items;
    expect(moved).toMatchObject([{ id: item.id, title: 'Take cards', description: 'And cash.' }]);
  });

  it('marks a task done without merging its work only when asked to', async () => {
    const project = await createProject();
    const task = await createTask(project.id, 'Checkout');
    const item = async () =>
      (await planOf(project.id)).milestones.flatMap((m) => m.items).find((i) => i.title === 'Checkout')!;
    const url = `/api/projects/${project.id}/roadmap/items/${(await item()).id}`;
    const setRun = (state: string) =>
      t.db.update(runs).set({ state, stateChangedAt: new Date() }).where(eq(runs.id, 'work')).run();
    t.db
      .insert(runs)
      .values({
        id: 'work',
        projectId: project.id,
        ticketId: task.id,
        agent: 'claude',
        state: 'working',
        worktreePath: path.join(t.dir, 'wt-work'),
        branch: 'emberline/work',
        hookTokenHash: 'h',
        stateChangedAt: new Date(),
        createdAt: new Date(),
      })
      .run();

    const busy = await api('PATCH', url, { status: 'done', withoutMerging: true });
    expect([busy.statusCode, busy.json().error]).toEqual([409, 'run_active']);
    setRun('done');
    const refused = await api('PATCH', url, { status: 'done' });
    expect([refused.statusCode, refused.json().error]).toEqual([409, 'merge_required']);
    expect(t.tickets.get(task.id).status).not.toBe('done');
    expect((await item()).status).not.toBe('done');

    expect((await api('PATCH', url, { status: 'done', withoutMerging: true })).statusCode).toBe(200);
    expect(t.tickets.get(task.id).status).toBe('done');
    expect((await item()).status).toBe('done');
  });

  it('keeps a task of the board out of the plan once it was removed from it', async () => {
    const project = await createProject();
    const task = await createTask(project.id, 'Checkout');
    await createTask(project.id, 'Search');
    const item = (await planOf(project.id)).milestones
      .flatMap((m) => m.items)
      .find((i) => i.title === 'Checkout')!;
    await api('DELETE', `/api/projects/${project.id}/roadmap/items/${item.id}`);
    expect(itemTitles(await planOf(project.id))).toEqual(['Search']);
    expect(t.tickets.find(task.id)).toBeDefined();
  });

  it('suggests ideas without removing the ones that are there', async () => {
    const project = await createProject();
    mkdirSync(path.join(project.path, '.emberline'), { recursive: true });
    const titles = Array.from({ length: 9 }, (_, i) => `Idea of an agent ${i}`);
    writeFileSync(
      path.join(project.path, '.emberline', 'brainstorm-suggestions.json'),
      JSON.stringify({
        suggestions: titles.map((title) => ({ title, persona: 'ui_ux', rationale: 'Why.' })),
      }),
    );
    expect((await plan(project)).suggestions).toHaveLength(9);
    const res = await api('POST', `/api/projects/${project.id}/roadmap/brainstorm`, {
      mode: 'instant',
      focus: 'dark mode',
    });
    const now = (res.json().roadmap as ProjectRoadmapState).suggestions.map((s) => s.title);
    expect(now).toEqual(expect.arrayContaining(titles));
    expect(now.length).toBeGreaterThan(9);
  });
});

describe('brainstorm-suggestions.json from an agent', () => {
  it('rejects an unknown persona and keeps the file', async () => {
    const project = await createProject();
    await api('GET', `/api/projects/${project.id}/roadmap`);
    const notices: AgentFileRejected[] = [];
    t.tickets.on('notice', (n) => n.kind === 'agent_file_rejected' && notices.push(n));
    writeFileSync(
      path.join(project.path, '.emberline', 'brainstorm-suggestions.json'),
      JSON.stringify({ suggestions: [{ title: 'Dark mode', persona: 'designer' }] }),
    );
    const state: ProjectRoadmapState = (await api('GET', `/api/projects/${project.id}/roadmap`)).json();
    expect(state.suggestions.map((s) => s.title)).not.toContain('Dark mode');
    expect(notices.map((n) => [n.file, n.rejectedAs])).toEqual([
      ['.emberline/brainstorm-suggestions.json', '.emberline/brainstorm-suggestions.rejected.json'],
    ]);
    expect(notices[0]!.issue).toMatch(/^suggestions\.0\.persona: /);
  });

  it('adds valid suggestions', async () => {
    const project = await createProject();
    await api('GET', `/api/projects/${project.id}/roadmap`);
    writeFileSync(
      path.join(project.path, '.emberline', 'brainstorm-suggestions.json'),
      JSON.stringify({ suggestions: [{ title: 'Dark mode', persona: 'ui_ux', rationale: 'Night use.' }] }),
    );
    const state: ProjectRoadmapState = (await api('GET', `/api/projects/${project.id}/roadmap`)).json();
    expect(state.suggestions.find((s) => s.title === 'Dark mode')).toMatchObject({
      persona: 'ui_ux',
      rationale: 'Night use.',
    });
  });
});
