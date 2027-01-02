// @vitest-environment happy-dom
import type {
  AnalysesView,
  Analysis,
  AnalysisFinding,
  AnalysisIssues,
  AnalysisStep,
  AnalysisSummary,
} from '@emberline/protocol';
import { createElement } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { api } from './api';
import type * as ApiModule from './api';
import { progressText, replacements, reportTitle } from './analysisText';
import { apiRoutes, cleanup, click, getButton, queryButton, renderDom, typeInto, waitFor } from './domRender';
import { AnalysisPage } from './pages/AnalysisPage';

vi.mock('./api', async (importOriginal) => ({
  ...(await importOriginal<typeof ApiModule>()),
  api: vi.fn(),
}));
afterEach(cleanup);

const LIST = '/api/projects/p1/analyses';
const step = (fields: Partial<AnalysisStep> = {}): AnalysisStep => ({
  topic: 'packages',
  state: 'done',
  found: 0,
  error: null,
  by: 'Trivy',
  ...fields,
});
const summary = (fields: Partial<AnalysisSummary> = {}): AnalysisSummary => ({
  id: 4,
  state: 'done',
  steps: [step()],
  counts: { urgent: 0, important: 0, minor: 0 },
  fresh: null,
  ideas: 0,
  falseAlarms: 0,
  closed: null,
  tokens: 0,
  scheduled: false,
  createdAt: '2026-12-28T10:00:00.000Z',
  finishedAt: '2026-12-28T10:05:00.000Z',
  ...fields,
});
const finding = (fields: Partial<AnalysisFinding> = {}): AnalysisFinding => ({
  id: 1,
  topic: 'security',
  area: 'security',
  level: 'urgent',
  problem: 'Anyone can open an order.',
  fix: 'Check who asks.',
  why: 'The number is enough.',
  file: 'src/orders.ts',
  line: 48,
  detail: '',
  by: 'Claude',
  sensitive: true,
  hidden: false,
  leftReason: null,
  fresh: null,
  falseAlarm: false,
  judge: null,
  alarmReason: null,
  task: null,
  issue: null,
  ...fields,
});
const view = (fields: Partial<AnalysesView> = {}): AnalysesView => ({
  analyses: [],
  agents: [{ agent: 'claude', models: [{ id: 'opus', label: 'Opus' }] }],
  automatic: 'Claude Opus',
  settings: {
    scheduled: false,
    cron: '0 3 * * 1',
    topics: null,
    maxFindings: 25,
    scope: 'changes',
    nextAt: null,
    timeZone: 'UTC',
  },
  canCompare: false,
  last: null,
  ...fields,
});

it('says once which parts another agent did than the one asked', () => {
  const step = (topic: 'bugs' | 'ui' | 'speed', passed?: { name: string; why: string }[]) => ({
    topic,
    state: 'done' as const,
    found: 0,
    error: null,
    by: 'Claude Opus',
    passed,
  });
  const asked = [{ name: 'AGY', why: 'AGY timed out' }];
  expect(replacements([step('bugs', asked), step('ui', asked), step('speed')])).toEqual([
    { parts: 'Bugs, Design and use', by: 'Claude Opus', instead: 'AGY', reasons: ['AGY timed out'] },
  ]);
});

/** The bodies that were sent, by their address. */
const sent: Record<string, unknown> = {};
const show = async (routes: Record<string, unknown>, path = '/projects/p1/analysis') => {
  for (const key of Object.keys(sent)) delete sent[key];
  const answer = apiRoutes(
    Object.fromEntries(
      Object.entries({ 'GET /api/projects': [], ...routes }).map(([route, value]) => [
        route,
        typeof value === 'function' ? (value as () => unknown) : () => value,
      ]),
    ),
  );
  vi.mocked(api).mockImplementation((async (url: string, method = 'GET', body?: unknown) => {
    if (method !== 'GET') sent[`${method} ${url}`] = body;
    return answer(url, method as 'GET', body);
  }) as typeof api);
  return (await renderDom(createElement(AnalysisPage, { projectId: 'p1' }), { path })).container;
};
const report = (findings: AnalysisFinding[], issues: AnalysisIssues, fields: Partial<Analysis> = {}) => {
  const standing = findings.filter((f) => !f.hidden && !f.falseAlarm);
  const count = (level: string) => standing.filter((f) => f.level === level && f.area !== 'ideas').length;
  const one = summary({
    counts: { urgent: count('urgent'), important: count('important'), minor: count('minor') },
    ideas: standing.filter((f) => f.area === 'ideas').length,
    falseAlarms: findings.filter((f) => f.falseAlarm).length,
    ...fields,
  });
  return {
    [`GET ${LIST}`]: view({ analyses: [one] }),
    [`GET ${LIST}/4`]: { ...one, findings, dayLimit: false },
    'GET /api/projects/p1/analysis-issues': issues,
  };
};

describe('choosing', () => {
  it('begins with everything, and starts what is left', async () => {
    const started = summary({ state: 'running', steps: [step({ state: 'waiting' })] });
    const analyses: AnalysisSummary[] = [];
    const container = await show({
      [`GET ${LIST}`]: () => view({ analyses: [...analyses] }),
      [`POST ${LIST}`]: () => (analyses.push(started), started),
    });
    await waitFor(() => expect(getButton('Start 8 analyses')).toBeTruthy());
    expect(container.textContent).toContain('writes down 25 new findings at most');
    await click(getButton('Clear selection'));
    expect(container.textContent).not.toContain('new findings at most');
    expect(getButton('Choose at least one').disabled).toBe(true);
    expect(container.textContent).not.toContain('Agent:');
    await click(container.querySelectorAll('input[type=checkbox]')[1]!);
    expect(container.textContent).toContain('Agent: Claude Opus');
    await click(getButton('Nothing, I choose myself'));
    await click(container.querySelectorAll('[role=option]')[1]!);
    await click(getButton('Start 1 analysis'));
    expect(sent[`POST ${LIST}`]).toEqual({
      topics: ['keys'],
      explain: true,
      route: null,
      startWork: 'urgent',
      scope: 'changes',
    });
    await waitFor(() => expect(container.textContent).toContain('Looking at your project'));
  });

  it('asks how much to read once there is something to compare with', async () => {
    const container = await show(
      {
        [`GET ${LIST}`]: view({ analyses: [summary()], canCompare: true }),
        [`POST ${LIST}`]: summary({ state: 'running' }),
      },
      '/projects/p1/analysis?new=1',
    );
    await waitFor(() => expect(container.querySelectorAll('input[type=radio]')).toHaveLength(2));
    await click(container.querySelectorAll('input[type=radio]')[1]!);
    await click(getButton('Start 8 analyses'));
    expect(sent[`POST ${LIST}`]).toMatchObject({ scope: 'full' });
  });

  it('offers only the scans without an agent', async () => {
    const container = await show({ [`GET ${LIST}`]: view({ agents: [], automatic: null }) });
    await waitFor(() => expect(getButton('Start 3 analyses')).toBeTruthy());
    expect(container.textContent).toContain('This needs an agent that is ready.');
    expect(container.textContent).not.toContain('explains the scans');
    expect(container.querySelectorAll('input:disabled')).toHaveLength(5);
  });
});

describe('the report', () => {
  const GITHUB = { provider: 'GitHub', public: true };

  it('is short, and tells more when a finding is pressed', async () => {
    const container = await show(
      report(
        [finding(), finding({ id: 2, level: 'minor', area: 'ideas', topic: 'ideas', sensitive: false })],
        GITHUB,
      ),
    );
    await waitFor(() => expect(container.textContent).toContain('1 thing is urgent.'));
    expect(container.textContent).not.toContain('The number is enough.');
    await click(container.querySelector('.analysis-finding-main')!);
    expect(container.textContent).toContain('The number is enough.');
    expect(container.querySelector('a.mono')?.getAttribute('href')).toBe(
      '/projects/p1/code?file=src%2Forders.ts',
    );
    // A suggestion is listed apart, and one topic stands alone.
    expect(container.textContent).toContain('1 suggestion is listed below.');
    expect(container.querySelectorAll('article')).toHaveLength(2);
    await click(getButton(/^Security/));
    expect(container.querySelectorAll('article')).toHaveLength(1);
  });

  it('warns before a security hole goes where everyone reads it', async () => {
    const routes = report([finding()], GITHUB);
    const container = await show({
      ...routes,
      [`POST ${LIST}/4/findings/1/issue`]: {
        ...summary(),
        findings: [finding({ issue: { number: 7, url: 'https://github.com/o/r/issues/7' } })],
      },
    });
    await waitFor(() => expect(container.querySelector('article')).toBeTruthy());
    await click(container.querySelector('.analysis-finding-main')!);
    await waitFor(() => expect(container.textContent).toContain('This repository is public.'));
    await click(getButton('Open GitHub issue anyway'));
    expect(sent[`POST ${LIST}/4/findings/1/issue`]).toEqual({ publicOk: true });
    await waitFor(() => expect(container.textContent).toContain('Issue #7'));
  });

  it('does not warn in a private one, and offers no issue without a server', async () => {
    let container = await show(report([finding()], { provider: 'GitLab', public: false }));
    await waitFor(() => expect(container.querySelector('article')).toBeTruthy());
    await click(container.querySelector('.analysis-finding-main')!);
    await waitFor(() => expect(getButton('Open GitLab issue')).toBeTruthy());
    expect(container.querySelector('.analysis-warning')).toBeNull();
    await cleanup();
    container = await show(report([finding()], { provider: null, public: null }));
    await waitFor(() => expect(container.querySelector('article')).toBeTruthy());
    await click(container.querySelector('.analysis-finding-main')!);
    expect(queryButton(/issue/)).toBeNull();
  });

  const atWork = (id: number, fields: Partial<NonNullable<AnalysisFinding['task']>> = {}) => ({
    id: `t${id}`,
    key: `SHOP-${id}`,
    status: 'in_progress' as const,
    queued: false,
    needsYou: false,
    ...fields,
  });

  it('starts all that is urgent with one press, and says how far it is', async () => {
    const urgent = [finding(), finding({ id: 2 }), finding({ id: 3, task: atWork(3) })];
    const container = await show({
      ...report(urgent, GITHUB),
      [`POST ${LIST}/4/tasks`]: {
        ...summary({ counts: { urgent: 3, important: 0, minor: 0 } }),
        dayLimit: false,
        findings: urgent.map((f) => ({ ...f, task: atWork(f.id, { queued: f.id === 2 }) })),
      },
      [`POST ${LIST}/4/tasks/leave`]: {
        ...summary({ counts: { urgent: 3, important: 0, minor: 0 } }),
        dayLimit: false,
        findings: urgent.map((f) => ({
          ...f,
          task: atWork(f.id, { status: f.id === 2 ? 'backlog' : 'review' }),
        })),
      },
    });
    await waitFor(() => expect(getButton('Start the 2 urgent ones')).toBeTruthy());
    expect(queryButton(/^Start all/)).toBeNull();
    await click(getButton('Start the 2 urgent ones'));
    expect(sent[`POST ${LIST}/4/tasks`]).toEqual({ findings: [1, 2], start: true });
    const work = () => container.querySelector('.analysis-work')!.textContent;
    await waitFor(() => expect(work()).toContain('Next in line 1In progress 2'));
    expect(queryButton(/^Start/)).toBeNull();
    await click(getButton('Do not start the rest'));
    await waitFor(() => expect(work()).toContain('Not started 1Review 2'));
    expect(getButton('Start the urgent one')).toBeTruthy();
  });

  it('starts those that are picked', async () => {
    const three = [
      finding({ level: 'important' }),
      finding({ id: 2, level: 'minor', area: 'speed' }),
      finding({ id: 3, level: 'minor', area: 'speed', task: atWork(3) }),
      finding({ id: 4, level: 'minor', area: 'speed', task: atWork(4, { status: 'backlog' }) }),
    ];
    const container = await show({
      ...report(three, GITHUB),
      [`POST ${LIST}/4/tasks`]: { ...summary(), dayLimit: false, findings: three },
    });
    await waitFor(() => expect(getButton('Start all 3')).toBeTruthy());
    await click(getButton('Select'));
    expect(getButton('Start').disabled).toBe(true);
    // Only the topic in view.
    await click(getButton(/^Speed/));
    await click(getButton('Select all'));
    expect(container.textContent).toContain('2 selected');
    expect(container.querySelectorAll('input:disabled')).toHaveLength(1);
    await click(container.querySelector('input:not(:disabled)')!);
    await click(getButton('Only make tasks'));
    expect(sent[`POST ${LIST}/4/tasks`]).toEqual({ findings: [4], start: false });
    await waitFor(() => expect(queryButton('Leave selection mode')).toBeNull());
  });

  it('keeps false alarms in a closed list at the end, and moves them back', async () => {
    const findings = [
      finding({ level: 'important' }),
      finding({ id: 2, level: 'minor' }),
      finding({
        id: 3,
        topic: 'code',
        problem: 'Raw HTML.',
        falseAlarm: true,
        judge: 'agent',
        alarmReason: 'Only fixed text gets there.',
      }),
      finding({ id: 4, topic: 'keys', level: 'minor', judge: 'agent', alarmReason: 'No key.' }),
    ];
    const container = await show({
      ...report(findings, GITHUB),
      [`PATCH ${LIST}/4/findings/3`]: { ...summary(), dayLimit: false, findings: findings.slice(0, 2) },
    });
    await waitFor(() => expect(getButton('Start all 3')).toBeTruthy());
    expect(container.textContent).toContain('3 findings. 1 false alarm is listed at the end.');
    expect(container.textContent).toContain('Nothing is urgent.');
    expect(container.textContent).not.toContain('Raw HTML.');
    // A possible key stays, with what the agent thinks of it.
    await click(container.querySelectorAll('.analysis-finding-main')[2]!);
    expect(container.textContent).toContain('The agent takes this for a false alarm.');
    await click(getButton(/^False alarms/));
    expect(container.textContent).toContain('Only fixed text gets there.');
    await click([...container.querySelectorAll('.analysis-finding-main')].at(-1)!);
    expect(queryButton(/issue/)).toBeNull();
    await click(getButton('Not a false alarm'));
    expect(sent[`PATCH ${LIST}/4/findings/3`]).toEqual({ falseAlarm: false });
    await waitFor(() => expect(queryButton(/^False alarms/)).toBeNull());
  });

  it('compares it only with analyses that looked for the same', async () => {
    const routes = report([finding()], GITHUB);
    const [now] = (routes[`GET ${LIST}`] as AnalysesView).analyses;
    const container = await show({
      ...routes,
      [`GET ${LIST}`]: view({
        analyses: [
          now!,
          summary({ id: 3, counts: { urgent: 2, important: 1, minor: 0 } }),
          summary({ id: 2, steps: [step({ topic: 'keys' })] }),
        ],
      }),
    });
    await waitFor(() => expect(container.querySelectorAll('.analysis-trend button')).toHaveLength(2));
    expect(container.querySelector('.analysis-trend button')!.getAttribute('aria-label')).toMatch(
      /: Urgent 2, Important 1, Improvement 0$/,
    );
  });

  it('says what did not work, with one button to do it again', async () => {
    const container = await show({
      ...report([], GITHUB, {
        steps: [step(), step({ topic: 'code', state: 'failed', error: 'The scan took too long.' })],
      }),
      [`POST ${LIST}/4/retry`]: summary({ state: 'running' }),
    });
    await waitFor(() => expect(container.textContent).toContain('Risky code did not work.'));
    expect(container.textContent).toContain('No problems found.');
    await click(getButton('Try again'));
    expect(sent).toHaveProperty([`POST ${LIST}/4/retry`]);
  });

  it('puts what is new first, and hides what is older', async () => {
    const container = await show(
      report(
        [finding({ fresh: false, problem: 'Old hole.' }), finding({ id: 2, fresh: true, level: 'minor' })],
        GITHUB,
        { fresh: { urgent: 0, important: 0, minor: 1 } },
      ),
    );
    await waitFor(() => expect(container.textContent).toContain('1 new finding. None of them is urgent.'));
    expect(container.textContent).toContain('1 older finding is still open. 1 of the older ones is urgent.');
    await click(getButton('Hide the older ones (1)'));
    expect(container.textContent).not.toContain('Old hole.');
    await click(getButton('Show the older ones (1)'));
    expect(container.textContent).toContain('Old hole.');
  });

  it('leaves a finding as it is, with the reason', async () => {
    const left = finding({ hidden: true, leftReason: 'Only on my network.' });
    const container = await show({
      ...report([finding()], GITHUB),
      [`PATCH ${LIST}/4/findings/1`]: { ...summary(), dayLimit: false, findings: [left] },
    });
    await waitFor(() => expect(container.querySelector('article')).toBeTruthy());
    await click(container.querySelector('.analysis-finding-main')!);
    await click(getButton('Leave as it is'));
    await typeInto(
      container.querySelector<HTMLInputElement>('.analysis-leave input')!,
      'Only on my network.',
    );
    await click(container.querySelector('.analysis-leave [type=submit]')!);
    expect(sent[`PATCH ${LIST}/4/findings/1`]).toEqual({ hidden: true, reason: 'Only on my network.' });
    await click(getButton(/^Left as they are/));
    expect(container.textContent).toContain('Only on my network.');
  });

  it('opens the one of the address, and keeps what was left out of sight', async () => {
    const container = await show(
      {
        ...report([finding({ hidden: true })], GITHUB),
        [`GET ${LIST}`]: view({ analyses: [summary({ id: 9, state: 'running' }), summary()] }),
      },
      '/projects/p1/analysis?report=4',
    );
    await waitFor(() => expect(getButton(/^Left as they are/)).toBeTruthy());
    expect(container.querySelector('article')).toBeNull();
    expect(queryButton('New analysis')).toBeNull();
    await click(getButton(/^Left as they are/));
    expect(container.querySelectorAll('article')).toHaveLength(1);
  });
});

describe('the words', () => {
  it('sum it up in one sentence', () => {
    const title = (urgent: number, important: number, minor: number) =>
      reportTitle(summary({ counts: { urgent, important, minor } }));
    expect([title(2, 0, 0), title(2, 1, 0), title(0, 2, 1), title(0, 0, 1), title(0, 0, 0)]).toEqual([
      '2 things are urgent.',
      '2 things are urgent, the rest can wait.',
      'Nothing is urgent. 2 things are important.',
      'Nothing is urgent. There is only something to improve.',
      'No problems found.',
    ]);
    expect(reportTitle(summary({ steps: [step({ state: 'failed' })] }))).toBe('Nothing was looked at.');
    expect(progressText([step(), step({ state: 'running' })])).toMatch(/^1 of 2 are done/);
  });
});
