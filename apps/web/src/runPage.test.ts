// @vitest-environment happy-dom
import {
  type DiffFile,
  GROUP_CONTEXT_HEADING,
  GROUP_CONTEXT_INTRO,
  HANDOFF_CLOSING,
  HANDOFF_SAME_AGENT,
  PROJECT_SUMMARY_HEADING,
  type Run,
  type RunQuestion,
  type RunTimeline,
  type Ticket,
} from '@emberline/protocol';
import { createElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { api, ApiRequestError, UnreachableError } from './api';
import type * as ApiModule from './api';
import { apiRoutes, cleanup, click, getButton, queryButton, renderDom, typeInto, waitFor } from './domRender';
import { RunPage } from './pages/RunPage';
import { TerminalPage } from './pages/TerminalPage';
import { testRun } from './testRun';
import { setQueue } from './waitingQueue';

vi.mock('./api', async (importOriginal) => ({
  ...(await importOriginal<typeof ApiModule>()),
  api: vi.fn(),
}));
vi.mock('./components/TerminalView', () => ({
  TerminalView: ({ watch }: { watch?: boolean }) =>
    createElement('div', { className: 'test-terminal', 'data-watch': String(watch === true) }),
}));
vi.mock('./components/review/ChangesView', () => ({
  ChangesView: ({ merge }: { merge: { merge: () => void } }) =>
    createElement('button', { type: 'button', onClick: () => merge.merge() }, 'Merge'),
}));

const task = { id: 't1', projectId: 'p1', key: 'EL-1', title: 'Login', status: 'review' };
let run: Run;
let runs: Run[];
let timeline: RunTimeline;
let files: Partial<DiffFile>[];
let merge: () => unknown;
let question: RunQuestion;
let posts: { path: string; body: unknown }[];

const record = (method: string, path: string, answer: () => unknown = () => ({ ok: true })) => ({
  [`${method} ${path}`]: (body: unknown) => {
    posts.push({ path, body });
    return answer();
  },
});

beforeEach(() => {
  localStorage.clear();
  posts = [];
  files = [];
  merge = () => ({
    ok: true,
    runId: 'a',
    summary: 'Merged into main',
    conflicts: [],
    autoResolved: [],
    resolution: null,
  });
  question = {
    kind: 'question',
    text: 'Which database?',
    source: 'ask_user_question',
    options: [{ label: 'SQLite', detail: null }],
    picker: false,
    pickerChips: false,
    suggest: { available: true, reason: null },
  };
  timeline = {
    source: 'log',
    logUnreadable: null,
    branch: 'conversation',
    turnsOmitted: 0,
    turns: [
      {
        id: '1',
        prompt: 'Fix the login',
        startedAt: '2026-12-01T10:00:00.000Z',
        endedAt: '2026-12-01T10:03:00.000Z',
        steps: [
          {
            id: 's1',
            kind: 'command',
            text: 'pnpm test',
            state: 'failed',
            check: 'test',
            output: '1 failed',
            at: null,
          },
        ],
        stepsOmitted: 0,
        counts: { command: 1 },
        answer: 'Done with **care**.',
        error: null,
        files: ['src/login.ts'],
        contextTokens: 24_000,
        point: null,
      },
    ],
  };
});
afterEach(async () => {
  await cleanup();
  setQueue(null);
  vi.mocked(api).mockReset();
});

async function open(patch: Parameters<typeof testRun>[1], path = '/runs/a', others: Run[] = []) {
  run = testRun('a', patch);
  runs = [run, ...others];
  vi.mocked(api).mockImplementation(
    apiRoutes({
      'GET /api/runs': () => runs,
      'GET /api/runs/a': () => ({ ...run, events: [], finalMessage: null, lastScreen: null }),
      'GET /api/runs/a/timeline?have=': () => ({ kind: 'whole', version: '1', timeline }),
      'GET /api/runs/a/question': () => question,
      'GET /api/runs/a/review': () => ({ comments: [], viewed: [], blockingOpen: 0, carriedBlocking: null }),
      'GET /api/runs/a/diff?scope=branch': () => ({ files }),
      'GET /api/runs/a/build-outputs': () => ({ worktreePath: '/w/a', outputs: [] }),
      'GET /api/projects/p1/tickets': () => [{ ...task, labels: [] as string[] } as Ticket],
      'GET /api/terminals': () => [{ id: 'term-a', title: 'Run a', runId: 'a' }],
      ...record('POST', '/api/runs/a/branch', () => testRun('b')),
      ...record('POST', '/api/runs/a/answer', () => ({ delivery: 'session' })),
      ...record('POST', '/api/runs/a/dismiss'),
      ...record('POST', '/api/runs/a/prompt'),
      ...record('POST', '/api/runs/a/stop'),
      ...record('POST', '/api/tickets/t1/prompt'),
      'PATCH /api/tickets/t1': (body: unknown) => {
        posts.push({ path: '/api/tickets/t1', body });
        return { ...task, labels: [], ...(body as object) };
      },
      ...record('POST', '/api/projects/p1/sync-worktree', () => merge()),
    }),
  );
  const view = await renderDom(createElement(RunPage, { id: 'a', projectName: () => 'Shop' }), { path });
  await waitFor(() => expect(document.querySelector('h1')).not.toBeNull());
  return view;
}
const text = () => document.body.textContent ?? '';
const primary = () =>
  [...document.querySelectorAll('.page-frame-head .btn-primary')].map((b) => b.textContent);
const ready = { kind: 'ready', reason: 'finished' } as const;

describe('the run page: one action per status', () => {
  it('a working run has none, and can be stopped', async () => {
    await open({});
    expect(primary()).toEqual([]);
    await click(document.querySelector('[aria-label="More actions for this run"]')!);
    await click(getButton('Stop run'));
    await waitFor(() => expect(posts[0]?.path).toBe('/api/runs/a/stop'));
  });

  it('a plan is read in the activity and sent back with what to change', async () => {
    question = {
      ...question,
      kind: 'permission',
      text: 'Would you like to proceed?',
      source: 'screen',
      options: [{ label: 'Yes, and use auto mode', detail: null }],
      picker: true,
      pickerChips: true,
      plan: '# The plan',
    };
    timeline.turns[0] = { ...timeline.turns[0]!, answer: null, endedAt: null, plan: '# The plan' };
    await open({
      status: { kind: 'needs_you', reason: 'permission' },
      attention: { reason: 'permission', detail: null, since: '2026-12-01T10:00:00.000Z', occurrence: 'a:1' },
    });
    await waitFor(() => getButton(/Yes, and use auto mode/));
    // Once: beside the answer box it can be read already.
    const headings = [...document.querySelectorAll('h1, h2, h3, h4')];
    expect(headings.filter((h) => h.textContent === 'The plan')).toHaveLength(1);
    expect(document.querySelector('textarea')?.placeholder).toBe('Say what to change in the plan');
  });

  it('a question is answered from the pin, with the options the agent gave', async () => {
    await open({
      state: 'waiting_input',
      status: { kind: 'needs_you', reason: 'question' },
      attention: { reason: 'question', detail: null, since: '2026-12-01T10:00:00.000Z', occurrence: 'a:1' },
    });
    expect(primary()).toEqual(['Answer']);
    await waitFor(() => expect(text()).toContain('Which database?'));
    // One box at a time: the answer goes where the question is.
    expect(document.querySelector('#run-message')).toBeNull();
    expect(queryButton('Suggest an answer')).not.toBeNull();
    await click(getButton('SQLite'));
    await waitFor(() =>
      expect(posts[0]).toMatchObject({ path: '/api/runs/a/answer', body: { text: 'SQLite' } }),
    );
  });

  it('goes to the next one by itself while the person goes through them, but not from a begun message', async () => {
    const waits = { kind: 'needs_you', reason: 'question' } as const;
    const attention = {
      reason: 'question',
      detail: null,
      since: '2026-12-01T10:00:00.000Z',
      occurrence: 'a:1',
    } as const;
    const other = testRun('b', { status: waits, attention: { ...attention, occurrence: 'b:1' } });
    setQueue({ projects: null, order: ['a', 'b'] });
    const { client } = await open({ state: 'waiting_input', status: waits, attention }, '/runs/a', [other]);
    const strip = () => document.querySelector('.queue-strip')?.textContent ?? '';
    await waitFor(() => expect(strip()).toContain('1 of 2 waiting for you'));
    expect(getButton('Previous one').disabled).toBe(true);
    run = testRun('a');
    runs = [run, other];
    await client.invalidateQueries();
    await waitFor(() => expect(strip()).toContain('One more run'));
    expect(document.querySelector('.run-next')).toBeNull();
    await waitFor(() => expect(document.querySelector('#run-message')).not.toBeNull());
    const box = document.querySelector<HTMLTextAreaElement>('#run-message')!;
    await typeInto(box, 'one more thing');
    await new Promise((resolve) => setTimeout(resolve, 1_500));
    expect(window.location.pathname).toBe('/runs/a');
    await typeInto(box, '');
    await waitFor(() => expect(window.location.pathname).toBe('/runs/b'));
  });

  it('offers the next run that waits, once this one has its answer', async () => {
    const waits = { kind: 'needs_you', reason: 'question' } as const;
    const attention = {
      reason: 'question',
      detail: null,
      since: '2026-12-01T10:00:00.000Z',
      occurrence: 'a:1',
    } as const;
    const other = testRun('b', { status: waits, attention: { ...attention, occurrence: 'b:1' } });
    const { client } = await open({ state: 'waiting_input', status: waits, attention }, '/runs/a', [other]);
    await waitFor(() => expect(queryButton('SQLite')).not.toBeNull());
    expect(document.querySelector('.run-next')).toBeNull();
    run = testRun('a');
    runs = [run, other];
    await client.invalidateQueries();
    await waitFor(() =>
      expect(document.querySelector('.run-next')?.textContent ?? '').toContain('One more run'),
    );
    expect(document.querySelector('.run-next a')?.getAttribute('href')).toBe('/runs/b?view=activity');
  });

  it('shows the own words of a message, and what Emberline added on request', async () => {
    timeline.turns[0]!.prompt = `Fix the login\n\n${PROJECT_SUMMARY_HEADING}\nA shop.`;
    await open({ status: ready });
    await waitFor(() => expect(text()).toContain('Fix the login'));
    expect(text()).not.toContain('A shop.');
    await click(getButton('Show what Emberline added'));
    expect(text()).toContain('A shop.');
  });

  it('shows what a person asked of a new session, and names a handoff alone as from Emberline', async () => {
    const handoff = `${HANDOFF_SAME_AGENT} (the session ended).\n\n## Task\n\nT-1\n\n${HANDOFF_CLOSING}`;
    timeline.turns[0]!.prompt = `${handoff}\n\nUse tabs`;
    const { client } = await open({ status: ready });
    await waitFor(() => expect(text()).toContain('Use tabs'));
    expect(text()).not.toContain(HANDOFF_SAME_AGENT);
    expect(text()).not.toContain('Emberline asked the agent');
    await click(getButton('Show what Emberline added'));
    expect(text()).toContain(HANDOFF_SAME_AGENT);
    timeline.turns[0] = { ...timeline.turns[0]!, prompt: handoff };
    await client.invalidateQueries();
    await waitFor(() => expect(text()).toContain('Emberline asked the agent'));
  });

  it('counts what it told about the group as added by Emberline, also without a project summary', async () => {
    timeline.turns[0]!.prompt = `Fix the login\n\n${GROUP_CONTEXT_HEADING}\n\n${GROUP_CONTEXT_INTRO} Prices are in cents.`;
    await open({ status: ready });
    await waitFor(() => expect(text()).toContain('Fix the login'));
    expect(text()).not.toContain('Related projects');
    await click(getButton('Show what Emberline added'));
    expect(text()).toContain('Prices are in cents.');
  });

  it('finished work with changes leads to them, and there to the merge', async () => {
    files = [{ path: 'src/login.ts' }];
    await open({ status: ready, ticketId: 't1' });
    await waitFor(() => expect(primary()).toEqual(['Review']));
    // Its turn is over: there is nothing to stop.
    await click(document.querySelector('[aria-label="More actions for this run"]')!);
    expect(queryButton('Stop run')).toBeNull();
    await click(document.querySelector('.page-frame-head a.btn-primary')!);
    // The changes say themselves what comes next.
    await waitFor(() => expect(queryButton('Merge')).not.toBeNull());
    expect(primary()).toEqual([]);
    await click(getButton('Merge'));
    await waitFor(() => expect(posts).toHaveLength(2));
    expect(posts).toEqual([
      { path: '/api/projects/p1/sync-worktree', body: { runId: 'a' } },
      { path: '/api/tickets/t1', body: { status: 'done' } },
    ]);
  });

  it('a merge that conflicts says where, and prepares the message that asks the agent to solve it', async () => {
    files = [{ path: 'src/login.ts' }];
    merge = () => ({
      ok: false,
      runId: 'a',
      summary: 'Conflicts',
      conflicts: ['src/login.ts'],
      autoResolved: [],
      resolution: 'manual',
    });
    await open({ status: ready, ticketId: 't1' }, '/runs/a?view=changes');
    await waitFor(() => expect(queryButton('Merge')).not.toBeNull());
    await click(getButton('Merge'));
    await waitFor(() => expect(text()).toContain('conflicted: src/login.ts'));
    expect(posts.map((p) => p.path)).toEqual(['/api/projects/p1/sync-worktree']);
    await click(getButton('Resolve and merge'));
    await waitFor(() =>
      expect(document.querySelector<HTMLTextAreaElement>('#run-message')?.value).toContain(
        'Merge main into your branch',
      ),
    );
  });

  it('finished work without changes is marked done', async () => {
    await open({ status: ready });
    await waitFor(() => expect(primary()).toEqual(['Mark done']));
    await click(getButton('Mark done'));
    await waitFor(() => expect(posts[0]?.path).toBe('/api/runs/a/dismiss'));
  });
});

describe('the run page: labels of its task', () => {
  it('shows them and changes them there: a task that has run opens on this page', async () => {
    await open({ status: ready, ticketId: 't1' });
    await waitFor(() => expect(text()).toContain('Add label'));
    await click(getButton('Add label'));
    const field = document.querySelector<HTMLInputElement>('#run-labels-field')!;
    await typeInto(field, 'Bug,');
    await waitFor(() => expect(document.querySelector('.run-labels')?.textContent).toBe('Bug'));
    expect(posts).toContainEqual({ path: '/api/tickets/t1', body: { labels: ['Bug'] } });
  });
});

describe('the run page: Activity', () => {
  it('shows the message, one line of work, the answer as text with emphasis, and a failure opened', async () => {
    await open({ status: ready });
    await waitFor(() => expect(text()).toContain('Fix the login'));
    expect(text()).toContain('Worked for 3m, ran 1 command');
    expect(document.querySelector('.markdown strong, .md strong')?.textContent).toBe('care');
    expect(document.querySelector('.turn-check pre')?.textContent).toBe('1 failed');
    expect(text()).toContain('1 changed file');
  });

  it("opens the terminal, and says why, when the agent's log can't be read", async () => {
    timeline = { source: 'hooks', logUnreadable: 'failed', turnsOmitted: 0, turns: [], branch: 'summary' };
    await open({});
    await waitFor(() => expect(document.querySelector('.test-terminal')).not.toBeNull());
    expect(text()).toContain("can't be shown");
    expect(document.querySelector('[aria-current="page"]')?.textContent).toBe('Terminal');
  });
});

describe('the run page: branching', () => {
  const branchable = (branch: RunTimeline['branch']): RunTimeline => ({
    ...timeline,
    branch,
    turns: [{ ...timeline.turns[0]!, point: 7 }],
  });

  it('starts another try from an answer, and says what that reads again', async () => {
    timeline = branchable('conversation');
    await open({ status: ready });
    await waitFor(() => expect(queryButton('Branch from here')).not.toBeNull());
    await click(getButton('Branch from here'));
    expect(text()).toContain('about 24.0K tokens');
    await typeInto(document.querySelector<HTMLTextAreaElement>('#branch textarea')!, ' Use chips ');
    await click(getButton('Start branch'));
    await waitFor(() =>
      expect(posts).toEqual([{ path: '/api/runs/a/branch', body: { point: 7, prompt: 'Use chips' } }]),
    );
  });

  it('says when the agent gets a summary, and offers nothing where there is no saved point', async () => {
    await open({ status: ready });
    await waitFor(() => expect(text()).toContain('Fix the login'));
    expect(queryButton('Branch from here')).toBeNull();
    await cleanup();
    timeline = branchable('summary');
    await open({ status: ready });
    await waitFor(() => expect(queryButton('Branch from here')).not.toBeNull());
    await click(getButton('Branch from here'));
    expect(text()).toContain("can't go back to an earlier point");
  });
});

describe('the run page: writing to the agent', () => {
  it('goes through the task while the run is its newest one', async () => {
    await open({ ticketId: 't1' });
    await waitFor(() => expect(text()).toContain('EL-1'));
    await typeInto(document.querySelector<HTMLTextAreaElement>('#run-message')!, 'Also the tests');
    await click(getButton('Send'));
    await waitFor(() =>
      expect(posts).toEqual([{ path: '/api/tickets/t1/prompt', body: { text: 'Also the tests' } }]),
    );
  });

  it('goes to the run itself when the task has a newer one', async () => {
    const newer = testRun('b', { ticketId: 't1', createdAt: '2026-12-02T09:00:00.000Z' });
    await open({ ticketId: 't1' }, '/runs/a', [newer]);
    await waitFor(() => expect(text()).toContain('EL-1'));
    await typeInto(document.querySelector<HTMLTextAreaElement>('#run-message')!, 'Go on');
    await click(getButton('Send'));
    await waitFor(() => expect(posts[0]?.path).toBe('/api/runs/a/prompt'));
  });

  it('keeps what was typed over a reload', async () => {
    await open({});
    await typeInto(document.querySelector<HTMLTextAreaElement>('#run-message')!, 'half a thou');
    await cleanup();
    await open({});
    expect(document.querySelector<HTMLTextAreaElement>('#run-message')!.value).toBe('half a thou');
  });
});

describe('the run page: Terminal', () => {
  it('only watches, so the session keeps its size', async () => {
    await open({}, '/runs/a?view=terminal');
    await waitFor(() =>
      expect(document.querySelector('.test-terminal')?.getAttribute('data-watch')).toBe('true'),
    );
  });

  it("an agent's old terminal address leads to its run", async () => {
    await open({});
    await cleanup();
    await renderDom(createElement(TerminalPage, { id: 'term-a' }), { path: '/terminals/term-a' });
    await waitFor(() => expect(location.pathname + location.search).toBe('/runs/a?view=terminal'));
    expect(document.querySelector('.test-terminal')).toBeNull();
  });
});

it('a run that is gone says so', async () => {
  vi.mocked(api).mockImplementation(apiRoutes({ 'GET /api/runs': () => [] }));
  await renderDom(createElement(RunPage, { id: 'x', projectName: () => undefined }), { path: '/runs/x' });
  await waitFor(() => expect(text()).toContain('This run does not exist any more.'));
});

it('a run that could not be loaded is not called gone', async () => {
  let down = true;
  vi.mocked(api).mockImplementation(
    apiRoutes({
      'GET /api/runs': () => [],
      'GET /api/runs/x': () => {
        if (down) throw new UnreachableError();
        throw new ApiRequestError(404, 'not_found', 'no such run');
      },
    }),
  );
  await renderDom(createElement(RunPage, { id: 'x', projectName: () => undefined }), { path: '/runs/x' });
  await waitFor(() => expect(text()).toContain('Emberline cannot be reached.'), 5_000);
  expect(text()).not.toContain('does not exist');
  down = false;
  await click(getButton('Retry'));
  await waitFor(() => expect(text()).toContain('This run does not exist any more.'), 5_000);
});
