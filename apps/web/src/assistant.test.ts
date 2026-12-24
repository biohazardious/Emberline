// @vitest-environment happy-dom
import type { AssistantMessage, AssistantView, Project } from '@emberline/protocol';
import { createElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { api } from './api';
import type * as ApiModule from './api';
import { Assistant } from './components/assistant/Assistant';
import { AssistantSection } from './components/settings/AssistantSection';
import {
  apiRoutes,
  choices,
  cleanup,
  click,
  getButton,
  queryButton,
  renderDom,
  typeInto,
  waitFor,
} from './domRender';

vi.mock('./api', async (importOriginal) => ({
  ...(await importOriginal<typeof ApiModule>()),
  api: vi.fn(),
}));

const view = (patch: Partial<AssistantView> = {}): AssistantView => ({
  enabled: true,
  route: { agent: 'claude', model: 'haiku' },
  fallback: null,
  dailyTokenLimit: 300_000,
  startWithoutAsking: false,
  ready: ['claude', 'antigravity'],
  today: { messages: 1, tokens: 2_600, estimated: false },
  ...patch,
});
const message = (patch: Partial<AssistantMessage> = {}): AssistantMessage => ({
  id: 2,
  projectId: 'p1',
  role: 'assistant',
  state: 'answered',
  text: 'I can do that.',
  by: 'Haiku',
  proposal: null,
  refused: null,
  decision: null,
  aftermath: null,
  tickets: [],
  startError: null,
  createdAt: '2026-12-24T08:00:00.000Z',
  ...patch,
});
const proposal = message({
  decision: 'open',
  aftermath: { merges: true, startsNext: true, pushes: false },
  proposal: {
    kind: 'tasks',
    projectId: 'p1',
    tasks: [
      { id: 'theme', kind: 'task', title: 'Add a theme', body: 'Colors.', persona: 'coder', after: [] },
      {
        id: 'check',
        kind: 'browser_check',
        title: 'Check the app in the browser',
        body: 'Pick a color.',
        persona: 'qa',
        after: ['theme'],
      },
    ],
  },
});
const CHAT = 'GET /api/assistant/messages?projectId=p1';
const sent = () => vi.mocked(api).mock.calls.filter(([, method]) => method && method !== 'GET');
const show = (location = '/projects/p1/tasks') =>
  renderDom(
    createElement(Assistant, {
      location,
      pageProject: 'p1',
      projects: [
        { id: 'p1', name: 'Shop web' },
        { id: 'p2', name: 'Bank' },
      ] as Project[],
      groups: [],
    }),
  );
const opener = () => document.querySelector('.assistant-button');
const open = async () => {
  await waitFor(() => expect(opener()).toBeTruthy());
  await click(opener()!);
};
const answer = (routes: Record<string, unknown>) =>
  vi
    .mocked(api)
    .mockImplementation(
      apiRoutes(
        Object.fromEntries(
          Object.entries({ 'GET /api/assistant': view(), ...routes }).map(([key, body]) => [key, () => body]),
        ),
      ),
    );

beforeEach(() => {
  vi.mocked(api).mockReset();
});
afterEach(cleanup);

describe('the assistant', () => {
  it('has no button once a person hid it', async () => {
    answer({ 'GET /api/assistant': view({ enabled: false }), [CHAT]: [] });
    await show();
    await waitFor(() => expect(api).toHaveBeenCalledWith('/api/assistant'));
    expect(opener()).toBeNull();
  });

  it('asks before it is turned on', async () => {
    answer({
      'GET /api/assistant': view({ enabled: null, route: null }),
      [CHAT]: [],
      'PATCH /api/assistant': view(),
    });
    await show();
    await open();
    await click(getButton('Turn on'));
    expect(sent()).toEqual([['/api/assistant', 'PATCH', { enabled: true }]]);
    await waitFor(() => expect(document.body.textContent).toContain('What do you want to do?'));
  });

  it('sends what is written about the project of the page', async () => {
    answer({ [CHAT]: [], 'POST /api/assistant/messages': [message({ state: 'thinking', text: '' })] });
    await show();
    await open();
    await waitFor(() => expect(document.querySelector('.assistant-ask textarea')).toBeTruthy());
    await typeInto(document.querySelector<HTMLTextAreaElement>('.assistant-ask textarea')!, 'Add a theme');
    await click(getButton('Send'));
    expect(sent()).toEqual([['/api/assistant/messages', 'POST', { projectId: 'p1', text: 'Add a theme' }]]);
    await waitFor(() => expect(document.body.textContent).toContain('Thinking…'));
    expect(getButton('What next?').disabled).toBe(true);
  });

  it('shows the steps, and starts them with one press', async () => {
    const started = message({
      ...proposal,
      decision: 'started',
      aftermath: null,
      tickets: [{ id: 't1', projectId: 'p1', key: 'SHO-1', title: 'Add a theme' }],
    });
    answer({ [CHAT]: [proposal], 'POST /api/assistant/messages/2/start': started });
    await show();
    await open();
    await waitFor(() => expect(document.body.textContent).toContain('After step 1'));
    expect(document.body.textContent).toContain('Finished work is merged into main when its checks pass.');
    expect(sent()).toEqual([]);
    await click(getButton('Start'));
    expect(sent()).toEqual([['/api/assistant/messages/2/start', 'POST', {}]]);
    await waitFor(() =>
      expect(document.querySelector('.assistant-made a')?.textContent).toBe('SHO-1 Add a theme'),
    );
    expect(queryButton('Start')).toBeNull();
  });

  it("starts what the person kept, in the person's words", async () => {
    answer({ [CHAT]: [proposal], 'POST /api/assistant/messages/2/start': proposal });
    await show();
    await open();
    await waitFor(() => expect(queryButton('Edit')).toBeTruthy());
    await click(getButton('Edit'));
    await typeInto(document.querySelector<HTMLInputElement>('.assistant-card input')!, 'Add two themes');
    await click(
      [...document.querySelectorAll('.assistant-card button')].filter(
        (b) => b.textContent === 'Leave out',
      )[1]!,
    );
    await click(getButton('Start'));
    expect(sent()).toEqual([
      [
        '/api/assistant/messages/2/start',
        'POST',
        { tasks: [{ id: 'theme', title: 'Add two themes', body: 'Colors.' }] },
      ],
    ]);
  });

  it('says why there is no answer and why a proposal was left out', async () => {
    answer({
      [CHAT]: [
        message({ id: 1, refused: 'It named a persona that does not exist.' }),
        message({ state: 'failed', text: 'No answer came: claude took too long.' }),
      ],
      'POST /api/assistant/messages/2/retry': message({ state: 'thinking', text: '' }),
    });
    await show();
    await open();
    await waitFor(() => expect(document.body.textContent).toContain('claude took too long'));
    expect(document.body.textContent).toContain('left out what it proposed: It named a persona');
    await click(getButton('Try again'));
    await waitFor(() => expect(document.body.textContent).toContain('Thinking…'));
  });

  it('is a row of the sidebar where the page needs its lower edge', async () => {
    const side = document.createElement('div');
    side.id = 'assistant-side';
    document.body.append(side);
    answer({ [CHAT]: [] });
    await show('/runs/r1');
    await waitFor(() => expect(side.querySelector('button')?.textContent).toBe('Assistant'));
    expect(opener()).toBeNull();
    side.remove();
  });
});

describe('its settings', () => {
  it('offer only the agents that can answer, and save a change at once', async () => {
    answer({ 'PATCH /api/assistant': view({ startWithoutAsking: true }) });
    await renderDom(createElement(AssistantSection));
    await waitFor(() => expect(document.body.textContent).toContain('Used today: 2.6K'));
    const [agent] = document.querySelectorAll<HTMLButtonElement>('.settings-pair button');
    expect((await choices(agent!)).map((x) => x.value)).toEqual(['claude', 'antigravity']);
    await click(document.querySelector('[aria-label="Start without asking"]')!);
    expect(sent()).toEqual([['/api/assistant', 'PATCH', { startWithoutAsking: true }]]);
  });

  it("offer Antigravity's own default and its models", async () => {
    answer({ 'GET /api/assistant': view({ route: { agent: 'antigravity', model: 'auto' } }) });
    await renderDom(createElement(AssistantSection));
    await waitFor(() => expect(document.querySelectorAll('.settings-pair button')[1]).toBeTruthy());
    const model = document.querySelectorAll<HTMLButtonElement>('.settings-pair button')[1]!;
    expect(model.textContent).toBe('Automatic');
    expect((await choices(model)).length).toBeGreaterThan(1);
  });
});
