// @vitest-environment happy-dom
import {
  type MonthlyCosts,
  PROJECT_COST_LIMIT,
  type QuotaWindow,
  type SchedulerState,
  type StartCheck,
} from '@emberline/protocol';
import { createElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { api } from './api';
import type * as ApiModule from './api';
import { startProblemText } from './components/composer/StartNotice';
import { ProjectCostSection } from './components/projectSettings/ProjectCostSection';
import { QuotaPanel } from './components/QuotaPanel';
import { CostSection } from './components/settings/CostSection';
import { apiRoutes, cleanup, click, getButton, renderDom, typeInto, waitFor } from './domRender';
import { costText } from './money';
import { statusLine } from './runStatus';
import { testProject } from './testRun';
import { testStatus } from './testStatus';

vi.mock('./api', async (importOriginal) => ({
  ...(await importOriginal<typeof ApiModule>()),
  api: vi.fn(),
}));

const costs: MonthlyCosts = {
  month: '2027-02',
  resetsAt: '2027-03-01T12:00:00.000Z',
  limitUsd: null,
  reached: false,
  paidUsd: 7.5,
  planUsd: 41,
  agents: [{ agent: 'claude', paidUsd: 7.5, planUsd: 41 }],
  unpriced: [],
  projects: [
    { projectId: 'p1', name: 'Alpha', paidUsd: 5, planUsd: 1, limitUsd: 5, reached: true },
    { projectId: 'p2', name: 'Beta', paidUsd: 2, planUsd: 0, limitUsd: null, reached: false },
  ],
  elsewhere: { paidUsd: 0.5, planUsd: 40 },
  earlier: [{ month: '2027-01', paidUsd: 3, planUsd: 0 }],
};
const costWindow = (agent: string): QuotaWindow => ({
  id: `cost-limit:${agent}`,
  agent,
  credential: 'api_key',
  pool: '*',
  exhaustedAt: '2027-02-10T00:00:00.000Z',
  resetsAt: costs.resetsAt,
  resumeAt: costs.resetsAt,
  resetSource: 'cost_limit',
  message: 'monthly cost limit reached',
  resumedAt: null,
});

let answer: MonthlyCosts;
let saved: unknown[];
beforeEach(() => {
  answer = costs;
  saved = [];
  vi.mocked(api).mockImplementation(
    apiRoutes({
      'GET /api/costs': () => answer,
      'PUT /api/costs/limit': (body) => {
        saved.push(body);
        return (answer = { ...answer, ...(body as { limitUsd: number | null }) });
      },
    }),
  );
});
afterEach(async () => {
  await cleanup();
  vi.mocked(api).mockReset();
});

const section = async () => {
  const { container } = await renderDom(createElement(CostSection));
  await waitFor(() => expect(container.textContent).toContain('$7.50'));
  return container;
};

describe('the cost of this month in Settings', () => {
  it('keeps apart what is billed and what plans covered, with the details one click away', async () => {
    const container = await section();
    expect(container.textContent).toContain('$7.50 for work on API keys');
    expect(container.textContent).toContain('worth about $41.00');
    expect(container.textContent).not.toContain('January 2027');
    await click(getButton('By agent and month', container));
    expect(container.textContent).toContain('January 2027');
    expect(container.textContent).toContain('$3.00');
  });

  it('shows each project, its limit, and what belongs to none', async () => {
    const container = await section();
    await click(getButton('By project', container));
    const rows = [...container.querySelectorAll('.cost-table tbody tr')].map((row) => row.textContent);
    expect(rows).toEqual([
      'AlphaLimit of $5.00 reached$5.00$1.00',
      'Beta$2.00$0.00',
      'Without a project$0.50$40.00',
    ]);
    expect(container.querySelector('.cost-table a')?.getAttribute('href')).toBe(
      '/projects/p1/settings?tab=usage',
    );
  });

  it('sets a limit for one project in its settings', async () => {
    const own = { month: costs.month, resetsAt: costs.resetsAt, paidUsd: 5, planUsd: 0, reached: false };
    vi.mocked(api).mockImplementation(
      apiRoutes({
        'GET /api/projects/p1/costs': () => ({ ...own, limitUsd: null }),
        'PUT /api/projects/p1/costs/limit': (body) => {
          saved.push(body);
          return { ...own, ...(body as object), reached: true };
        },
      }),
    );
    const { container } = await renderDom(
      createElement(ProjectCostSection, { project: testProject('p1', 'Alpha') }),
    );
    await waitFor(() => expect(container.textContent).toContain('$5.00 for work on API keys'));
    await typeInto(container.querySelector<HTMLInputElement>('input[type=number]')!, '4');
    await click(getButton('Save', container));
    await waitFor(() => expect(saved).toEqual([{ limitUsd: 4 }]));
    await waitFor(() => expect(container.textContent).toContain('waits until March 1'));
  });

  it('sets a limit, and takes it away with 0', async () => {
    const container = await section();
    const input = container.querySelector<HTMLInputElement>('input[type=number]')!;
    expect(input.value).toBe('0');
    await typeInto(input, '25.5');
    await click(getButton('Save', container));
    await waitFor(() => expect(saved).toEqual([{ limitUsd: 25.5 }]));
    await waitFor(() => expect(container.textContent).toContain('of $25.50 for work on API keys'));
    await typeInto(input, '0');
    await click(getButton('Save', container));
    await waitFor(() => expect(saved.at(-1)).toEqual({ limitUsd: null }));
  });

  it('says what waits at the limit, and whose work it cannot see', async () => {
    answer = { ...costs, limitUsd: 5, reached: true, unpriced: ['aider'] };
    const container = await section();
    expect(container.textContent).toContain('waits until March 1');
    expect(container.textContent).toContain('its price is not known: Aider');
  });
});

describe('the monthly cost limit elsewhere', () => {
  it('is one line in the banner, whatever the number of agents it stops', async () => {
    const state = {
      windows: ['claude', 'codex', 'aider'].map(costWindow),
      window: costWindow('claude'),
    } as unknown as SchedulerState;
    vi.mocked(api).mockImplementation(apiRoutes({ 'GET /api/scheduler': () => state }));
    const { container } = await renderDom(createElement(QuotaPanel, { compact: true }));
    await waitFor(() => expect(container.textContent).toContain('Monthly cost limit reached'));
    expect(container.textContent).not.toContain('Usage limit reached');
    expect(container.textContent).not.toContain('Resume now');
    expect(container.querySelector('a')?.getAttribute('href')).toContain('quota');
  });

  it('is told on a waiting run and before a task starts', () => {
    const until = '2027-03-01T12:00:00.000Z';
    expect(statusLine(testStatus({ kind: 'waiting', reason: 'cost_limit', until }), Date.now())).toBe(
      'Monthly cost limit reached, continues on March 1',
    );
    const route = { agent: 'claude', model: 'opus', credential: 'api_key' } as const;
    const check: StartCheck = {
      route,
      problem: { kind: 'cost_limit', until, ofProject: false },
      instead: null,
    };
    expect(startProblemText(check)).toContain('wait until March 1');
    expect(startProblemText({ ...check, problem: { kind: 'cost_limit', until, ofProject: true } })).toContain(
      'limit of this project',
    );
    const ofProject = testStatus({
      kind: 'waiting',
      reason: 'cost_limit',
      until,
      detail: PROJECT_COST_LIMIT,
    });
    expect(statusLine(ofProject, Date.now())).toBe("The project's monthly cost limit is reached");
  });

  it('never shows an estimate as nothing', () => {
    expect([costText(0), costText(0.004), costText(12)]).toEqual(['$0.00', 'less than $0.01', '$12.00']);
  });
});
