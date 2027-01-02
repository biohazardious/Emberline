// @vitest-environment happy-dom
import type { Project, ScheduledJob } from '@emberline/protocol';
import { act, createElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { api } from './api';
import type * as ApiModule from './api';
import { ScheduledJobsPanel } from './components/ScheduledJobsPanel';
import {
  apiRoutes,
  choices,
  choose,
  cleanup,
  click,
  getButton,
  renderDom,
  settle,
  typeInto,
  waitFor,
} from './domRender';

vi.mock('./api', async (original) => ({ ...(await original<typeof ApiModule>()), api: vi.fn() }));

const SECRET = 'emberline_job_example';
let jobs: ScheduledJob[];
let sent: { route: string; body?: unknown }[];

const JOB: ScheduledJob = {
  id: 'j1',
  projectId: 'p1',
  name: 'nightly',
  cronExpr: '0 2 * * *',
  prompt: 'Check it.',
  permissionMode: 'auto',
  enabled: true,
  timeZone: 'UTC',
  overlapPolicy: 'skip',
  agent: null,
  persona: 'coder',
  model: 'auto',
  onSchedule: true,
  hookEnabled: false,
  hookLastUsedAt: null,
  lastRunId: null,
  lastRunAt: null,
  nextRunAt: '2026-12-24T02:00:00.000Z',
  createdAt: '2026-12-22T10:00:00.000Z',
  pausedReason: null,
  lastError: null,
};

beforeEach(() => {
  jobs = [JOB];
  sent = [];
  const change = (patch: Partial<ScheduledJob>) => (jobs = [{ ...jobs[0]!, ...patch }])[0]!;
  vi.mocked(api).mockImplementation(
    apiRoutes({
      'GET /api/cron': () => jobs,
      'GET /api/cron/j1/starts': () => [
        {
          id: 's2',
          at: '2026-12-23T02:00:00.000Z',
          outcome: 'failed',
          reason: 'No agent is ready.',
          run: null,
        },
        { id: 's1', at: '2026-12-22T02:00:00.000Z', outcome: 'skipped', reason: null, run: null },
      ],
      'GET /api/factory/settings': () => ({ enabledProviders: ['claude', 'codex'] }),
      'POST /api/cron/preview': () => ({ timeZone: 'UTC', nextRuns: ['2026-12-24T02:00:00.000Z'] }),
      'POST /api/cron': (body) => {
        sent.push({ route: 'create', body });
        const job = { ...JOB, ...(body as object), id: 'j2' };
        jobs = [...jobs, job];
        return job;
      },
      'PATCH /api/cron/j1': (body) => {
        sent.push({ route: 'edit', body });
        return change(body as Partial<ScheduledJob>);
      },
      'POST /api/cron/j1/hook': () => {
        sent.push({ route: 'secret' });
        return { job: change({ hookEnabled: true }), secret: SECRET };
      },
      'DELETE /api/cron/j1/hook': () => {
        sent.push({ route: 'off' });
        return change({ hookEnabled: false });
      },
    }),
  );
});
afterEach(async () => {
  vi.restoreAllMocks();
  await cleanup();
});

const open = async () => {
  const project = { id: 'p1', name: 'Alpha' } as Project;
  const view = await renderDom(createElement(ScheduledJobsPanel, { projects: [project] }));
  await waitFor(() => expect(view.container.textContent).toContain('nightly'));
  return view.container;
};
const field = <T extends HTMLElement>(page: ParentNode, label: string): T =>
  [...page.querySelectorAll('label')]
    .find((l) => l.firstChild?.textContent === label)!
    .querySelector<T>('input, .ui-select')!;
const dialog = () => document.querySelector<HTMLElement>('#job-hook');

describe('Project settings → Schedules', () => {
  it('asks before it deletes a schedule', async () => {
    const ask = vi.spyOn(window, 'confirm').mockReturnValue(false);
    const page = await open();
    vi.mocked(api).mockClear();
    await click(page.querySelector('[aria-label="Delete nightly"]')!);
    expect(ask).toHaveBeenCalledWith(expect.stringContaining('nightly'));
    expect(api).not.toHaveBeenCalledWith('/api/cron/j1', 'DELETE');
    ask.mockReturnValue(true);
    await click(page.querySelector('[aria-label="Delete nightly"]')!);
    expect(api).toHaveBeenCalledWith('/api/cron/j1', 'DELETE');
  });

  it('tells how the last starts went', async () => {
    jobs = [{ ...JOB, lastError: 'No agent is ready.' }];
    const page = await open();
    expect(api).not.toHaveBeenCalledWith('/api/cron/j1/starts');
    await click(getButton('Last runs', page));
    await waitFor(() => expect(page.textContent).toContain('Skipped: the run before it was still going'));
    expect(page.textContent).toContain('Could not start: No agent is ready.');
  });

  it('shows by itself what became of a schedule while the page is open', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
    try {
      const { container } = await renderDom(
        createElement(ScheduledJobsPanel, { projects: [{ id: 'p1', name: 'Shop' } as Project] }),
      );
      await waitFor(() => expect(container.textContent).toContain('nightly'));
      jobs = [{ ...JOB, lastError: 'No agent is ready.' }];
      await act(async () => void vi.advanceTimersByTime(15_000));
      await waitFor(() => expect(container.textContent).toContain('No agent is ready.'));
    } finally {
      vi.useRealTimers();
    }
  });

  it('says what a mode lets the agent do before a paused schedule is turned on again', async () => {
    jobs = [{ ...JOB, enabled: false, pausedReason: 'the agent asked' }];
    const page = await open();
    await choose(page.querySelector<HTMLButtonElement>('.scheduled-job-mode-select')!, 'auto');
    expect(sent).toEqual([]);
    expect(page.querySelector('.scheduled-job-wake')!.textContent!.length).toBeGreaterThan(20);
    await click(getButton('Turn it on', page));
    expect(sent).toMatchObject([{ route: 'edit', body: { enabled: true, permissionMode: 'auto' } }]);
    await waitFor(() => expect(page.querySelector('.scheduled-job-wake')).toBeNull());
  });

  it('says why the last start failed', async () => {
    jobs = [{ ...JOB, lastError: 'This project is being deleted.' }];
    expect((await open()).textContent).toContain('The last start failed: This project is being deleted.');
  });

  it('changes the agent of a job that exists', async () => {
    const page = await open();
    await click(getButton('Edit', page));
    await settle();
    expect(await choices(field(page, 'Agent'))).toHaveLength(3);
    expect(field<HTMLInputElement>(page, 'Job name').value).toBe('nightly');
    await choose(field(page, 'Agent'), 'codex');
    await click(getButton('Save', page));
    await waitFor(() => expect(page.textContent).toContain('Saved "nightly".'));
    expect(sent).toMatchObject([
      { route: 'edit', body: { agent: 'codex', model: 'auto', onSchedule: true } },
    ]);
    expect(page.querySelector('.scheduled-job-row')!.textContent).toContain('Codex');
  });

  it('gives a job a persona, and leaves the regular look at security to the analysis', async () => {
    const page = await open();
    await click(getButton('Add schedule', page));
    await settle();
    await click(getButton('Use nightly check', page));
    await choose(field(page, 'Persona'), 'security');
    expect(page.textContent).toContain('the agents of this persona (Security');
    const link = [...page.querySelectorAll('a')].find((a) => a.textContent === 'analyze itself')!;
    expect(link.getAttribute('href')).toContain('tab=analysis');
    await click(getButton('Create job', page));
    await waitFor(() => expect(sent).toMatchObject([{ route: 'create', body: { persona: 'security' } }]));
  });

  it('sets the time without a cron expression, and still takes one', async () => {
    const page = await open();
    expect(page.querySelector('.scheduled-job-row')!.textContent).toContain('Every day, 02:00');
    await click(getButton('Edit', page));
    await settle();
    await choose(field(page, 'Repeats'), 'week');
    await choose(field(page, 'Day'), '5');
    await typeInto(field<HTMLInputElement>(page, 'Time'), '08:30');
    await click(getButton('Save', page));
    await waitFor(() => expect(sent).toMatchObject([{ route: 'edit', body: { cronExpr: '30 8 * * 5' } }]));

    await click(getButton('Edit', page));
    await settle();
    await choose(field(page, 'Repeats'), 'custom');
    await typeInto(field<HTMLInputElement>(page, 'Cron expression'), '*/5 * * * *');
    await click(getButton('Save', page));
    await waitFor(() => expect(sent.at(-1)).toMatchObject({ body: { cronExpr: '*/5 * * * *' } }));
  });

  it('shows the secret once, and can renew it or turn the address off', async () => {
    const page = await open();
    await click(getButton('Web address', page));
    expect(dialog()!.textContent).not.toContain('/api/hooks/jobs/');
    await click(getButton('Turn on', dialog()!));
    await waitFor(() => expect(dialog()!.textContent).toContain(SECRET));
    expect(dialog()!.textContent).toContain('/api/hooks/jobs/j1');
    await click(dialog()!.querySelector('.modal-head button')!);
    await waitFor(() => expect(dialog()).toBeNull());
    expect(page.textContent).toContain('web address on');

    await click(getButton('Web address', page));
    expect(dialog()!.textContent).not.toContain(SECRET);
    // Each cuts off the services that use it, so each asks first.
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);
    await click(getButton('Renew secret', dialog()!));
    await click(getButton('Turn off', dialog()!));
    expect(confirm).toHaveBeenCalledTimes(2);
    expect(sent).toHaveLength(1);
    confirm.mockReturnValue(true);
    await click(getButton('Renew secret', dialog()!));
    await waitFor(() => expect(dialog()!.textContent).toContain(SECRET));
    await click(getButton('Turn off', dialog()!));
    await waitFor(() => expect(getButton('Turn on', dialog()!)).toBeTruthy());
    expect(sent.map((s) => s.route)).toEqual(['secret', 'secret', 'off']);
    confirm.mockRestore();
  });

  it('a template replaces what a person typed only after a yes', async () => {
    const page = await open();
    await click(getButton('Add schedule', page));
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);
    const prompt = () => page.querySelector('textarea')!.value;
    await click(getButton('Use nightly check', page));
    expect(confirm).not.toHaveBeenCalled();
    await typeInto(page.querySelector('textarea')!, 'My own words.');
    await click(getButton('Use nightly check', page));
    expect(prompt()).toBe('My own words.');
    confirm.mockReturnValue(true);
    await click(getButton('Use nightly check', page));
    expect(prompt()).toContain('Run the test suite');
    confirm.mockRestore();
    await click(getButton('Cancel', page));
  });

  it('adds a job without a schedule and leads to its web address', async () => {
    const page = await open();
    await click(getButton('Add schedule', page));
    await typeInto(field(page, 'Job name'), 'alert');
    await choose(field(page, 'Starts'), 'hook');
    expect(page.textContent).not.toContain('Time zone');
    await typeInto(page.querySelector('textarea')!, 'Look into it.');
    await click(getButton('Create job', page));
    await waitFor(() => expect(dialog()?.textContent).toContain('Web address of "alert"'));
    expect(sent).toMatchObject([
      { route: 'create', body: { name: 'alert', onSchedule: false, agent: null } },
    ]);
    expect(page.textContent).toContain('Nothing starts it yet');
  });
});

it('does not say that there are no schedules when they could not be loaded', async () => {
  let down = true;
  const routes = apiRoutes({
    'GET /api/cron': () => {
      if (down) throw new Error('no answer');
      return [];
    },
    'GET /api/factory/settings': () => ({ enabledProviders: [] }),
  });
  vi.mocked(api).mockImplementation(routes);
  const { container } = await renderDom(createElement(ScheduledJobsPanel, { projects: [] }));
  await waitFor(() => expect(container.textContent).toContain('Could not load the schedules'));
  expect(container.textContent).not.toContain('No scheduled jobs.');
  down = false;
  await click(getButton('Retry'));
  await waitFor(() => expect(container.textContent).toContain('No scheduled jobs.'));
  // A later failure leaves what is known.
  expect(container.textContent).not.toContain('Could not load');
});
