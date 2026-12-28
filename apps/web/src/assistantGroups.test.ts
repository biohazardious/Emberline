// @vitest-environment happy-dom
import type { AssistantMessage, AssistantView, Project, ProjectGroup } from '@emberline/protocol';
import { createElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { api } from './api';
import type * as ApiModule from './api';
import { Assistant } from './components/assistant/Assistant';
import { apiRoutes, cleanup, click, getButton, renderDom, waitFor } from './domRender';

vi.mock('./api', async (original) => ({ ...(await original<typeof ApiModule>()), api: vi.fn() }));

const CHAT = 'GET /api/assistant/messages?groupId=g1';
const START = 'POST /api/assistant/messages/2/start';
const view: Partial<AssistantView> = {
  enabled: true,
  mode: 'plan',
  latest: null,
  ready: ['claude'],
  localModels: [],
};
const settingsOf = (patch: object = {}) => ({
  merges: true,
  pushes: false,
  pushTo: null,
  deployTo: null,
  ...patch,
});
const card = (patch: Partial<AssistantMessage> = {}): AssistantMessage => ({
  id: 2,
  projectId: null,
  groupId: 'g1',
  role: 'assistant',
  state: 'answered',
  text: 'I can do that.',
  files: [],
  by: 'Haiku',
  unseen: [],
  given: [],
  proposal: {
    kind: 'group_tasks',
    groupId: 'g1',
    tasks: [
      { id: 'a', projectId: 'p2', kind: 'task', title: 'Add dates', body: '', persona: 'coder', after: [] },
      {
        id: 'b',
        projectId: 'p1',
        kind: 'task',
        title: 'Show dates',
        body: '',
        persona: 'coder',
        after: ['a'],
      },
    ],
  },
  refused: null,
  decision: 'open',
  gone: null,
  aftermath: null,
  aftermaths: { p1: settingsOf(), p2: settingsOf() },
  doneBy: [null, null],
  tickets: [],
  startError: null,
  request: null,
  report: null,
  deployment: null,
  createdAt: '2026-12-24T08:00:00.000Z',
  ...patch,
});
const answer = (routes: Record<string, unknown>) =>
  vi
    .mocked(api)
    .mockImplementation(
      apiRoutes(
        Object.fromEntries(
          Object.entries({ 'GET /api/assistant': view, ...routes }).map(([key, body]) => [key, () => body]),
        ),
      ),
    );
const show = async (location = '/groups/g1') => {
  await renderDom(
    createElement(Assistant, {
      location,
      pageProject: location.startsWith('/projects/') ? 'p1' : null,
      projects: [
        { id: 'p1', name: 'Shop web' },
        { id: 'p2', name: 'Shop api' },
      ] as Project[],
      groups: [
        { id: 'g1', name: 'Shop', projects: [{ projectId: 'p1' }, { projectId: 'p2' }] },
        { id: 'g2', name: 'Empty', projects: [] },
      ] as unknown as ProjectGroup[],
    }),
  );
  await waitFor(() => expect(document.querySelector('.assistant-button')).toBeTruthy());
  await click(document.querySelector('.assistant-button')!);
};
const sent = () => vi.mocked(api).mock.calls.filter(([, method]) => method && method !== 'GET');
const text = () => document.querySelector('.assistant-panel')!.textContent!;
const places = () => [...document.querySelectorAll('.assistant-where')].map((x) => x.textContent);

beforeEach(() => void vi.mocked(api).mockReset());
afterEach(cleanup);

describe('the chat of a group', () => {
  it('opens on the page of the group, and says what one message can do', async () => {
    answer({ [CHAT]: [] });
    await show();
    await waitFor(() => expect(text()).toContain('One message can reach every project of this group'));
    expect(vi.mocked(api).mock.calls.map(([url]) => url)).not.toContain('/api/assistant/messages');
  });

  it('names the project of every step, and starts all with one press', async () => {
    answer({ [CHAT]: [card()], [START]: card({ decision: 'started' }) });
    await show();
    await waitFor(() => expect(places()).toEqual(['Shop api', 'Shop web']));
    await click(getButton('Start'));
    expect(sent()).toEqual([['/api/assistant/messages/2/start', 'POST', {}]]);
  });

  it('leaves each project its own way of merging until the person ticks one for all', async () => {
    const pushTo = { url: 'https://github.com/me/shop.git', branch: 'main' };
    const mixed = card({
      aftermaths: { p1: settingsOf({ deployTo: 'Home' }), p2: settingsOf({ merges: false, pushTo }) },
    });
    answer({ [CHAT]: [mixed], [START]: mixed });
    await show();
    await waitFor(() =>
      expect(text()).toContain(
        'Finished work is merged by itself in Shop web. In Shop api it waits for your review.',
      ),
    );
    expect(text()).toContain('Then ask me to deploy Shop web to Home');
    const [merge, push, deploy] = document.querySelectorAll<HTMLInputElement>('.assistant-yes input');
    expect(merge!.indeterminate).toBe(true);
    await click(getButton('Start'));
    await click(merge!);
    await click(push!);
    await click(deploy!);
    await click(getButton('Start'));
    expect(sent().map(([, , body]) => body)).toEqual([{}, { merge: true, push: true, deployIn: ['p1'] }]);
  });

  it('says which project could not start, beside the ones that did', async () => {
    const made = (id: string, projectId: string) => ({
      id,
      projectId,
      key: 'SHO-1',
      title: 'Dates',
      status: 'ready' as const,
      run: null,
      waitsFor: [],
    });
    answer({
      [CHAT]: [
        card({
          decision: 'started',
          tickets: [made('t1', 'p2'), made('t2', 'p1')] as AssistantMessage['tickets'],
          startError: 'Could not start in Shop api: disk full',
        }),
      ],
    });
    await show();
    await waitFor(() => expect(places()).toEqual(['Shop api', 'Shop web']));
    expect(document.querySelector('.assistant-card [role="alert"]')!.textContent).toContain(
      'Could not start in Shop api: disk full',
    );
  });

  it('names the groups it makes and the one a new project goes into', async () => {
    const both = [
      { id: 'p1', name: 'Shop web' },
      { id: 'p2', name: 'Shop api' },
    ];
    const actions = [
      {
        id: 'create_group' as const,
        state: 'open' as const,
        error: null,
        projectId: null,
        task: null,
        schedule: null,
        fields: {},
        group: { id: null, name: 'Store' },
        projects: both,
      },
    ];
    answer({
      'GET /api/assistant/messages?projectId=p1': [
        card({ projectId: 'p1', groupId: null, proposal: { kind: 'actions', actions } }),
        card({
          id: 3,
          projectId: 'p1',
          groupId: null,
          aftermaths: undefined,
          aftermath: settingsOf(),
          proposal: {
            kind: 'tasks',
            projectId: 'new',
            tasks: [{ id: 'a', kind: 'task', title: 'Build it', body: '', persona: 'coder', after: [] }],
            newProject: {
              name: 'Shop db',
              description: '',
              group: { id: 'g1', name: 'Shop', projects: [], uses: [] },
            },
          },
        }),
      ],
    });
    await show('/projects/p1/tasks');
    await waitFor(() => expect(text()).toContain('New group Store with Shop web, Shop api'));
    expect(text()).toContain('Goes into the group Shop');
  });

  it('shows the address of each app that one card starts, and leads to the chat of the new group', async () => {
    const step = (patch: object) => ({
      state: 'done' as const,
      error: null,
      projectId: null,
      task: null,
      schedule: null,
      fields: {},
      ...patch,
    });
    const app = (port: number) => ({
      status: 'running',
      kind: 'command',
      url: `http://192.168.1.16:${port}`,
      error: null,
      logs: null,
      detectedCommand: null,
    });
    answer({
      'GET /api/assistant/messages?projectId=p1': [
        card({
          projectId: 'p1',
          groupId: null,
          decision: 'started',
          proposal: {
            kind: 'actions',
            actions: [
              step({ id: 'create_group', group: { id: 'g1', name: 'Shop' }, projects: [] }),
              step({ id: 'run_app', projectId: 'p1' }),
              step({ id: 'run_app', projectId: 'p2' }),
            ] as never,
          },
        }),
      ],
      'GET /api/projects/p1/preview?app=1': app(4401),
      'GET /api/projects/p2/preview?app=1': app(4402),
      [CHAT]: [],
    });
    await show('/projects/p1/tasks');
    await waitFor(() => expect(document.querySelectorAll('.assistant-address')).toHaveLength(2));
    expect(text()).toContain('Run Shop web');
    expect(text()).toContain('Run Shop api');
    await click(getButton("Open the group's chat"));
    await waitFor(() => expect(text()).toContain('One message can reach every project'));
  });

  it('shows the new projects of a card, who uses whom and how they talk to each other', async () => {
    const work = (id: string, projectId: string, after: string[] = []) => ({
      id,
      projectId,
      kind: 'task' as const,
      title: `Build ${id}`,
      body: '',
      persona: 'coder' as const,
      after,
    });
    answer({
      [CHAT]: [
        card({
          proposal: {
            kind: 'group_tasks',
            groupId: '',
            newProjects: {
              id: null,
              name: 'Tavla',
              projects: [],
              contract: 'POST /api/games',
              made: [
                { id: 'n1', name: 'Tavla API', description: '', uses: [] },
                { id: 'n2', name: 'Tavla Web', description: '', uses: ['n1'] },
              ],
            },
            tasks: [work('api', 'n1'), work('web', 'n2', ['api'])],
          },
        }),
      ],
    });
    await show('/groups/g1');
    await waitFor(() => expect(text()).toContain('Goes into the new group Tavla'));
    expect(text()).toContain('Tavla Web uses Tavla API');
    expect(text()).toContain('How they talk to each other');
    expect(text()).toContain('After step 1');
  });

  it("goes on in the group's chat with one press", async () => {
    const other = card({ projectId: 'p1', groupId: null, proposal: { kind: 'group_chat', groupId: 'g1' } });
    answer({
      'GET /api/assistant/messages?projectId=p1': [other],
      [CHAT]: [],
      [START]: { ...other, decision: 'started' },
    });
    await show('/projects/p1/tasks');
    await waitFor(() => expect(text()).toContain('This is about other projects of the group Shop too.'));
    await click(getButton('Go on there'));
    await waitFor(() => expect(text()).toContain('One message can reach every project'));
    expect(sent()).toEqual([['/api/assistant/messages/2/start', 'POST', {}]]);
  });
});
