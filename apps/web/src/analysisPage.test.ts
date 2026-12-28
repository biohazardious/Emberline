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
import { progressText, reportTitle } from './analysisText';
import { apiRoutes, cleanup, click, getButton, queryButton, renderDom, waitFor } from './domRender';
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
  closed: null,
  tokens: 0,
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
  task: null,
  issue: null,
  ...fields,
});
const view = (fields: Partial<AnalysesView> = {}): AnalysesView => ({
  analyses: [],
  agents: [{ agent: 'claude', models: [{ id: 'opus', label: 'Opus' }] }],
  automatic: 'Claude Opus',
  last: null,
  ...fields,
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
  const count = (level: string) => findings.filter((f) => f.level === level && !f.hidden).length;
  const one = summary({
    counts: { urgent: count('urgent'), important: count('important'), minor: count('minor') },
    ...fields,
  });
  return {
    [`GET ${LIST}`]: view({ analyses: [one] }),
    [`GET ${LIST}/4`]: { ...one, findings },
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
    await click(getButton('Clear selection'));
    expect(getButton('Choose at least one').disabled).toBe(true);
    expect(container.textContent).not.toContain('Agent:');
    await click(container.querySelectorAll('input[type=checkbox]')[1]!);
    expect(container.textContent).toContain('Agent: Claude Opus');
    await click(getButton('Start 1 analysis'));
    expect(sent[`POST ${LIST}`]).toEqual({ topics: ['keys'], explain: true, route: null });
    await waitFor(() => expect(container.textContent).toContain('Looking at your project'));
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
    await waitFor(() => expect(container.textContent).toContain('1 thing is urgent, the rest can wait.'));
    expect(container.textContent).not.toContain('The number is enough.');
    await click(container.querySelector('.analysis-finding-main')!);
    expect(container.textContent).toContain('The number is enough.');
    expect(container.querySelector('a.mono')?.getAttribute('href')).toBe(
      '/projects/p1/code?file=src%2Forders.ts',
    );
    // One topic alone.
    await click(getButton(/^Suggestions/));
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

  it('makes tasks of all that is urgent with one press', async () => {
    const urgent = [finding(), finding({ id: 2 }), finding({ id: 3, task: { id: 't3', key: 'SHOP-3' } })];
    const container = await show({
      ...report(urgent, GITHUB),
      [`POST ${LIST}/4/tasks`]: {
        ...summary({ counts: { urgent: 3, important: 0, minor: 0 } }),
        findings: urgent.map((f) => ({ ...f, task: { id: `t${f.id}`, key: `SHOP-${f.id}` } })),
      },
    });
    await waitFor(() => expect(getButton('Make tasks of the 2 urgent ones')).toBeTruthy());
    await click(getButton('Make tasks of the 2 urgent ones'));
    expect(sent[`POST ${LIST}/4/tasks`]).toEqual({ findings: [1, 2] });
    await waitFor(() => expect(container.textContent).toContain('The tasks are on the board'));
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

  it('opens the one of the address, and keeps hidden findings out of sight', async () => {
    const container = await show(
      {
        ...report([finding({ hidden: true })], GITHUB),
        [`GET ${LIST}`]: view({ analyses: [summary({ id: 9, state: 'running' }), summary()] }),
      },
      '/projects/p1/analysis?report=4',
    );
    await waitFor(() => expect(getButton('Show 1 hidden finding')).toBeTruthy());
    expect(container.querySelector('article')).toBeNull();
    expect(queryButton('New analysis')).toBeNull();
    await click(getButton('Show 1 hidden finding'));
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
