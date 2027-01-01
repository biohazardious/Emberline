// @vitest-environment happy-dom
import { BROWSER_CHECK_TITLE, type StartCheck, type TestAccount } from '@emberline/protocol';
import { act, createElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { api, ApiRequestError } from './api';
import type * as ApiModule from './api';
import { NewTask } from './components/composer/NewTask';
import { startProblemText } from './components/composer/StartNotice';
import {
  apiRoutes,
  choices,
  choose,
  cleanup,
  click,
  getButton,
  pickFiles,
  renderDom,
  typeInto,
  waitFor,
  settle,
} from './domRender';
import { isTyping, type TaskPreset } from './newTask';
import { installDialog, testProject, testRun } from './testRun';

vi.mock('./api', async (importOriginal) => ({
  ...(await importOriginal<typeof ApiModule>()),
  api: vi.fn(),
}));

const projects = [testProject('p1', 'Alpha'), testProject('p2', 'Beta')];
const free: StartCheck = { route: { agent: 'claude', model: 'opus' }, problem: null, instead: null };
const ticket = { id: 't9', key: 'EL-9', projectId: 'p1' };
const run = testRun('r9');
let check: StartCheck;
let sent: { to: string; body: Record<string, unknown> }[];
let checks: string[];
let answer: () => unknown;
let accounts: TestAccount[];
const onStarted = vi.fn();
const onSaved = vi.fn();
const onClose = vi.fn();

beforeEach(() => {
  installDialog();
  localStorage.clear();
  check = free;
  sent = [];
  checks = [];
  accounts = [];
  answer = () => ({ ticket, run, startError: null });
  onStarted.mockReset();
  onSaved.mockReset();
  onClose.mockReset();
  const record = (to: string, reply: () => unknown) => (body: unknown) => {
    sent.push({ to, body: body as Record<string, unknown> });
    return reply();
  };
  const routes = apiRoutes({
    'POST /api/projects/p1/tasks': record('p1', () => answer()),
    'POST /api/projects/p2/tasks': record('p2', () => answer()),
    'POST /api/runs': record('runs', () => run),
    'PATCH /api/scheduler': record('scheduler', () => ({})),
    'POST /api/toolchain/codex/action': record('install', () => ({})),
    'GET /api/projects/p1/test-accounts': () => accounts,
    'GET /api/projects/p2/test-accounts': () => [],
    'GET /api/factory/settings': () => ({ enabledProviders: ['claude', 'codex'] }),
    'GET /api/factory/templates': () => [
      {
        id: 'bug',
        label: 'Fix a bug',
        category: 'bug',
        persona: 'qa',
        permissionMode: 'default',
        titlePlaceholder: '',
        promptTemplate: 'Steps to reproduce',
      },
    ],
  });
  vi.mocked(api).mockImplementation(((url: string, ...rest: []) => {
    if (!url.startsWith('/api/start-check')) return routes(url, ...rest);
    checks.push(url);
    return Promise.resolve(check);
  }) as typeof api);
});
afterEach(async () => {
  await cleanup();
  vi.mocked(api).mockReset();
});

const open = (preset?: TaskPreset, list = projects) =>
  renderDom(
    createElement(NewTask, {
      projects: list,
      initialProjectId: 'p1',
      preset,
      onClose,
      onStarted,
      onSaved,
    }),
  );
const box = () => document.querySelector<HTMLTextAreaElement>('#task-text')!;
const pick = (label: string, value: string) => {
  const field = [...document.querySelectorAll('label')].find((l) => l.textContent?.startsWith(label))!;
  return choose(field.querySelector<HTMLButtonElement>('.ui-select')!, value);
};

describe('New task', () => {
  it('saves a task that starts at a time, and takes no time that is over', async () => {
    answer = () => ({ ticket: { ...ticket, startAt: '2030-01-01T00:00:00Z' }, run: null, startError: null });
    await open();
    await typeInto(box(), 'Tidy up');
    await click(getButton('Start at a time…'));
    const time = document.querySelector<HTMLInputElement>('#task-start-at')!;
    await typeInto(time, '2020-01-01T10:00');
    expect(getButton('Start at this time').disabled).toBe(true);
    await typeInto(time, '2099-01-01T10:00');
    await click(getButton('Start at this time'));
    await waitFor(() => expect(onSaved).toHaveBeenCalled());
    expect(sent[0]!.body).toMatchObject({ startAt: new Date('2099-01-01T10:00').toISOString() });
    expect(onStarted).not.toHaveBeenCalled();
  });

  it('starts one agent in the open project and leads to its run', async () => {
    await open();
    expect(getButton('Start').disabled).toBe(true);
    await typeInto(box(), 'Add a dark theme');
    await click(getButton('Start'));
    await waitFor(() => expect(onStarted).toHaveBeenCalledWith(run));
    expect(sent).toMatchObject([
      { to: 'p1', body: { prompt: 'Add a dark theme', persona: 'coder', plan: false, start: true } },
    ]);
    expect(sent[0]?.body).not.toHaveProperty('agent');
  });

  it('saves it for later, in another project', async () => {
    answer = () => ({ ticket, run: null, startError: null });
    await open();
    await pick('Project', 'p2');
    await typeInto(box(), 'Fix the build');
    await click(getButton('Save for later'));
    await waitFor(() => expect(onSaved).toHaveBeenCalledWith(ticket, null));
    expect(sent).toMatchObject([{ to: 'p2', body: { start: false } }]);
  });

  it('hands over why a saved task could not start', async () => {
    answer = () => ({ ticket, run: null, startError: 'no space left' });
    await open();
    await typeInto(box(), 'Fix the build');
    await click(getButton('Start'));
    await waitFor(() => expect(onSaved).toHaveBeenCalledWith(ticket, 'no space left'));
  });

  it('does not ask which project when there is one', async () => {
    await open(undefined, projects.slice(0, 1));
    expect(document.querySelector('#task-project')).toBeNull();
  });

  it('shows what the defaults are, and sends what was picked', async () => {
    const { container } = await open();
    await waitFor(() => expect(container.textContent).toContain('Options Claude, '));
    expect(container.textContent).toContain('Coder');
    await click(container.querySelector<HTMLButtonElement>('.ui-disclosure-trigger')!);
    await settle();
    await pick('Agent', 'codex');
    await pick('Persona', 'qa');
    await pick('Permissions', 'default');
    await waitFor(() => expect(checks.at(-1)).toBe('/api/start-check?persona=qa&agent=codex&projectId=p1'));
    await typeInto(box(), 'Check the login');
    await click(getButton('Start'));
    expect(sent[0]?.body).toMatchObject({
      agent: 'codex',
      model: 'auto',
      persona: 'qa',
      permissionMode: 'default',
    });
  });

  it('plans several tasks first when asked', async () => {
    const { container } = await open();
    await click(container.querySelector<HTMLButtonElement>('.ui-disclosure-trigger')!);
    const [plan] = container.querySelectorAll<HTMLButtonElement>('[role="switch"]');
    await click(plan!);
    await click(container.querySelectorAll<HTMLButtonElement>('[role="switch"]')[1]!);
    await typeInto(box(), 'A shop');
    await click(getButton('Start'));
    expect(sent[0]?.body).toMatchObject({ plan: true, autoStart: false, persona: 'product_owner' });
  });

  it('opens an agent with nothing to do yet', async () => {
    const { container } = await open();
    await click(container.querySelector<HTMLButtonElement>('.ui-disclosure-trigger')!);
    await click(getButton('Open an empty session instead'));
    await waitFor(() => expect(onStarted).toHaveBeenCalledWith(run));
    expect(sent).toMatchObject([{ to: 'runs', body: { projectId: 'p1' } }]);
  });

  it('asks before an empty session loses attached files', async () => {
    const asked = vi.spyOn(window, 'confirm').mockReturnValue(false);
    const { container } = await open();
    await pickFiles(document.querySelector<HTMLInputElement>('input[type="file"]')!, [
      new File(['a'], 'a.txt', { type: 'text/plain' }),
    ]);
    await click(container.querySelector<HTMLButtonElement>('.ui-disclosure-trigger')!);
    await click(getButton('Open an empty session instead'));
    expect(asked).toHaveBeenCalledTimes(1);
    expect(sent).toEqual([]);
    asked.mockReturnValue(true);
    await click(getButton('Open an empty session instead'));
    await waitFor(() => expect(onStarted).toHaveBeenCalledWith(run));
    asked.mockRestore();
  });

  it('starts from files alone', async () => {
    await open();
    await pickFiles(document.querySelector<HTMLInputElement>('input[type="file"]')!, [
      new File(['x'], 'mock.png', { type: 'image/png' }),
    ]);
    await click(getButton('Start'));
    await waitFor(() => expect(sent).toHaveLength(1));
    expect(sent[0]?.body).toMatchObject({ prompt: '', attachments: [{ name: 'mock.png' }] });
  });

  it('pastes the words of a document, not the picture that is copied with them', async () => {
    await open();
    const paste = (types: string[]) => {
      const file = new File(['x'], 'image.png', { type: 'image/png' });
      const event = new Event('paste', { bubbles: true, cancelable: true });
      Object.assign(event, { clipboardData: { types, files: [file], items: [{ kind: 'file' }] } });
      act(() => void box().dispatchEvent(event));
      return event.defaultPrevented;
    };
    expect(paste(['text/plain', 'text/html', 'Files'])).toBe(false);
    expect(document.body.textContent).not.toContain('image.png');
    expect(paste(['Files'])).toBe(true);
    expect(document.body.textContent).toContain('image.png');
  });

  it('takes no more words while it is sent', async () => {
    let done = () => {};
    answer = () => new Promise((resolve) => (done = () => resolve({ ticket, run, startError: null })));
    await open();
    await typeInto(box(), 'Add a dark theme');
    await click(getButton('Start'));
    expect(box().readOnly).toBe(true);
    await waitFor(() => expect(sent).toHaveLength(1));
    done();
    await waitFor(() => expect(onStarted).toHaveBeenCalled());
  });

  it('keeps what was typed until it is started, also after a refusal', async () => {
    answer = () => {
      throw new ApiRequestError(409, 'headless_needs_auto', 'This agent needs Autonomous.');
    };
    const first = await open();
    await typeInto(box(), 'Add a dark theme');
    await click(getButton('Start'));
    await waitFor(() =>
      expect(document.querySelector('[role="alert"]')?.textContent).toContain('Autonomous'),
    );
    await first.unmount();
    await open();
    expect(box().value).toBe('Add a dark theme');
    answer = () => ({ ticket, run, startError: null });
    await click(getButton('Start'));
    await waitFor(() => expect(onStarted).toHaveBeenCalled());
    expect(localStorage.length).toBe(0);
  });

  it('keeps a draft with its mode for the project it was typed in', async () => {
    const first = await open();
    await typeInto(box(), 'An idea for Alpha');
    await click(document.querySelector<HTMLButtonElement>('.ui-disclosure-trigger')!);
    await settle();
    await pick('Permissions', 'plan');
    await first.unmount();
    const second = await open({ projectId: 'p2' });
    expect(box().value).toBe('');
    // An empty box shows what the picked project has.
    await pick('Project', 'p1');
    expect(box().value).toBe('An idea for Alpha');
    // What is typed goes along to another one.
    await pick('Project', 'p2');
    expect(box().value).toBe('An idea for Alpha');
    await second.unmount();
    const third = await open();
    expect(box().value).toBe('');
    await third.unmount();
    await open({ projectId: 'p2' });
    await click(getButton('Start'));
    await waitFor(() => expect(sent).toHaveLength(1));
    expect(sent).toMatchObject([{ to: 'p2', body: { prompt: 'An idea for Alpha', permissionMode: 'plan' } }]);
  });

  it('asks before it replaces the draft of another project, and keeps both when told not to', async () => {
    const asked = vi.spyOn(window, 'confirm').mockReturnValue(false);
    const first = await open({ projectId: 'p2' });
    await typeInto(box(), 'Waits in Beta');
    await first.unmount();
    const second = await open();
    await typeInto(box(), 'An idea for Alpha');
    await pick('Project', 'p2');
    expect(asked).toHaveBeenCalledTimes(1);
    expect(asked.mock.calls[0]![0]).toContain('"Waits in Beta"');
    expect(box().value).toBe('Waits in Beta');
    // Files stay with the text they were attached to.
    await pickFiles(document.querySelector<HTMLInputElement>('input[type="file"]')!, [
      new File(['b'], 'beta.txt', { type: 'text/plain' }),
    ]);
    await pick('Project', 'p1');
    expect(document.body.textContent).not.toContain('beta.txt');
    await pick('Project', 'p2');
    expect(document.body.textContent).toContain('beta.txt');
    asked.mockClear();
    await second.unmount();
    const third = await open();
    expect(box().value).toBe('An idea for Alpha');
    asked.mockReturnValue(true);
    await pick('Project', 'p2');
    expect(box().value).toBe('An idea for Alpha');
    await third.unmount();
    asked.mockRestore();
    await open({ projectId: 'p2' });
    expect(box().value).toBe('An idea for Alpha');
  });

  it("saves the task as a template of the person's own, and deletes one", async () => {
    const own = { id: 'own-1', label: 'Mine', category: '', titlePlaceholder: '', own: true };
    const kept = { agent: 'codex', model: 'auto', labels: ['release'] };
    const template = { ...own, ...kept, persona: 'qa', permissionMode: 'auto', promptTemplate: 'My text' };
    const routes = vi.mocked(api).getMockImplementation()!;
    vi.mocked(api).mockImplementation(((url: string, method?: string, body?: unknown) => {
      if (!url.startsWith('/api/factory/templates') || !method || method === 'GET')
        return routes(url, method as never, body);
      sent.push({ to: `${method} ${url}`, body: body as Record<string, unknown> });
      return Promise.resolve(method === 'DELETE' ? [] : [template]);
    }) as typeof api);
    vi.spyOn(window, 'confirm').mockReturnValue(true);
    await open();
    await typeInto(box(), 'Check the links\nOn every page');
    await waitFor(() => expect(document.querySelector('[aria-label="Task templates"]')).not.toBeNull());
    const menu = async (name: string) => {
      await click(document.querySelector('[aria-label="Task templates"]')!);
      const items = [...document.querySelectorAll('[role="menuitem"]')];
      await click(items.find((item) => item.textContent?.startsWith(name))!);
    };
    await menu('My templates');
    expect(document.querySelector<HTMLInputElement>('.own-templates input')!.value).toBe('Check the links');
    await click(getButton('Save as template'));
    await waitFor(() => expect(document.querySelector('.own-templates')).toBeNull());
    expect(sent).toMatchObject([
      {
        to: 'POST /api/factory/templates',
        body: {
          label: 'Check the links',
          promptTemplate: 'Check the links\nOn every page',
          persona: 'coder',
        },
      },
    ]);
    // It brings the agent and the labels it was saved with.
    await menu('Mine');
    await click(getButton('Save for later'));
    await waitFor(() => expect(sent).toHaveLength(2));
    expect(sent[1]).toMatchObject({ to: 'p1', body: { persona: 'qa', agent: 'codex', labels: ['release'] } });
    await menu('My templates');
    await click(document.querySelector('[aria-label="Delete Mine"]')!);
    await waitFor(() => expect(document.querySelector('[aria-label="Delete Mine"]')).toBeNull());
    expect(sent.at(-1)!.to).toBe('DELETE /api/factory/templates/own-1');
    vi.restoreAllMocks();
  });

  it('asks before it loses attached files or a changed prepared text', async () => {
    const close = () => click(document.querySelector('.modal-head button')!);
    const asked = vi.spyOn(window, 'confirm').mockReturnValue(false);
    await open();
    await typeInto(box(), 'Kept as a draft');
    await close();
    expect(asked).not.toHaveBeenCalled();
    expect(onClose).toHaveBeenCalledTimes(1);
    await pickFiles(document.querySelector<HTMLInputElement>('input[type="file"]')!, [
      new File(['a'], 'a.txt', { type: 'text/plain' }),
    ]);
    await close();
    expect(asked).toHaveBeenCalledTimes(1);
    expect(onClose).toHaveBeenCalledTimes(1);
    asked.mockReturnValue(true);
    await close();
    expect(onClose).toHaveBeenCalledTimes(2);
    await cleanup();

    asked.mockClear();
    await open({ text: 'Fix a console error' });
    await close();
    expect(asked).not.toHaveBeenCalled();
    await typeInto(box(), 'Fix two');
    await close();
    expect(asked).toHaveBeenCalledTimes(1);
    asked.mockRestore();
  });

  it('takes a prepared text without touching the draft', async () => {
    localStorage.setItem('emberline:new-task', 'My own idea');
    await open({ text: 'Fix a console error', persona: 'qa' });
    expect(box().value).toBe('Fix a console error');
    await click(getButton('Start'));
    await waitFor(() => expect(onStarted).toHaveBeenCalled());
    expect(sent[0]?.body).toMatchObject({ persona: 'qa' });
    expect(localStorage.getItem('emberline:new-task')).toBe('My own idea');
  });
});

describe('a check of the app in the browser', () => {
  const account = (id: string, name: string): TestAccount => ({
    id,
    name,
    username: id,
    note: '',
    hasPassword: true,
  });
  const text = `${BROWSER_CHECK_TITLE}\nCheck the app`;
  const field = () => document.querySelector<HTMLButtonElement>('.test-account-field .ui-select');

  it('says which test account it signs in as, and takes another', async () => {
    accounts = [account('a1', 'Admin'), account('a2', 'Employee')];
    await open({ text });
    await waitFor(() => expect(field()?.value).toBe('a1'));
    expect((await choices(field()!)).map((o) => o.label)).toEqual([
      'Admin',
      'Employee',
      'Each account in turn',
      'No account',
    ]);
    await pick('Signs in as', 'a2');
    await click(getButton('Start'));
    expect(sent[0]?.body).toMatchObject({ testAccount: 'a2' });
  });

  it('leads to the settings when none is saved', async () => {
    await open({ text });
    await waitFor(() => expect(document.querySelector('.test-account-none a')).not.toBeNull());
    expect(document.querySelector('.test-account-none a')?.getAttribute('href')).toContain('test-accounts');
  });

  it('is the only task that asks', async () => {
    accounts = [account('a1', 'Admin')];
    await open({ text: 'Add a dark theme' });
    expect(document.querySelector('.test-account-field')).toBeNull();
    await click(getButton('Start'));
    expect(sent[0]?.body).not.toHaveProperty('testAccount');
  });
});

describe('a task that cannot start now', () => {
  const at = Date.parse('2026-12-22T10:00:00');
  const why = (problem: StartCheck['problem'], agent: 'claude' | 'codex' = 'claude') =>
    startProblemText({ route: { agent, model: 'auto' }, problem, instead: null }, at);

  it('says why in one sentence', () => {
    expect(why(null)).toBeNull();
    expect(why({ kind: 'usage_limit', until: new Date(at + 3_600_000).toISOString() })).toMatch(
      /^This task will wait until 11:00.*Claude has reached its usage limit\.$/,
    );
    expect(why({ kind: 'usage_limit', until: null })).toContain('has not said when it resets');
    expect(why({ kind: 'not_installed', installing: false, error: null }, 'codex')).toBe(
      "Codex is not installed, so this task can't run yet.",
    );
    expect(why({ kind: 'signed_out' })).toContain('not signed in');
    expect(why({ kind: 'no_slot', max: 2, canRaise: true })).toContain('All 2 are in use');
  });

  it('switches to an agent that can', async () => {
    check = {
      ...free,
      problem: { kind: 'usage_limit', until: null },
      instead: { agent: 'codex', model: 'auto' },
    };
    await open();
    await waitFor(() => expect(getButton('Use Codex instead')).toBeTruthy());
    await click(getButton('Use Codex instead'));
    await waitFor(() => expect(checks.at(-1)).toContain('agent=codex'));
  });

  it('frees a slot and installs a CLI in place', async () => {
    check = { ...free, problem: { kind: 'no_slot', max: 2, canRaise: true } };
    const first = await open();
    await waitFor(() => expect(getButton('Allow 3 at once')).toBeTruthy());
    await click(getButton('Allow 3 at once'));
    expect(sent).toMatchObject([{ to: 'scheduler', body: { maxConcurrentRuns: 3 } }]);
    await first.unmount();
    check = {
      ...free,
      route: { agent: 'codex', model: 'auto' },
      problem: { kind: 'not_installed', installing: false, error: null },
    };
    await open();
    await waitFor(() => expect(getButton('Install Codex')).toBeTruthy());
    await click(getButton('Install Codex'));
    expect(sent[1]).toMatchObject({ to: 'install', body: { action: 'install' } });
  });
});

it('typing the letter n in a field is no shortcut', () => {
  const field = document.createElement('textarea');
  expect(isTyping(field)).toBe(true);
  expect(isTyping(document.createElement('button'))).toBe(false);
  expect(isTyping(null)).toBe(false);
});
