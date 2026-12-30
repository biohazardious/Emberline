// @vitest-environment happy-dom
import type { AwayState, Run, RunQuestion, UpcomingStart } from '@emberline/protocol';
import { createElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { api } from './api';
import type * as ApiModule from './api';
import {
  apiRoutes,
  cleanup,
  click,
  getButton,
  queryButton,
  renderDom,
  settle,
  typeInto,
  waitFor,
} from './domRender';
import { agentConnected } from './components/home/FirstSteps';
import { DONE_SHOWN } from './homeGroups';
import { HomePage } from './pages/HomePage';
import { installDialog, testProject, testRun } from './testRun';
import { currentQueue } from './waitingQueue';

vi.mock('./api', async (importOriginal) => ({
  ...(await importOriginal<typeof ApiModule>()),
  api: vi.fn(),
}));
vi.mock('./components/TerminalView', () => ({
  TerminalView: ({ terminalId }: { terminalId: string }) =>
    createElement('div', { className: 'test-terminal' }, terminalId),
}));

const alpha = testProject('p1', 'Alpha');
const beta = testProject('p2', 'Beta');
const asks = (id: string, patch: Parameters<typeof testRun>[1] = {}) =>
  testRun(id, {
    state: 'waiting_input',
    attention: {
      reason: 'question',
      detail: null,
      since: '2026-12-01T10:00:00.000Z',
      occurrence: `${id}:question:e1`,
    },
    ...patch,
    status: { kind: 'needs_you', reason: 'question', ...patch.status },
  });

let providerAuth = true;
let question: RunQuestion;
let away: AwayState;
let usage: unknown;
let upcoming: UpcomingStart[];
let posts: { path: string; body: unknown }[];
const record = (path: string, answer: unknown = { ok: true }) => ({
  [`POST ${path}`]: (body: unknown) => {
    posts.push({ path, body });
    return answer;
  },
});

beforeEach(() => {
  installDialog();
  localStorage.clear();
  posts = [];
  upcoming = [];
  away = { away: null };
  usage = { authenticated: false };
  question = {
    kind: 'question',
    text: 'Which database?',
    source: 'ask_user_question',
    options: [
      { label: 'SQLite', detail: null },
      { label: 'Postgres', detail: null },
    ],
    picker: false,
    pickerChips: false,
    suggest: { available: false, reason: 'No.' },
  } as RunQuestion;
  vi.mocked(api).mockImplementation(
    apiRoutes({
      'GET /api/model-endpoints': () => [],
      'GET /api/away': () => away,
      'GET /api/upcoming': () => upcoming,
      'GET /api/factory/claude-usage': () => usage,
      ...record('/api/away/dismiss', { away: null }),
      'GET /api/factory/settings': () => ({
        enabledProviders: ['claude', 'aider'],
        providerAuth: { claude: { authenticated: providerAuth } },
      }),
      'GET /api/runs/a/question': () => question,
      'GET /api/runs/b/question': () => question,
      ...record('/api/runs/a/answer', { delivery: 'session' }),
      ...record('/api/runs/a/dismiss'),
      ...record('/api/runs/a/resume'),
      ...record('/api/runs/a/stop'),
      ...record('/api/runs/a/prompt'),
      ...record('/api/runs/b/stop'),
      ...record('/api/runs/gc', { removedRuns: 2, closedSessions: 0, prunedWorktrees: 2, keptWorktrees: [] }),
    }),
  );
});
afterEach(async () => {
  await cleanup();
  vi.mocked(api).mockReset();
});

const noop = () => undefined;
const page = (runs: Run[] | undefined, patch: Partial<Parameters<typeof HomePage>[0]> = {}) =>
  createElement(HomePage, {
    runs,
    runsLoading: false,
    runsError: null,
    onRetryRuns: () => Promise.resolve(),
    projects: [alpha, beta],
    onOpenRun: noop,
    onNewTask: noop,
    onNewProject: noop,
    onSearch: noop,
    ...patch,
  });
const textOf = () => document.body.textContent ?? '';

describe('Home: what comes up', () => {
  const start = (n: number, patch: Partial<UpcomingStart> = {}): UpcomingStart => ({
    kind: 'schedule',
    id: `j${n}`,
    title: `Job ${n}`,
    key: null,
    projectId: 'p1',
    projectName: 'Alpha',
    at: new Date(Date.now() + n * 60_000).toISOString(),
    ...patch,
  });

  it('lists schedules and tasks with a time, the first five until asked for more', async () => {
    upcoming = [
      start(1, { kind: 'task', id: 't1', key: 'EL-1', title: 'Tonight' }),
      ...[2, 3, 4, 5, 6].map((n) => start(n)),
    ];
    const { container } = await renderDom(page([testRun('a')]));
    const links = () =>
      [...container.querySelectorAll('.home-upcoming a')].map((a) => a.getAttribute('href'));
    await waitFor(() => expect(links()).toHaveLength(5));
    expect(links().slice(0, 2)).toEqual([
      '/projects/p1/tasks?ticket=t1',
      '/projects/p1/settings?tab=schedules',
    ]);
    await click(getButton('Show everything', container.querySelector('.home-rail')!));
    expect(links()).toHaveLength(6);
  });
});

describe('Home: what needs you', () => {
  it('begins with the first of what waits, in the projects shown', async () => {
    const ready = testRun('b', { status: { kind: 'ready', reason: 'finished' } });
    const { rerender } = await renderDom(page([asks('a')]));
    expect(queryButton('Go through them')).toBeNull();
    await rerender(page([ready, asks('a'), testRun('c')]));
    await click(getButton('Go through them'));
    expect(window.location.pathname).toBe('/runs/a');
    expect(currentQueue()).toEqual({ projects: null, order: ['a', 'b'] });
  });

  it('lets a question rest, and answers one that rests', async () => {
    const put = vi.fn(() => ({}));
    const routes = vi.mocked(api).getMockImplementation()!;
    vi.mocked(api).mockImplementation((path, method, body) =>
      method === 'PUT' && path === '/api/runs/a/reminder'
        ? (Promise.resolve(put(...([body] as unknown as []))) as never)
        : routes(path, method, body),
    );
    const { rerender } = await renderDom(page([asks('a')]));
    await waitFor(() => expect(textOf()).toContain('Which database?'));
    await click(getButton('Remind me later'));
    const before = Date.now();
    await click(getButton('In 15 minutes'));
    const [body] = put.mock.calls[0] as unknown as [{ at: string }];
    expect(Date.parse(body.at) - before).toBeGreaterThanOrEqual(15 * 60_000 - 1);

    const until = new Date(Date.now() + 15 * 60_000).toISOString();
    await rerender(page([asks('a', { status: { kind: 'waiting', reason: 'reminder', until } })]));
    expect(textOf()).toContain('Reminds you at');
    expect(textOf()).not.toContain('Which database?');
    await click(getButton('Answer'));
    await waitFor(() => expect(textOf()).toContain('Which database?'));
    expect(getButton('Do not wait')).toBeTruthy();
  });

  it('J and K go through the runs, and a number goes to an answer without sending it', async () => {
    await renderDom(page([asks('a'), testRun('b')]));
    await waitFor(() => expect(textOf()).toContain('Which database?'));
    const press = (key: string) =>
      (document.activeElement ?? document.body).dispatchEvent(
        new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }),
      );
    const focused = () => document.activeElement?.textContent;
    press('j');
    expect(focused()).toBe('Run a');
    press('j');
    expect(focused()).toBe('Run b');
    press('k');
    expect(focused()).toBe('Run a');
    press('2');
    expect(focused()).toBe('Postgres');
    expect(posts).toEqual([]);
    // A number in an answer is only a number.
    const box = document.querySelector<HTMLTextAreaElement>('textarea[aria-label="Your answer"]')!;
    box.focus();
    press('1');
    expect(document.activeElement).toBe(box);
  });

  it('opens the oldest question in place, and one click on an option answers it', async () => {
    await renderDom(page([asks('a')]));
    await waitFor(() => expect(textOf()).toContain('Which database?'));
    await click(getButton('SQLite'));
    await waitFor(() => expect(posts).toHaveLength(1));
    expect(posts[0]).toMatchObject({ path: '/api/runs/a/answer', body: { text: 'SQLite' } });
  });

  it('takes an answer in your own words', async () => {
    await renderDom(page([asks('a')]));
    const box = document.querySelector<HTMLTextAreaElement>('textarea[aria-label="Your answer"]')!;
    await typeInto(box, 'Use the one we have');
    await click(getButton('Send'));
    await waitFor(() => expect(posts[0]?.body).toMatchObject({ text: 'Use the one we have' }));
  });

  it('shows one question at a time; Answer on another row opens that one', async () => {
    const later = asks('b', { status: { since: '2026-12-01T11:00:00.000Z' } });
    await renderDom(page([asks('a'), later]));
    expect(document.querySelectorAll('.ask')).toHaveLength(1);
    await click(getButton('Answer'));
    const open = document.querySelector('.ask')!.closest('.home-row')!;
    expect(open.textContent).toContain('Run b');
  });

  it('keeps a half-written answer for the next time the question is open', async () => {
    const view = await renderDom(page([asks('a')]));
    const box = () => document.querySelector<HTMLTextAreaElement>('textarea[aria-label="Your answer"]');
    await typeInto(box()!, 'Use the');
    await view.rerender(page([testRun('b')]));
    expect(textOf()).toContain('Nothing needs you right now.');
    expect(document.querySelector('.home-quiet')?.closest('section')?.querySelector('h2')?.textContent).toBe(
      'Notifications',
    );
    await view.rerender(page([asks('a')]));
    expect(box()!.value).toBe('Use the');
  });

  it('sends a permission prompt to the terminal, where it has to be answered', async () => {
    question = { ...question, kind: 'permission', text: 'Allow rm?', options: [] };
    await renderDom(page([asks('a', { status: { reason: 'permission' } })]));
    await waitFor(() => expect(textOf()).toContain('Allow rm?'));
    expect(document.querySelector('a[href="/runs/a?view=terminal"]')?.textContent).toBe(
      'Answer in the terminal',
    );
    expect(document.querySelector('.ask textarea')).toBeNull();
  });

  it('a failed run can be tried again or dismissed, and says what went wrong', async () => {
    const failed = testRun('a', {
      state: 'failed',
      endedAt: '2026-12-01T10:00:00.000Z',
      resumable: true,
      status: { kind: 'needs_you', reason: 'failed', detail: 'headless_needs_auto' },
    });
    await renderDom(page([failed]));
    expect(textOf()).toContain('it needs Autonomous mode');
    await click(getButton('Try again'));
    await click(getButton('Dismiss'));
    await waitFor(() =>
      expect(posts.map((p) => p.path)).toEqual(['/api/runs/a/resume', '/api/runs/a/dismiss']),
    );
  });
});

describe('Home: while you were away', () => {
  const during = '2026-12-01T12:00:00.000Z';
  const before = '2026-12-01T08:00:00.000Z';
  const merged = testRun('m', { status: { kind: 'done', reason: 'merged_automatically', since: during } });
  const failed = testRun('f', { status: { kind: 'done', reason: 'failed_earlier', since: during } });
  const old = testRun('o', { status: { kind: 'ready', reason: 'finished', since: before } });
  const all = [asks('a', { status: { since: during } }), merged, failed, old];
  const summary = () => document.querySelector('.home-away');
  const rows = () => [...document.querySelectorAll('.home-row-title')].map((r) => r.textContent);
  beforeEach(() => {
    away = { away: { from: '2026-12-01T10:00:00.000Z', to: '2026-12-01T18:00:00.000Z' } };
  });

  it('counts what merged, failed and needs you, and lists each run once', async () => {
    await renderDom(page(all));
    await waitFor(() => expect(summary()).not.toBeNull());
    const counts = [...summary()!.querySelectorAll('li')].map((li) => li.textContent);
    expect(counts.slice(0, -1)).toEqual(['1 merged', '1 failed', '1 needs you']);
    expect(counts.at(-1)).toMatch(/^Since Dec 1, /);
    expect(rows()).toHaveLength(4);
  });

  it('leaves only those runs on the page and brings the others back', async () => {
    await renderDom(page(all));
    await waitFor(() => expect(summary()).not.toBeNull());
    await click(getButton('Show these'));
    expect(rows()).toEqual(['Run a', 'Run m', 'Run f']);
    expect(window.location.search).toBe('?away=1');
    await click(getButton('Show all runs'));
    expect(rows()).toHaveLength(4);
  });

  it('counts what was cleaned up since, and says that it is not in the list', async () => {
    away = {
      ...away,
      removed: [
        { id: 'gone', outcome: 'merged' },
        { id: 'm', outcome: 'merged' },
      ],
    };
    await renderDom(page([merged]));
    await waitFor(() => expect(summary()?.textContent).toContain('2 merged'));
    expect(summary()?.textContent).toContain('1 no longer listed');
    await click(getButton('Show these'));
    expect(rows()).toEqual(['Run m']);
  });

  it('does not say that nothing needs you while it leaves out what does', async () => {
    await renderDom(page([merged, asks('a', { status: { since: before } })]), { path: '/?away=1' });
    await waitFor(() => expect(rows()).toEqual(['Run m']));
    expect(textOf()).not.toContain('Nothing needs you');
  });

  it('is gone after Got it, with every run back', async () => {
    await renderDom(page(all), { path: '/?away=1' });
    await waitFor(() => expect(summary()).not.toBeNull());
    await click(getButton('Got it'));
    await waitFor(() => expect(summary()).toBeNull());
    expect(posts.map((p) => p.path)).toEqual(['/api/away/dismiss']);
    expect(rows()).toHaveLength(4);
  });

  it('is not there without news, in one project or on Running', async () => {
    const view = await renderDom(page([old, testRun('b')]));
    await waitFor(() => expect(rows()).toHaveLength(2));
    expect(summary()).toBeNull();
    await view.rerender(page(all, { running: true }));
    expect(summary()).toBeNull();
    await view.unmount();
    await renderDom(page(all), { path: '/?project=p1' });
    expect(summary()).toBeNull();
  });
});

describe('Home: the other groups', () => {
  it('links finished work to its review and closes work without files in place', async () => {
    const ready = { kind: 'ready', reason: 'finished' } as const;
    await renderDom(
      page([testRun('b', { status: ready }), testRun('a', { status: ready, worktreePath: '' })]),
    );
    expect(document.querySelector('a[href="/runs/b?view=changes"]')?.textContent).toBe('Review');
    await click(getButton('Mark done'));
    await waitFor(() => expect(posts[0]?.path).toBe('/api/runs/a/dismiss'));
  });

  it('says until when a run waits, and can resume it now', async () => {
    const until = new Date(Date.now() + 60_000).toISOString();
    await renderDom(page([testRun('a', { status: { kind: 'waiting', reason: 'usage_limit', until } })]));
    expect(textOf()).toContain('Usage limit, continues at');
    await click(getButton('Resume now'));
    await waitFor(() => expect(posts[0]?.path).toBe('/api/runs/a/resume'));
  });

  it(`shows ${DONE_SHOWN} finished runs until asked for all`, async () => {
    const done = Array.from({ length: DONE_SHOWN + 3 }, (_, i) =>
      testRun(`d${i}`, { status: { kind: 'done', reason: 'merged' } }),
    );
    await renderDom(page(done));
    expect(document.querySelectorAll('.home-row')).toHaveLength(DONE_SHOWN);
    await click(getButton(`Show all ${DONE_SHOWN + 3}`));
    expect(document.querySelectorAll('.home-row')).toHaveLength(DONE_SHOWN + 3);
  });

  it('shows one project when the address names it', async () => {
    await renderDom(page([testRun('a'), testRun('b', { projectId: 'p2' })]), { path: '/?project=p2' });
    expect(textOf()).toContain('Run b');
    expect(textOf()).not.toContain('Run a');
  });

  it('leads a new installation to its first task, ticking what is there', async () => {
    const onNewProject = vi.fn();
    const onNewTask = vi.fn();
    const steps = () =>
      [...document.querySelectorAll('.first-steps li')].map((li) => ({
        title: li.querySelector('h3')!.textContent,
        next: li.getAttribute('aria-current') === 'step',
      }));
    const filled = () =>
      [...document.querySelectorAll('.first-steps .btn-primary')].map((b) => b.textContent);
    providerAuth = false;
    const view = await renderDom(page([], { projects: [], onNewProject, onNewTask }));
    await waitFor(() => expect(steps()).toHaveLength(3));
    expect(steps()[0]).toEqual({ title: 'Connect an agent', next: true });
    expect(filled()).toEqual(['Sign in to an agent']);
    expect(getButton('New task', document.querySelector('.first-steps')!).disabled).toBe(true);
    await click(document.querySelector<HTMLButtonElement>('#open-project-wizard')!);
    expect(onNewProject).toHaveBeenCalled();

    // Left and picked up later: the ticks come from the server, not from this browser.
    await view.unmount();
    providerAuth = true;
    await renderDom(page([], { projects: [alpha], onNewProject, onNewTask }));
    await waitFor(() => expect(steps()).toHaveLength(3));
    expect(steps().map((s) => s.title)).toEqual([
      'Connect an agent (done)',
      'Add a project (done)',
      'Start a task',
    ]);
    await click(getButton('New task', document.querySelector('.first-steps')!));
    expect(onNewTask).toHaveBeenCalled();
  });

  it('counts a model server that answers as a connected agent', () => {
    const none = { enabledProviders: ['claude' as const] };
    expect(agentConnected(none, [])).toBe(false);
    const check = { at: '', reachable: true, problem: null };
    expect(agentConnected(none, [{ lastCheck: check }])).toBe(true);
    expect(agentConnected(none, [{ lastCheck: { ...check, problem: 'No models.' } }])).toBe(false);
  });

  it('says why there is nothing to see when the runs could not be loaded', async () => {
    const onRetryRuns = vi.fn(() => Promise.resolve());
    await renderDom(page(undefined, { runsError: new Error('core restarting'), onRetryRuns }));
    expect(textOf()).toContain('Could not load your runs');
    expect(textOf()).not.toContain('Nothing needs you');
    await click(getButton('Retry'));
    expect(onRetryRuns).toHaveBeenCalled();
  });
});

describe('Home: the bulk actions', () => {
  const openMenu = () =>
    click(document.querySelector<HTMLButtonElement>('[aria-label="More actions on Home"]')!);

  it('asks before it cleans up, and names the reach', async () => {
    await renderDom(page([testRun('a', { status: { kind: 'done', reason: 'merged' } })]), {
      path: '/?project=p1',
    });
    await openMenu();
    await click(getButton('Clean up finished runs'));
    expect(document.querySelector('[role="alertdialog"]')?.textContent).toContain('in Alpha');
    expect(posts).toEqual([]);
    await click(getButton('Clean up'));
    await waitFor(() => expect(posts[0]).toMatchObject({ path: '/api/runs/gc', body: { projectId: 'p1' } }));
  });

  it('stops only what runs, after a yes', async () => {
    const ended = testRun('b', { endedAt: '2026-12-01T10:00:00.000Z', status: { kind: 'done' } });
    await renderDom(page([testRun('a'), ended]));
    await openMenu();
    await click(getButton('Stop all runs'));
    expect(document.querySelector('[role="alertdialog"]')?.textContent).toContain(
      'Stop 1 run in every project?',
    );
    await click(getButton('Cancel'));
    expect(posts).toEqual([]);
    await openMenu();
    await click(getButton('Stop all runs'));
    await click(getButton('Stop all'));
    await waitFor(() => expect(posts.map((p) => p.path)).toEqual(['/api/runs/a/stop']));
  });
});

describe('Running', () => {
  it('shows a pane per running agent, with a line to steer it', async () => {
    const ended = testRun('c', { endedAt: '2026-12-01T10:00:00.000Z', status: { kind: 'done' } });
    await renderDom(page([testRun('a'), testRun('b'), ended], { running: true }), { path: '/running' });
    expect(document.querySelectorAll('.watch-pane')).toHaveLength(2);
    await typeInto(
      document.querySelector<HTMLInputElement>('input[aria-label="Message to Run a"]')!,
      'Go on',
    );
    await click(getButton('Send', document.querySelector('.watch-pane')!));
    await waitFor(() =>
      expect(posts[0]).toMatchObject({ path: '/api/runs/a/prompt', body: { text: 'Go on' } }),
    );
    // Finished work is Home's.
    expect(textOf()).not.toContain('Run c');
  });

  it('shows a question with its answers above the agents that work', async () => {
    await renderDom(page([asks('a'), testRun('b')], { running: true }), { path: '/running' });
    await waitFor(() => expect(textOf()).toContain('Which database?'));
    expect(getButton('Remind me later')).toBeTruthy();
    expect(document.querySelectorAll('.watch-pane')).toHaveLength(1);
    expect(document.querySelector('.watch-pane')?.textContent).toContain('Run b');
  });

  it('is a list with the agent of each run on a phone', async () => {
    const wide = window.matchMedia;
    window.matchMedia = ((query: string) => ({
      matches: query.includes('820px'),
      addEventListener: noop,
      removeEventListener: noop,
    })) as unknown as typeof window.matchMedia;
    try {
      await renderDom(page([testRun('a', { agent: 'claude', model: 'opus' })], { running: true }), {
        path: '/running',
      });
      expect(document.querySelectorAll('.watch-pane')).toHaveLength(0);
      const row = document.querySelector('.home-row')!.textContent;
      expect(row).toContain('Run a');
      expect(row).toContain('Alpha');
      expect(row).toContain('opus');
    } finally {
      window.matchMedia = wide;
    }
  });

  it('says so when nothing runs', async () => {
    await renderDom(page([], { running: true }), { path: '/running' });
    expect(textOf()).toContain('No agent is running right now.');
  });
});

describe('Home: usage', () => {
  const bucket = (totalTokens: number, outputTokens = 0) => ({
    inputTokens: 0,
    outputTokens,
    cacheReadTokens: totalTokens / 2,
    cacheCreationTokens: 0,
    totalTokens,
    turnCount: 1,
  });
  const tokens = (day: number, week: number, tokensPerSecond: number | null = null) => ({
    hourlyTokens: bucket(0),
    dailyTokens: bucket(day, day / 10),
    weeklyTokens: bucket(week),
    days: ['2026-12-22', '2026-12-23'].map((date, i) => ({ date, totalTokens: i ? day : week - day })),
    tokensPerSecond,
  });
  const window = (utilizationPercent: number, hours: number) => ({
    utilizationPercent,
    resetsAt: new Date(Date.now() + hours * 3_600_000).toISOString(),
    severity: 'normal',
  });
  const full = () => ({
    authenticated: true,
    subscriptionType: 'pro',
    fiveHour: window(42, 2),
    sevenDay: window(90, -1),
    providerTokens: {
      claude: tokens(2_000_000, 6_000_000, 54.2),
      antigravity: tokens(0, 0),
      codex: tokens(0, 1_000),
      local: tokens(0, 0),
    },
    codexLimits: null,
  });
  const card = () => document.querySelector('[aria-labelledby="home-usage"]');

  it('shows tokens, speed and limits, and only what agents reported', async () => {
    usage = full();
    await renderDom(page([testRun('a')]));
    await waitFor(() => expect(card()?.textContent).toContain('2.00M'));
    const text = card()!.textContent!;
    expect(text).toContain('Claude Pro');
    expect(text).toContain('tokens, 50% from cache');
    expect(text).toContain('54 tokens/s');
    expect(text).toContain('42% used');
    // The weekly window has started again since the report, so its 90% is out of date.
    expect(text).not.toContain('90%');
    expect(text).toContain('has reset');
    expect(text).toContain('CodexNot used in the last 24 hours');
    expect(text).not.toContain('Your own models');
    await waitFor(() => expect(card()!.textContent).toContain('do not report tokens: Aider.'));
  });

  it('tells a day by agent when its column is chosen', async () => {
    usage = full();
    await renderDom(page([testRun('a')]));
    await waitFor(() => expect(card()?.textContent).toContain('Last 7 days: 6.00M tokens'));
    await click(card()!.querySelector('button[aria-label*="22"]')!);
    expect(card()!.textContent).toContain('4.00M tokens (Claude Pro 4.00M, Codex 1.0K)');
  });

  it("shows Antigravity's limits when agy reports them", async () => {
    usage = { ...full(), antigravityQuota: { groups: [{ fiveHour: window(17, 1), sevenDay: null }] } };
    await renderDom(page([testRun('a')]));
    await waitFor(() => expect(card()?.textContent).toContain('17% used'));
  });

  it('stays away without figures, for one project and on Running', async () => {
    await renderDom(page([testRun('a')]));
    await settle();
    expect(card()).toBeNull();
    usage = full();
    await cleanup();
    await renderDom(page([testRun('a')], { running: true }));
    await settle();
    expect(card()).toBeNull();
  });
});
