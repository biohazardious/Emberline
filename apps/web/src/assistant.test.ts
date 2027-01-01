// @vitest-environment happy-dom
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  type AssistantMessage,
  type AssistantView,
  type Project,
  setModelCatalog,
} from '@emberline/protocol';
import { act, createElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import { api } from './api';
import type * as ApiModule from './api';
import { findInChat, plainText } from './chatSearch';
import { copyText } from './clipboard';
import { Assistant } from './components/assistant/Assistant';
import { panelBeside, placeOf, snap } from './components/assistant/movable';
import { AssistantSection } from './components/settings/AssistantSection';
import { forgetAllKept } from './hooks/useKept';
import {
  apiRoutes,
  choices,
  choose,
  cleanup,
  click,
  getButton,
  pickFiles,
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
  fallbacks: [],
  latest: null,
  dailyTokenLimit: 300_000,
  mode: 'plan',
  ready: ['claude', 'antigravity'],
  localModels: [],
  today: { messages: 1, tokens: 2_600, estimated: false },
  ...patch,
});
const local = { rank: 3, tier: 'medium', description: '', source: 'local' };
const message = (patch: Partial<AssistantMessage> = {}): AssistantMessage => ({
  id: 2,
  projectId: 'p1',
  groupId: null,
  role: 'assistant',
  state: 'answered',
  text: 'I can do that.',
  files: [],
  by: 'Haiku',
  unseen: [],
  given: [],
  proposal: null,
  refused: null,
  decision: null,
  gone: null,
  aftermath: null,
  doneBy: [],
  tickets: [],
  startError: null,
  request: null,
  report: null,
  deployment: null,
  createdAt: '2026-12-24T08:00:00.000Z',
  ...patch,
});
const proposal = message({
  decision: 'open',
  aftermath: { merges: true, pushes: false, pushTo: null, deployTo: [] },
  doneBy: ['Claude Opus', null],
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
          Object.entries({ 'GET /api/assistant': view(), ...routes }).map(([key, body]) => [
            key,
            typeof body === 'function' ? (body as () => unknown) : () => body,
          ]),
        ),
      ),
    );

vi.mock('./clipboard', () => ({ copyText: vi.fn(() => Promise.resolve(true)) }));

beforeEach(() => {
  vi.mocked(api).mockReset();
  forgetAllKept();
});
afterEach(cleanup);

it('loads a chat only when it opens, its newest part first, and the rest when asked', async () => {
  const all = Array.from({ length: 60 }, (_, i) => message({ id: i + 1, text: `Answer ${i + 1}.` }));
  answer({
    [CHAT]: all,
    'GET /api/assistant/messages?projectId=p1&last=50': all.slice(-50),
    'GET /api/assistant': view({ latest: { projectId: 'p1', id: 60 } }),
  });
  await show();
  await waitFor(() => expect(opener()).toBeTruthy());
  const asked = () =>
    vi
      .mocked(api)
      .mock.calls.map(([url]) => url)
      .filter((url) => url.includes('/messages'));
  expect(asked()).toEqual([]);
  expect(opener()!.getAttribute('data-unread')).toBeNull();
  await open();
  await waitFor(() => expect(document.body.textContent).toContain('Answer 60.'));
  expect(asked()).toEqual(['/api/assistant/messages?projectId=p1&last=50']);
  expect(document.body.textContent).not.toContain('Answer 10.');
  await click(getButton('Show earlier messages'));
  await waitFor(() => expect(document.body.textContent).toContain('Answer 10.'));
  expect(queryButton('Show earlier messages')).toBeNull();
});

describe('what it does itself', () => {
  const APP = 'GET /api/projects/p1/preview?app=1';
  const app = (patch: object) => ({
    status: 'stopped',
    kind: 'command',
    url: null,
    error: null,
    logs: null,
    detectedCommand: null,
    ...patch,
  });
  const step = (patch: object = {}) => ({
    id: 'run_app' as const,
    state: 'open' as const,
    error: null,
    projectId: 'p1',
    task: null,
    schedule: null,
    fields: { path: '/api/time' } as Record<string, string>,
    ...patch,
  });
  const card = (action: ReturnType<typeof step>, patch: Partial<AssistantMessage> = {}) =>
    message({ decision: 'open', proposal: { kind: 'actions', actions: [action] }, ...patch });
  const text = () => document.querySelector('.assistant-card')?.textContent ?? '';

  it('runs the app after one press, and gives an address to open on a phone', async () => {
    const done = card(step({ state: 'done' }), { decision: 'started' });
    const START = 'POST /api/assistant/messages/2/start';
    answer({ [CHAT]: [card(step())], [APP]: app({}), [START]: done });
    await show();
    await open();
    await waitFor(() => expect(text()).toContain('Run Shop web'));
    expect(sent()).toEqual([]);
    answer({
      [CHAT]: [done],
      [APP]: app({ status: 'running', url: 'http://192.168.1.2:4300/' }),
      [START]: done,
    });
    await click(getButton('Do it'));
    await waitFor(() => expect(text()).toContain('The app runs.'));
    expect(document.querySelector('.assistant-address')?.getAttribute('href')).toBe(
      'http://192.168.1.2:4300/api/time',
    );
    expect(sent()[0]?.[2]).toMatchObject({ timeZone: expect.any(String) });
  });

  it('shows the address at once when the app runs already', async () => {
    answer({ [CHAT]: [card(step())], [APP]: app({ status: 'running', url: 'http://192.168.1.2:4300' }) });
    await show();
    await open();
    await waitFor(() => expect(document.querySelector('.assistant-address')).toBeTruthy());
    expect(queryButton('Do it')).toBeFalsy();
  });

  it('says why it did not start, and sends an agent with one press', async () => {
    const FIX = 'POST /api/assistant/messages/2/fix-app';
    answer({
      [CHAT]: [card(step({ state: 'done' }), { decision: 'started' })],
      [APP]: app({ status: 'failed', error: 'it did not answer', logs: 'no database here' }),
      [FIX]: message({ id: 3 }),
    });
    await show();
    await open();
    await waitFor(() => expect(text()).toContain('The app could not start: it did not answer'));
    // What it printed is there for those who want it, folded away.
    expect(text()).not.toContain('no database here');
    await click(getButton('Let an agent fix it'));
    await waitFor(() => expect(sent().map(([url]) => url)).toEqual(['/api/assistant/messages/2/fix-app']));
  });

  it('still names a project that it deleted', async () => {
    const gone = step({ id: 'delete_project', state: 'done', projectId: 'p9', fields: { name: 'Bakery' } });
    answer({ [CHAT]: [card(gone, { projectId: null, decision: 'started' })] });
    await show();
    await open();
    await waitFor(() => expect(text()).toContain('Delete the project Bakery'));
  });

  it('never says Docker over an app that runs without it', async () => {
    const DOCKER = 'GET /api/projects/p1/preview';
    const url = 'http://192.168.1.2:4300';
    const done = card(step({ id: 'run_in_docker', state: 'done' }), { decision: 'started' });
    answer({ [CHAT]: [done], [DOCKER]: app({ status: 'running', url }) });
    const shown = await show();
    await open();
    await waitFor(() => expect(text()).toContain('It runs without Docker now.'));
    expect(queryButton('Start in Docker')).toBeTruthy();
    answer({ [CHAT]: [done], [DOCKER]: app({ status: 'running', kind: 'compose', url }) });
    await shown.client.invalidateQueries();
    await waitFor(() => expect(text()).toContain('It runs in Docker.'));
    expect(queryButton('Start in Docker')).toBeFalsy();
  });

  it('says before the press that an agent writes the files for Docker first', async () => {
    const DOCKER = 'GET /api/projects/p1/preview';
    answer({
      [CHAT]: [card(step({ id: 'run_in_docker', fields: { step: 'files', waits: '1' } }))],
      [DOCKER]: app({}),
    });
    await show();
    await open();
    await waitFor(() => expect(text()).toContain('You look at its work and merge it'));
    expect(queryButton('Do it')).toBeTruthy();
  });

  it('says that a deletion cannot be undone', async () => {
    const task = { id: 't1', key: 'SHO-1', title: 'Old' };
    answer({ [CHAT]: [card(step({ id: 'delete_task', task, fields: {} }))] });
    await show();
    await open();
    await waitFor(() => expect(text()).toContain('Delete SHO-1'));
    expect(text()).toContain('This cannot be undone.');
    expect(getButton('Yes, delete').className).toContain('danger');
  });
});

describe('the assistant', () => {
  it('has no button once a person hid it', async () => {
    answer({ 'GET /api/assistant': view({ enabled: false }), [CHAT]: [] });
    await show();
    await waitFor(() => expect(api).toHaveBeenCalledWith('/api/assistant'));
    expect(opener()).toBeNull();
  });

  it('is there without being turned on, and says when no agent is ready', async () => {
    answer({ 'GET /api/assistant': view({ route: null, ready: [] }), [CHAT]: [] });
    await show();
    await open();
    await waitFor(() => expect(document.body.textContent).toContain('No agent is ready to answer yet.'));
    expect(document.querySelector('.assistant-welcome a')?.textContent).toBe('Set up an agent');
  });

  it('tells of a message that another device sent in another chat, and goes there', async () => {
    answer({ [CHAT]: [], 'GET /api/assistant/messages?projectId=p2': [message({ id: 9, text: 'Hello.' })] });
    const shown = await show();
    await open();
    expect(document.querySelector('.assistant-other')).toBeNull();
    answer({
      'GET /api/assistant': view({ latest: { projectId: 'p2', id: 9 } }),
      'GET /api/assistant/messages?projectId=p2': [message({ id: 9, text: 'Hello.' })],
      [CHAT]: [],
    });
    await shown.client.invalidateQueries();
    await waitFor(() => expect(queryButton('New message in Bank')).toBeTruthy());
    await click(getButton('New message in Bank'));
    await waitFor(() => expect(document.body.textContent).toContain('Hello.'));
    expect(document.querySelector('.assistant-other')).toBeNull();
  });

  it('can be dragged, goes to the nearest edge, stays there and still opens with a click', async () => {
    localStorage.clear();
    answer({ [CHAT]: [] });
    await show();
    await waitFor(() => expect(opener()).toBeTruthy());
    const button = opener() as HTMLElement;
    button.setPointerCapture = () => {};
    const point = (type: string, x: number, y: number) =>
      act(async () => {
        button.dispatchEvent(
          new PointerEvent(type, { bubbles: true, button: 0, pointerId: 1, clientX: x, clientY: y }),
        );
      });
    await point('pointerdown', 5, 5);
    await point('pointermove', 60, 300);
    await point('pointerup', 60, 300);
    await click(button);
    expect(document.querySelector('.assistant-panel')).toBeNull();
    expect(JSON.parse(localStorage.getItem('emberline.assistant.spot')!)).toMatchObject({ edge: 'left' });
    expect(button.style.left).toBe('16px');
    await click(button);
    expect(document.querySelector('.assistant-panel')).toBeTruthy();
    await act(async () => {
      button.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
    });
    expect(JSON.parse(localStorage.getItem('emberline.assistant.spot')!)).toMatchObject({ edge: 'right' });
    localStorage.clear();
  });

  it('finds the nearest edge, and keeps the chat inside the window', () => {
    const room = { left: 100, top: 50, right: 1000, bottom: 800 };
    expect(snap(120, 400, room).edge).toBe('left');
    expect(snap(900, 300, room).edge).toBe('right');
    expect(snap(500, 60, room).edge).toBe('top');
    expect(snap(500, 700, room).edge).toBe('bottom');
    for (const edge of ['left', 'right', 'top', 'bottom'] as const)
      for (const at of [0, 0.5, 1]) {
        const button = placeOf({ edge, at }, room);
        expect(placeOf(snap(button.x, button.y, room), room)).toEqual(button);
        const p = panelBeside(button, { width: 1016, height: 816 });
        expect(Math.min(p.left, p.top)).toBeGreaterThanOrEqual(16);
        expect(p.left + p.width).toBeLessThanOrEqual(1000);
        expect(p.top + p.height).toBeLessThanOrEqual(800);
      }
  });

  it('gets as large as the window lets it, away from the button, which it never covers', () => {
    for (const win of [
      { width: 1920, height: 1000 },
      { width: 1280, height: 650 },
      { width: 830, height: 420 },
    ]) {
      const room = { left: 16, top: 76, right: win.width - 16, bottom: win.height - 16 };
      for (const edge of ['left', 'right', 'top', 'bottom'] as const)
        for (const at of [0, 0.3, 0.5, 0.8, 1])
          for (const size of [undefined, { width: 5_000, height: 5_000 }, { width: 340, height: 360 }]) {
            const b = placeOf({ edge, at }, room);
            const p = panelBeside(b, win, size);
            expect(Math.min(p.left, p.top)).toBeGreaterThanOrEqual(16);
            expect(p.left + p.width).toBeLessThanOrEqual(win.width - 16);
            expect(p.top + p.height).toBeLessThanOrEqual(win.height - 16);
            const apart =
              p.left >= b.x + 52 || p.left + p.width <= b.x || p.top >= b.y + 52 || p.top + p.height <= b.y;
            expect(apart, JSON.stringify({ win, edge, at, size, p })).toBe(true);
          }
    }
  });

  it('can be resized on a wide screen, not below a minimum, and remembers it', async () => {
    localStorage.clear();
    onTestFinished(() => localStorage.clear());
    answer({ [CHAT]: [] });
    await show();
    await open();
    const panel = document.querySelector<HTMLElement>('.assistant-panel')!;
    panel.getBoundingClientRect = () => ({ width: 430, height: 640 }) as DOMRect;
    const saved = () => JSON.parse(localStorage.getItem('emberline.assistant.size') ?? 'null');
    const pull = async (selector: string, x: number, y: number) => {
      for (const [type, clientX, clientY] of [
        ['pointerdown', 500, 500],
        ['pointermove', 500 + x, 500 + y],
        ['pointerup', 500 + x, 500 + y],
      ] as const)
        await act(async () => {
          panel
            .querySelector(selector)!
            .dispatchEvent(
              new PointerEvent(type, { bubbles: true, button: 0, pointerId: 1, clientX, clientY }),
            );
        });
    };
    await pull('[data-corner="up-left"]', -100, -50);
    expect(saved()).toEqual({ width: 530, height: 690 });
    expect(panel.style.getPropertyValue('--chat-width')).toBe('530px');
    await pull('[data-side="left"]', 400, 400);
    expect(saved()).toEqual({ width: 340, height: 690 });
    await pull('[data-side="up"]', 0, -9_000);
    expect(saved()).toEqual({ width: 340, height: innerHeight - 32 });
    const side = panel.querySelector('[aria-label="Width of the chat"]')!;
    await act(async () => {
      side.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true }));
    });
    expect(saved().width).toBe(454);
    await act(async () => {
      side.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
    });
    expect(saved()).toBeNull();
    expect(panel.style.getPropertyValue('--chat-width')).toBe('430px');
  });

  it('keeps an open card right while the settings of its project change', async () => {
    answer({ [CHAT]: [proposal] });
    await show();
    await open();
    const text = () => document.querySelector('.assistant-card')?.textContent;
    const box = () => document.querySelector<HTMLInputElement>('.assistant-card input[type="checkbox"]');
    await waitFor(() => expect(box()?.checked).toBe(true));
    expect(text()).not.toContain('waits for your review');
    answer({
      [CHAT]: [{ ...proposal, aftermath: { merges: false, pushes: false, pushTo: null, deployTo: [] } }],
    });
    await waitFor(() => expect(box()?.checked).toBe(false), 5_000);
    expect(text()).toContain('Finished work waits for your review');
  });

  it('offers nothing to press on a card whose project or group was deleted', async () => {
    answer({ [CHAT]: [{ ...proposal, gone: 'project', aftermath: null, doneBy: [] }] });
    await show();
    await open();
    await waitFor(() => expect(document.querySelector('.assistant-card')).toBeTruthy());
    const card = document.querySelector('.assistant-card')!;
    expect(card.textContent).toContain('Add a theme');
    expect(card.textContent).toContain('This project was deleted, so there is nothing to start any more.');
    expect(card.querySelectorAll('button, input')).toHaveLength(0);
  });

  it('does not say that the person stopped a request whose tasks were deleted', async () => {
    const request = { open: false, stopped: true, merge: true, hold: false, pushTo: null, deploy: false };
    answer({ [CHAT]: [{ ...proposal, decision: 'started', tickets: [], request }] });
    await show();
    await open();
    await waitFor(() => expect(document.querySelector('.assistant-card')).toBeTruthy());
    expect(document.body.textContent).not.toContain('You stopped this request.');
  });

  it('leads from an answer that failed to the choice of who answers', async () => {
    answer({ [CHAT]: [message({ state: 'failed', text: 'No answer came.' })] });
    await show();
    await open();
    await waitFor(() => expect(queryButton('Try again')).toBeTruthy());
    expect(document.querySelector('.assistant-log a[href="/settings?tab=assistant"]')).toBeTruthy();
  });

  it('sends what is written about the project of the page', async () => {
    answer({ [CHAT]: [], 'POST /api/assistant/messages': [message({ state: 'thinking', text: '' })] });
    await show();
    await open();
    await waitFor(() => expect(document.querySelector('.assistant-ask textarea')).toBeTruthy());
    await typeInto(document.querySelector<HTMLTextAreaElement>('.assistant-ask textarea')!, 'Add a theme');
    await click(getButton('Send'));
    expect(sent()).toEqual([
      [
        '/api/assistant/messages',
        'POST',
        { projectId: 'p1', text: 'Add a theme', timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone },
      ],
    ]);
    await waitFor(() => expect(document.body.textContent).toContain('Thinking…'));
    expect(getButton('What next?').disabled).toBe(true);
  });

  it('names its mode under the message box, and warns before Full auto', async () => {
    answer({ [CHAT]: [], 'GET /api/assistant': view(), 'PATCH /api/assistant': view({ mode: 'full_auto' }) });
    await show();
    await open();
    const button = (name: string) =>
      document.querySelector<HTMLButtonElement>(`[aria-label="Mode: ${name}"]`);
    await waitFor(() => expect(button('Plan')).toBeTruthy());
    const pick = async (n: number) => {
      await click(button('Plan')!);
      await click(document.querySelectorAll('[role="menuitemradio"]')[n]!);
    };
    await pick(2);
    expect(document.querySelector('dialog')!.textContent).toContain('without asking you');
    await click(getButton('Cancel'));
    expect(document.querySelector('dialog')).toBeNull();
    expect(sent()).toEqual([]);
    await pick(2);
    await click(getButton('Turn on'));
    expect(sent()).toEqual([['/api/assistant', 'PATCH', { mode: 'full_auto' }]]);
    await waitFor(() => expect(button('Full auto')).toBeTruthy());
  });

  it('takes files that are picked, dropped or pasted, and sends them without a word', async () => {
    answer({ [CHAT]: [], 'POST /api/assistant/messages': [message({ state: 'thinking', text: '' })] });
    await show();
    await open();
    await waitFor(() => expect(queryButton('What next?')).toBeTruthy());
    const names = () => [...document.querySelectorAll('.wizard-material-name')].map((x) => x.textContent);
    const file = (name: string, type: string) => new File(['Bring back the old logo.'], name, { type });
    const hand = async (target: string, type: string, key: string, files: File[], types = ['Files']) => {
      const event = new Event(type, { bubbles: true, cancelable: true });
      Object.assign(event, { [key]: { files, types, items: [], getData: () => 'words' } });
      await act(async () => {
        document.querySelector(target)!.dispatchEvent(event);
      });
    };
    await hand('.assistant-log', 'drop', 'dataTransfer', [file('notes.txt', 'text/plain')]);
    await hand('.assistant-ask textarea', 'paste', 'clipboardData', [file('image.png', 'image/png')]);
    expect(names()).toEqual(['notes.txt', 'image.png']);
    expect(document.querySelector('.wizard-material')!.textContent).toContain('about 6 tokens');
    // A copied piece of a document brings a picture of its words: only the words count.
    await hand(
      '.assistant-ask textarea',
      'paste',
      'clipboardData',
      [file('words.png', 'image/png')],
      ['text/plain', 'Files'],
    );
    expect(names()).toHaveLength(2);
    await click(document.querySelectorAll('.wizard-material button[aria-label^="Remove"]')[1]!);
    await click(getButton('Send'));
    await waitFor(() => expect(sent()).toHaveLength(1));
    const dataBase64 = btoa('Bring back the old logo.');
    expect(sent()[0]![2]).toEqual({
      projectId: 'p1',
      text: '',
      timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
      files: [{ file: { name: 'notes.txt', mimeType: 'text/plain', dataBase64 }, view: null }],
    });
    await waitFor(() => expect(names()).toEqual([]));
  });

  it('keeps what is typed and attached with its own chat', async () => {
    answer({ [CHAT]: [], 'GET /api/assistant/messages?projectId=p2': [] });
    await show();
    await open();
    const box = () => document.querySelector<HTMLTextAreaElement>('.assistant-ask textarea')!;
    await waitFor(() => expect(box()).toBeTruthy());
    await typeInto(box(), 'For the shop');
    await pickFiles(document.querySelector<HTMLInputElement>('.assistant-ask input[type="file"]')!, [
      new File(['x'], 'shop.txt', { type: 'text/plain' }),
    ]);
    const about = () => document.querySelector<HTMLButtonElement>('.assistant-head .ui-select')!;
    await choose(about(), 'p2');
    expect(box().value).toBe('');
    expect(document.querySelector('.wizard-material-name')).toBeNull();
    await typeInto(box(), 'For the bank');
    await choose(about(), 'p1');
    expect(box().value).toBe('For the shop');
    expect(document.querySelector('.wizard-material-name')?.textContent).toBe('shop.txt');
  });

  it('says that a chat could not be loaded, and tries again', async () => {
    let away = true;
    answer({
      [CHAT]: () => {
        if (away) throw new Error('away');
        return [message()];
      },
    });
    await show();
    await open();
    await waitFor(() => expect(document.body.textContent).toContain('Could not load this chat'));
    away = false;
    await click(getButton('Retry'));
    await waitFor(() => expect(document.body.textContent).toContain('I can do that.'));
  });

  it('shows the files of a message, those a task gets, and what the model could not look into', async () => {
    const logo = { id: '1-1', name: 'logo.png', mimeType: 'image/png', sizeBytes: 2_048, picture: true };
    const given = { ...proposal, unseen: ['logo.png'], given: [logo] };
    if (proposal.proposal?.kind !== 'tasks') throw new Error('no tasks');
    const [theme, check] = proposal.proposal.tasks;
    answer({
      [CHAT]: [
        message({ id: 1, role: 'person', text: '', files: [logo] }),
        { ...given, proposal: { ...proposal.proposal, tasks: [{ ...theme!, files: ['1-1'] }, check!] } },
      ],
    });
    await show();
    await open();
    await waitFor(() => expect(document.querySelectorAll('.assistant-files')).toHaveLength(2));
    const [own, task] = document.querySelectorAll('.assistant-files button');
    expect(own!.getAttribute('title')).toBe('Open logo.png');
    expect(own!.querySelector('img')!.getAttribute('src')).toBe('/api/assistant/messages/1/files/1?view');
    expect(task!.closest('.assistant-card ol > li')!.textContent).toContain('Add a theme');
    expect(document.body.textContent).toContain('Haiku could not look into logo.png.');
  });

  it('opens a file over the chat, and Escape closes only that', async () => {
    const file = (n: number, name: string, mimeType: string) => ({
      id: `1-${n}`,
      name,
      mimeType,
      sizeBytes: 20,
      picture: false,
    });
    answer({
      [CHAT]: [
        message({
          id: 1,
          role: 'person',
          text: '',
          files: [
            file(1, 'notes.md', 'text/markdown'),
            file(2, 'data.xlsx', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'),
            file(3, 'page.html', 'text/html'),
            file(4, 'eski.txt', 'text/plain'),
          ],
        }),
      ],
    });
    const contents: Record<string, BlobPart> = {
      '/api/assistant/messages/1/files/1': '# The plan',
      '/api/assistant/messages/1/files/3': '<script>alert(1)</script><p>Hello</p>',
      // "ağaç" as an older Windows program saves it.
      '/api/assistant/messages/1/files/4': new Uint8Array([0x61, 0xf0, 0x61, 0xe7]),
    };
    vi.stubGlobal('fetch', async (url: string) => new Response(contents[url]));
    await show();
    await open();
    await waitFor(() => expect(document.querySelectorAll('.assistant-files li')).toHaveLength(4));
    const [notes, sheet, page, old] = [...document.querySelectorAll('.assistant-files li > *')];
    expect(sheet!.getAttribute('download')).toBe('data.xlsx');

    await click(notes!);
    await waitFor(() =>
      expect(document.querySelector('dialog .markdown')!.textContent).toContain('The plan'),
    );
    const download = document.querySelector('dialog a[download]')!;
    expect(download.getAttribute('href')).toBe('/api/assistant/messages/1/files/1');
    await act(async () => {
      document
        .querySelector('dialog button')!
        .dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
    });
    expect(document.querySelector('.assistant-panel')).toBeTruthy();
    await click(document.querySelector('dialog button')!);
    expect(document.querySelector('dialog')).toBeNull();

    await click(page!);
    await waitFor(() => expect(document.querySelector('dialog iframe')).toBeTruthy());
    expect(document.querySelector('dialog iframe')!.getAttribute('sandbox')).toBe('');
    await click(document.querySelector('dialog button')!);

    await click(old!);
    await waitFor(() => expect(document.querySelector('dialog pre')!.textContent).toBe('ağaç'));
  });

  it('takes the merge and the push along in the same yes, as the person asked or as they tick', async () => {
    const pushTo = { url: 'https://github.com/me/shop.git', branch: 'main' };
    const asked = message({
      ...proposal,
      aftermath: { merges: false, pushes: false, pushTo, deployTo: ['Home'] },
      proposal: { ...proposal.proposal!, merge: true } as AssistantMessage['proposal'],
    });
    answer({ [CHAT]: [asked], 'POST /api/assistant/messages/2/start': asked });
    await show();
    await open();
    await waitFor(() => expect(document.querySelectorAll('.assistant-yes input')).toHaveLength(3));
    const [merge, push, deploy] = document.querySelectorAll<HTMLInputElement>('.assistant-yes input');
    expect([merge!.checked, push!.checked]).toEqual([true, false]);
    expect(document.body.textContent).toContain('Push main to github.com/me/shop once everything is merged');
    expect(document.body.textContent).toContain('Then ask me to deploy it to Home');
    await click(push!);
    await click(deploy!);
    await click(getButton('Start'));
    expect(sent()).toEqual([
      ['/api/assistant/messages/2/start', 'POST', { merge: true, push: true, deploy: true }],
    ]);
  });

  it('deploys exactly the version and the place that the card shows, and says how it ends', async () => {
    const commit = 'a1b2c3d4'.repeat(5);
    const asked = message({ decision: 'open', proposal: { kind: 'deploy', projectId: 'p1' } });
    const deployment = {
      id: 7,
      projectId: 'p1',
      serverName: 'Home',
      place: 'Live',
      commit,
      subject: 'Add a theme',
      state: 'failed' as const,
      phase: null,
      left: 'restored' as const,
      error: 'The address did not answer.',
      hasLog: true,
      createdAt: '2026-12-24T08:00:00.000Z',
      finishedAt: '2026-12-24T08:01:00.000Z',
      missing: [],
    };
    const command = 'docker compose up -d';
    const live = {
      id: 'l',
      name: 'Live',
      serverId: 's1',
      folder: '/srv/shop',
      command,
      checkUrl: null,
      live: null,
      deployments: [],
    };
    const test = { ...live, id: 't', name: 'Test', folder: '/srv/test' };
    answer({
      [CHAT]: [asked],
      'GET /api/projects/p1/deploy': {
        servers: [{ id: 's1', name: 'Home' }],
        places: [test, live],
        suggestedCommand: '',
        branch: 'main',
        next: { commit, subject: 'Add a theme', missing: ['film.mp4'] },
        elsewhere: [],
      },
      'POST /api/assistant/messages/2/start': { ...asked, decision: 'started', deployment },
    });
    await show();
    await open();
    // Nobody said where, so nothing goes anywhere before the person chooses.
    await waitFor(() => expect(document.body.textContent).toContain('Where to'));
    expect(getButton('Deploy').disabled).toBe(true);
    await act(async () =>
      choose(document.querySelector<HTMLButtonElement>('.assistant-card .ui-select')!, 'l'),
    );
    await waitFor(() => expect(document.body.textContent).toContain('Goes to Live (Home), into /srv/shop.'));
    expect(document.querySelector('.assistant-card')!.textContent).toContain('a1b2c3d4 Add a theme');
    expect(document.querySelector('.assistant-card pre')!.textContent).toBe(command);
    expect(document.body.textContent).toContain('Incomplete: 1 file will be missing there');
    expect(sent()).toEqual([]);
    await click(getButton('Deploy'));
    expect(sent()).toEqual([
      [
        '/api/assistant/messages/2/start',
        'POST',
        { seen: { commit, serverId: 's1', folder: '/srv/shop', command } },
      ],
    ]);
    await waitFor(() =>
      expect(document.body.textContent).toContain('The version from before is back and runs.'),
    );
    expect(document.querySelector('.assistant-card a')!.getAttribute('href')).toBe('/projects/p1/git#deploy');
  });

  it('shows how far a request is, tells what needs the person, and lets them stop it', async () => {
    const ref = { id: 't1', projectId: 'p1', key: 'SHO-1', title: 'Add a theme' };
    const made = (patch: object) => ({ ...ref, status: 'ready' as const, run: null, waitsFor: [], ...patch });
    const started = message({
      ...proposal,
      decision: 'started',
      aftermath: null,
      request: { open: true, stopped: false, merge: true, hold: false, pushTo: null, deploy: false },
      tickets: [
        made({ status: 'done' }),
        made({ id: 't2', key: 'SHO-2', title: 'Check the app in the browser', waitsFor: ['SHO-1'] }),
      ],
    });
    const report = {
      kind: 'needs_you' as const,
      ticket: ref,
      runId: 'r1',
      reason: 'question' as const,
      detail: 'Which colors?',
      findings: [],
      groupId: null,
      tasks: 0,
      merged: false,
      pushedTo: null,
      deploy: null,
    };
    const ended = { ...report, kind: 'done' as const, ticket: null, runId: null, reason: null, detail: null };
    const pushedTo = { url: 'https://github.com/me/shop.git', branch: 'main' };
    answer({
      [CHAT]: [
        started,
        message({ id: 3, text: 'x', report }),
        message({ id: 4, text: 'x', report: { ...ended, merged: true, pushedTo } }),
      ],
      'POST /api/assistant/messages/2/stop': {
        ...started,
        request: { open: false, stopped: true, merge: true, pushTo: null, deploy: false },
      },
    });
    await show();
    await open();
    await waitFor(() => expect(document.body.textContent).toContain('SHO-1 Add a theme waits for you.'));
    const [first, second] = document.querySelectorAll('.assistant-made li');
    expect(first!.textContent).toContain('Done');
    expect(second!.textContent).toContain('After SHO-1');
    const text = document.body.textContent;
    expect(text).toContain('Which colors?');
    expect(document.querySelector('.assistant-report a')!.getAttribute('href')).toBe('/runs/r1');
    expect(text).toContain('It is merged into main. Pushed to github.com/me/shop, branch main.');
    await click(getButton('Stop here'));
    await waitFor(() => expect(document.body.textContent).toContain('You stopped this request.'));
  });

  it('shows the steps, and starts them with one press', async () => {
    const started = message({
      ...proposal,
      decision: 'started',
      aftermath: null,
      tickets: [
        {
          id: 't1',
          projectId: 'p1',
          key: 'SHO-1',
          title: 'Add a theme',
          status: 'ready',
          run: null,
          waitsFor: [],
        },
      ],
    });
    answer({ [CHAT]: [proposal], 'POST /api/assistant/messages/2/start': started });
    await show();
    await open();
    await waitFor(() => expect(document.body.textContent).toContain('After step 1'));
    // Who does it is there before the yes.
    expect(document.querySelector('.assistant-card li')!.textContent).toContain('· Claude Opus');
    expect(document.body.textContent).toContain('Merge into main when the checks pass');
    expect(document.body.textContent).toContain('A task that waits starts by itself.');
    expect(sent()).toEqual([]);
    await click(getButton('Start'));
    expect(sent()).toEqual([['/api/assistant/messages/2/start', 'POST', {}]]);
    await waitFor(() =>
      expect(document.querySelector('.assistant-made a')?.textContent).toBe('SHO-1 Add a theme'),
    );
    expect(queryButton('Start')).toBeNull();
  });

  it('names the new project it would create, and lets the person name it', async () => {
    const steps = { ...proposal.proposal, projectId: 'p9' };
    const card = { ...proposal, proposal: { ...steps, newProject: { name: 'Time API', description: '' } } };
    const made = {
      ...proposal,
      decision: 'started',
      proposal: { ...steps, projectId: 'p2', newProject: { name: 'Clock', description: '', created: true } },
    };
    // The chat loads its messages again once a project was made.
    let now: unknown = card;
    answer({ [CHAT]: () => [now], 'POST /api/assistant/messages/2/start': () => (now = made) });
    await show();
    await open();
    const line = () => document.querySelector('.assistant-new-project');
    await waitFor(() => expect(line()?.textContent).toBe('New projectTime API'));
    await click(getButton('Edit'));
    const field = document.querySelector<HTMLInputElement>('.assistant-card .field input')!;
    expect(field.value).toBe('Time API');
    await typeInto(field, ' ');
    expect(getButton('Create and start').disabled).toBe(true);
    await typeInto(field, 'Clock');
    await click(getButton('Create and start'));
    expect(sent()).toMatchObject([
      ['/api/assistant/messages/2/start', 'POST', { projectName: 'Clock', tasks: [{}, {}] }],
    ]);
    await waitFor(() => expect(line()?.querySelector('a')?.getAttribute('href')).toContain('/projects/p2'));
  });

  it('goes on in the chat of the new project, and leads there from the old one', async () => {
    const steps = { ...proposal.proposal, projectId: 'p2', newProject: { name: 'Bank', description: '' } };
    const made = { ...proposal, projectId: 'p2', decision: 'started', text: 'I can make it.' };
    const moved = message({
      id: 3,
      report: { kind: 'moved', findings: [], movedTo: { projectId: 'p2', name: 'Bank' } } as never,
    });
    const there = { 'GET /api/assistant/messages?projectId=p2': [made] };
    answer({ [CHAT]: [{ ...proposal, proposal: steps }], ...there });
    await show();
    await open();
    await waitFor(() => expect(queryButton('Create and start')).toBeTruthy());
    answer({ [CHAT]: [moved], ...there, 'POST /api/assistant/messages/2/start': made });
    await click(getButton('Create and start'));
    await waitFor(() => expect(document.body.textContent).toContain('I can make it.'));

    // The old chat does not show the card any more, only where it went.
    await choose(document.querySelector<HTMLButtonElement>('.assistant-head button')!, 'p1');
    await waitFor(() => expect(document.body.textContent).toContain('Bank is created.'));
    expect(document.querySelector('.assistant-card')).toBeNull();
    await click(getButton('Open that chat'));
    await waitFor(() => expect(document.body.textContent).toContain('I can make it.'));
  });

  it('offers no way to the chat of a new project that was deleted since', async () => {
    const report = { kind: 'moved', findings: [], movedTo: { projectId: 'gone', name: 'Bank API' } };
    answer({ [CHAT]: [message({ report: report as never })] });
    await show();
    await open();
    await waitFor(() =>
      expect(document.body.textContent).toContain('Bank API was created here, and deleted later.'),
    );
    expect(queryButton('Open that chat')).toBeFalsy();
  });

  it('says nothing of tasks that wait when none does', async () => {
    const steps = proposal.proposal as { tasks: { after: string[] }[] };
    const apart = { ...steps, tasks: steps.tasks.map((task) => ({ ...task, after: [] })) };
    answer({ [CHAT]: [{ ...proposal, proposal: apart }] });
    await show();
    await open();
    await waitFor(() => expect(document.body.textContent).toContain('Merge into main'));
    expect(document.body.textContent).not.toContain('that waits');
  });

  it('keeps work for the person where they ask for that, for as long as they say', async () => {
    const review = { ...proposal, proposal: { ...(proposal.proposal as object), review: true } };
    answer({ [CHAT]: [review], 'POST /api/assistant/messages/2/start': review });
    await show();
    await open();
    await waitFor(() => expect(document.body.textContent).toContain('Finished work waits for your review'));
    const box = document.querySelector<HTMLInputElement>('.assistant-card input[type="checkbox"]')!;
    expect(box.checked).toBe(false);
    await click(getButton('Start'));
    await choose(document.querySelector<HTMLButtonElement>('.assistant-card .field button')!, 'all');
    await click(getButton('Start'));
    expect(sent().map(([, , body]) => body)).toEqual([{ merge: false }, { merge: false, mergeFor: 'all' }]);
  });

  it('merges by itself where the person ticks it after all, also in a project that does', async () => {
    const review = { ...proposal, proposal: { ...(proposal.proposal as object), review: true } };
    answer({ [CHAT]: [review], 'POST /api/assistant/messages/2/start': review });
    await show();
    await open();
    await waitFor(() => expect(document.body.textContent).toContain('Finished work waits for your review'));
    await click(document.querySelector<HTMLInputElement>('.assistant-card input[type="checkbox"]')!);
    await click(getButton('Start'));
    expect(sent().map(([, , body]) => body)).toEqual([{ merge: true }]);
  });

  it('keeps what was typed into a card while the chat is closed', async () => {
    answer({ [CHAT]: [proposal], 'POST /api/assistant/messages/2/start': proposal });
    await show();
    await open();
    await waitFor(() => expect(queryButton('Edit')).toBeTruthy());
    const title = () => document.querySelector<HTMLInputElement>('.assistant-card input[maxlength="200"]');
    await click(getButton('Edit'));
    await typeInto(title()!, 'Add two themes');
    await click(document.querySelector('.assistant-panel button[aria-label="Close"]')!);
    expect(document.querySelector('.assistant-card')).toBeNull();
    await open();
    await waitFor(() => expect(title()?.value).toBe('Add two themes'));
    await click(getButton('Cancel'));
    expect(document.body.textContent).toContain('Add a theme');
  });

  describe('proposing settings', () => {
    const change = (fields: object) => ({ state: 'open', error: null, ...fields });
    const merge = change({
      kind: 'setting',
      setting: 'merge',
      projectId: null,
      from: 'on',
      to: 'off',
      now: { '': 'on', p1: 'off' },
      differing: [],
    });
    const account = change({
      kind: 'add',
      what: 'git_account',
      projectId: null,
      choice: 'gitea',
      fields: { url: 'http://git.lan' },
      secrets: [{ name: 'token', optional: false }],
      unsaid: ['url'],
      exists: false,
      publicKey: null,
    });
    const card = (changes: object[], more: object = {}) =>
      message({
        id: 2,
        decision: 'open',
        proposal: { kind: 'settings', changes, pages: [] },
        ...more,
      } as never);
    const section = () => document.querySelector('.assistant-card')!;

    it('shows the old and the new value, and where the change holds', async () => {
      answer({ [CHAT]: [card([merge])], 'POST /api/assistant/messages/2/start': card([merge]) });
      await show();
      await open();
      await waitFor(() => expect(section()).toBeTruthy());
      expect(section().querySelector('.assistant-values')!.textContent).toBe('Before: On→After: Off');
      expect(section().textContent).toContain('Nothing reaches main before you merge it.');
      await choose(section().querySelector<HTMLButtonElement>('.field button')!, 'p1');
      expect(section().querySelector('.assistant-values')!.textContent).toBe('Before: Off→After: Off');
      await click(getButton('Apply'));
      expect(sent()[0]![2]).toMatchObject({ changes: [{ use: true, projectId: 'p1' }] });
    });

    it('takes a token in its own field, and applies only what is ticked and filled in', async () => {
      const failed = card([
        { ...merge, state: 'done' },
        { ...account, error: 'Fill in every field first.' },
      ]);
      answer({ [CHAT]: [card([merge, account])] });
      await show();
      await open();
      await waitFor(() => expect(section()).toBeTruthy());
      expect(section().textContent).toContain('You did not write this');
      expect(getButton('Apply').disabled).toBe(true);
      await typeInto(section().querySelector<HTMLInputElement>('input[type="password"]')!, 'tok');
      // An address without encryption takes a yes of its own.
      expect(getButton('Apply').disabled).toBe(true);
      const boxes = [...section().querySelectorAll<HTMLInputElement>('input[type="checkbox"]')];
      expect(boxes).toHaveLength(3);
      await click(boxes[2]!);
      answer({ [CHAT]: [failed], 'POST /api/assistant/messages/2/start': failed });
      await click(getButton('Apply'));
      expect(sent()[0]![2]).toMatchObject({
        changes: [{ use: true }, { use: true, secrets: { token: 'tok' }, allowHttp: true }],
      });
      await waitFor(() => expect(section().textContent).toContain('Fill in every field first.'));
    });

    it('keeps what is ticked while the chat is closed, and never a token', async () => {
      answer({ [CHAT]: [card([merge, account])] });
      await show();
      await open();
      await waitFor(() => expect(section()).toBeTruthy());
      const box = () => section().querySelector<HTMLInputElement>('input[type="checkbox"]')!;
      const token = () => section().querySelector<HTMLInputElement>('input[type="password"]')!;
      await click(box());
      await typeInto(token(), 'tok');
      await click(document.querySelector('.assistant-panel button[aria-label="Close"]')!);
      expect(section()).toBeNull();
      await open();
      await waitFor(() => expect(section()).toBeTruthy());
      expect(box().checked).toBe(false);
      expect(token().value).toBe('');
    });

    it('says what was deleted since, and applies the rest or nothing', async () => {
      const left = { ...merge, state: 'left_out', error: 'This project does not exist any more.' };
      answer({ [CHAT]: [card([merge, left])], 'POST /api/assistant/messages/2/start': card([merge, left]) });
      const shown = await show();
      await open();
      await waitFor(() => expect(section()).toBeTruthy());
      expect(section().textContent).toContain('Left out: This project does not exist any more.');
      expect(section().querySelectorAll('input[type="checkbox"]').length).toBeLessThan(2);
      await click(getButton('Apply'));
      expect(sent()).toHaveLength(1);
      answer({ [CHAT]: [card([left], { gone: 'project' })] });
      await shown.client.invalidateQueries();
      await waitFor(() => expect(queryButton('Apply')).toBeNull());
      expect(section().textContent).toContain('Left out: This project does not exist any more.');
    });

    it('shows the public key to copy, and a link where the person goes on', async () => {
      const key = { ...account, what: 'ssh_key', choice: null, fields: {}, secrets: [], unsaid: [] };
      answer({
        [CHAT]: [
          card([{ ...key, state: 'done', publicKey: 'ssh-ed25519 AAAA emberline' }], { decision: 'started' }),
          card([], {
            id: 3,
            decision: null,
            proposal: { kind: 'settings', changes: [], pages: ['backups'] },
          }),
        ],
      });
      await show();
      await open();
      await waitFor(() => expect(section()).toBeTruthy());
      expect(section().textContent).toContain('ssh-ed25519 AAAA emberline');
      expect(queryButton('Apply')).toBeNull();
      expect(document.querySelector('.assistant-links a')!.getAttribute('href')).toContain('backups');
    });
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

  it('stops an answer that is not there yet', async () => {
    answer({
      [CHAT]: [message({ state: 'thinking', text: '' })],
      'POST /api/assistant/messages/2/stop-answer': message({
        state: 'failed',
        text: 'You stopped this answer.',
      }),
    });
    await show();
    await open();
    await waitFor(() => expect(queryButton('Stop')).toBeTruthy());
    await click(getButton('Stop'));
    await waitFor(() => expect(document.body.textContent).toContain('You stopped this answer.'));
    expect(queryButton('Try again')).toBeTruthy();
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

  it('is that row on Git too, but only where the commits stand beside the open one', async () => {
    const side = document.createElement('div');
    side.id = 'assistant-side';
    document.body.append(side);
    const { matchMedia } = window;
    const width = (columns: boolean) => {
      window.matchMedia = ((query: string) => ({
        matches: columns && query === '(min-width: 1081px)',
        addEventListener: () => undefined,
        removeEventListener: () => undefined,
      })) as unknown as typeof window.matchMedia;
    };
    try {
      answer({ [CHAT]: [] });
      width(true);
      await show('/projects/p1/git');
      await waitFor(() => expect(side.querySelector('button')?.textContent).toBe('Assistant'));
      expect(opener()).toBeNull();
      await cleanup();
      width(false);
      await show('/projects/p1/git');
      await waitFor(() => expect(opener()).not.toBeNull());
    } finally {
      window.matchMedia = matchMedia;
      side.remove();
    }
  });
});

describe('its settings', () => {
  /** Who answers instead stays closed until it is asked for. */
  const openFallbacks = async () => {
    await waitFor(() => expect(queryButton('Change')).toBeTruthy());
    expect(document.querySelector('.settings-routes')).toBeNull();
    await click(getButton('Change'));
  };

  it('offer only the agents that can answer, and save a change at once', async () => {
    answer({ 'PATCH /api/assistant': view({ mode: 'half_auto' }) });
    await renderDom(createElement(AssistantSection));
    await waitFor(() => expect(document.body.textContent).toContain('Used today: 2.6K'));
    const [agent] = document.querySelectorAll<HTMLButtonElement>('.settings-pair button');
    expect((await choices(agent!)).map((x) => x.value)).toEqual(['claude', 'antigravity']);
    await click(document.querySelector('[aria-label="Mode: Plan"]')!);
    await click(document.querySelectorAll('[role="menuitemradio"]')[1]!);
    expect(sent()).toEqual([['/api/assistant', 'PATCH', { mode: 'half_auto' }]]);
  });

  it('ask another model of the same agent when the first fails', async () => {
    answer({
      'GET /api/assistant': view({ fallbacks: [{ agent: 'codex', model: 'auto' }] }),
      'PATCH /api/assistant': view(),
    });
    await renderDom(createElement(AssistantSection));
    await openFallbacks();
    await waitFor(() => expect(document.querySelectorAll('.settings-routes .settings-pair')).toHaveLength(2));
    const add = document.querySelector<HTMLButtonElement>(
      '.settings-routes .settings-pair:last-child button',
    )!;
    expect(add.textContent).toBe('Add another');
    await choose(add, 'claude');
    const [, , patch] = sent()[0]! as [string, string, { fallbacks: { agent: string; model: string }[] }];
    expect(patch.fallbacks[0]).toEqual({ agent: 'codex', model: 'auto' });
    expect(patch.fallbacks[1]).toEqual({ agent: 'claude', model: 'auto' });
  });

  it("offer the models of the person's own server under Local model only, all of them", async () => {
    const id = 'local/desk/qwen';
    setModelCatalog({ claude: [{ ...local, id, label: 'qwen (Desk)' }] } as never);
    onTestFinished(() => setModelCatalog(null));
    const localModels = [
      { id, label: 'qwen (Desk)' },
      { id: 'local/desk/untested', label: 'untested (Desk)' },
    ];
    const fallbacks = [{ agent: 'opencode' as const, model: id }];
    answer({ 'GET /api/assistant': view({ ready: ['claude', 'opencode'], localModels, fallbacks }) });
    await renderDom(createElement(AssistantSection));
    await openFallbacks();
    await waitFor(() => expect(document.querySelectorAll('.settings-pair button')[3]).toBeTruthy());
    const [, cloud, , own] = document.querySelectorAll<HTMLButtonElement>('.settings-pair button');
    expect((await choices(cloud!)).map((x) => x.value)).not.toContain(id);
    await click(cloud!);
    expect((await choices(own!)).map((x) => x.value)).toEqual(localModels.map((m) => m.id));
  });

  it('offer no choice twice', async () => {
    // Its CLI listed no models.
    setModelCatalog(null, ['copilot']);
    onTestFinished(() => setModelCatalog(null));
    const auto = { agent: 'copilot' as const, model: 'auto' };
    answer({ 'GET /api/assistant': view({ ready: ['copilot'], route: auto }) });
    await renderDom(createElement(AssistantSection));
    await openFallbacks();
    await waitFor(() => expect(document.querySelectorAll('.settings-routes .settings-pair')).toHaveLength(1));
    const add = document.querySelector<HTMLButtonElement>('.settings-routes .settings-pair button')!;
    expect((await choices(add)).map((x) => x.value)).toEqual(['']);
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

it('the strip that resizes the chat leaves its scroll bar free', () => {
  const file = resolve(dirname(fileURLToPath(import.meta.url)), 'components/assistant/assistant.css');
  const css = readFileSync(file, 'utf8');
  const strip = /\.assistant-resizer:is\(\[data-side='left'\][^{]*\{[^}]*\bwidth: (\d+px)/.exec(css)?.[1];
  const free = /:has\(> \[data-side='right'\]\) \.assistant-log \{\s*margin-right: (\d+px)/.exec(css)?.[1];
  expect(strip).toBeTruthy();
  expect(free).toBe(strip);
});

describe('the messages of a chat', () => {
  const named = (label: string) => document.querySelector(`button[aria-label="${label}"]`)!;
  const mine = (id: number, text: string, patch: Partial<AssistantMessage> = {}) =>
    message({ id, role: 'person', by: null, text, ...patch });
  const log = () => document.querySelector('.assistant-log')!;
  const box = () => document.querySelector<HTMLTextAreaElement>('.assistant-ask textarea')!;

  it('copies a message or the code in it, but no news of Emberline', async () => {
    answer({
      [CHAT]: [
        mine(1, 'A **request**, please'),
        message({ id: 2, text: 'Here:\n\n```\ncurl http://shop\n```' }),
        message({
          id: 3,
          text: 'Emberline told the person: x',
          report: { kind: 'done', tasks: 1, findings: [] } as never,
        }),
      ],
    });
    await show();
    await open();
    await waitFor(() => expect(document.querySelectorAll('[aria-label="Copy message"]')).toHaveLength(2));
    await click(named('Copy message'));
    expect(copyText).toHaveBeenLastCalledWith('A **request**, please');
    await click(named('Copy code'));
    expect(copyText).toHaveBeenLastCalledWith('curl http://shop');
  });

  it('goes back to a message after saying what stays, and puts its words before a draft', async () => {
    const started = { ...proposal, id: 4, decision: 'started' as const, aftermath: null, doneBy: [] };
    const chat = [
      mine(1, 'Hi'),
      message({ id: 2, text: 'Hello.' }),
      mine(3, 'Add a theme'),
      {
        ...started,
        tickets: [
          {
            id: 't1',
            projectId: 'p1',
            key: 'SHO-1',
            title: 'Theme',
            status: 'done',
            run: null,
            waitsFor: [],
          },
        ],
      },
      mine(5, 'Thanks'),
      message({ id: 6, text: 'Fine.' }),
    ];
    answer({ [CHAT]: chat, 'POST /api/assistant/messages/3/go-back': [chat[0], chat[1], chat[3]] });
    await show();
    await open();
    await waitFor(() => expect(log().textContent).toContain('Thanks'));
    await typeInto(box(), 'And a menu');
    await click(document.querySelectorAll('[aria-label="Go back to this message"]')[1]!);
    const dialog = document.querySelector('#assistant-go-back')!;
    expect(dialog.textContent).toContain('3 messages in all');
    expect(dialog.textContent).toContain('is not undone');
    expect(dialog.textContent).toContain('SHO-1 Theme');
    expect(dialog.querySelector('a[href="/projects/p1/git"]')).toBeTruthy();
    expect(sent()).toHaveLength(0);
    await click(getButton('Go back'));
    await waitFor(() => expect(log().textContent).not.toContain('Thanks'));
    expect(box().value).toBe('Add a theme\n\nAnd a menu');
    expect(document.querySelector('#assistant-go-back')).toBeNull();
  });

  it('brings the files of the message back too, and changes nothing when one cannot be read', async () => {
    const file = { id: '1-1', name: 'notes.txt', mimeType: 'text/plain', sizeBytes: 2, picture: false };
    answer({
      [CHAT]: [mine(1, 'Read this', { files: [file] }), message({ id: 2, text: 'Read.' })],
      'POST /api/assistant/messages/1/go-back': [],
    });
    const fetched = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(new Response(null, { status: 404 }));
    onTestFinished(() => fetched.mockRestore());
    await show();
    await open();
    await waitFor(() => expect(log().textContent).toContain('Read.'));
    await click(named('Go back to this message'));
    await click(getButton('Go back'));
    await waitFor(() =>
      expect(document.querySelector('#assistant-go-back')!.textContent).toContain('does not exist any more'),
    );
    expect(sent()).toHaveLength(0);
    fetched.mockResolvedValueOnce(new Response('hi'));
    await click(getButton('Go back'));
    await waitFor(() => expect(document.querySelector('#assistant-go-back')).toBeNull());
    expect(fetched).toHaveBeenLastCalledWith('/api/assistant/messages/1/files/1');
    expect(document.querySelector('.assistant-form')!.textContent).toContain('notes.txt');
    expect(box().value).toBe('Read this');
  });

  it('finds words in the chat, the newest first, and Escape closes only the search', async () => {
    answer({ [CHAT]: [mine(1, 'Zarları göster'), message({ id: 2, text: 'The **zar**ları roll.' })] });
    await show();
    await open();
    await waitFor(() => expect(log().textContent).toContain('roll'));
    await click(named('Search this chat'));
    const field = document.querySelector<HTMLInputElement>('.assistant-search input')!;
    await typeInto(field, 'zarlari');
    const count = () => document.querySelector('.assistant-search-count')!.textContent;
    expect(count()).toBe('2 of 2');
    await click(named('Older match'));
    expect(count()).toBe('1 of 2');
    await typeInto(field, 'copy');
    expect(count()).toBe('Nothing found');
    const escape = () =>
      act(async () => {
        field.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
      });
    await escape();
    expect(field.value).toBe('');
    await escape();
    expect(document.querySelector('.assistant-search')).toBeNull();
    expect(document.querySelector('.assistant-panel')).toBeTruthy();
  });

  it('finds across the parts of a line, not across two lines', () => {
    const root = document.createElement('div');
    document.body.append(root);
    onTestFinished(() => root.remove());
    root.innerHTML = '<p>one <b>tw</b>o</p><p>three</p><span class="sr-only">two</span>';
    expect(findInChat(root, 'TWO').map(String)).toEqual(['two']);
    expect(findInChat(root, 'twothree')).toEqual([]);
    expect(findInChat(root, ' ')).toEqual([]);
    expect(plainText('İĞÜŞÖÇıâ')).toBe('igusocia');
  });

  it('stays where the person reads when something new comes', async () => {
    let list = [mine(1, 'Hi'), message({ id: 2, state: 'thinking', text: '' })];
    vi.mocked(api).mockImplementation(apiRoutes({ 'GET /api/assistant': () => view(), [CHAT]: () => list }));
    await show();
    await open();
    await waitFor(() => expect(log().textContent).toContain('Hi'));
    Object.defineProperties(log(), {
      scrollHeight: { value: 2_000, configurable: true },
      clientHeight: { value: 400, configurable: true },
    });
    log().scrollTop = 300;
    await act(async () => void log().dispatchEvent(new Event('scroll', { bubbles: true })));
    list = [list[0]!, message({ id: 2, text: 'A long answer' })];
    await waitFor(() => expect(log().textContent).toContain('A long answer'), 5_000);
    expect(log().scrollTop).toBe(300);
    await click(named('Go to the newest message'));
    expect(log().scrollTop).toBe(2_000);
  });
});

it('the page never gets wider than a phone, where Firefox counts the handles of a selection', () => {
  const page = readFileSync(resolve(dirname(fileURLToPath(import.meta.url)), '../index.html'), 'utf8');
  expect(page).toMatch(/name="viewport"[^>]*minimum-scale=1/);
});
