// @vitest-environment happy-dom
import type { GroupGuidance, GroupPlan, GroupTicket, ProjectGroup, Run } from '@emberline/protocol';
import { act, createElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { api, ApiRequestError } from './api';
import type * as ApiModule from './api';
import { AppSidebar } from './components/AppSidebar';
import { GroupDialog } from './components/groups/GroupDialog';
import { NewTask } from './components/composer/NewTask';
import { GroupProjectDialog } from './components/groups/GroupProjectDialog';
import { ProjectDeleteConfirm } from './components/ProjectDeleteConfirm';
import { apiRoutes, choose, cleanup, click, getButton, renderDom, typeInto, waitFor } from './domRender';
import { ProjectSkillsSection } from './components/projectSettings/ProjectSkillsSection';
import { crossProjectWaits, GroupPage } from './pages/GroupPage';
import { HomePage } from './pages/HomePage';
import { ProjectsPage } from './pages/ProjectsPage';
import { blockerName, waitingLabel } from './ticketDeps';
import { installDialog, testProject, testRun } from './testRun';

vi.mock('./api', async (importOriginal) => ({
  ...(await importOriginal<typeof ApiModule>()),
  api: vi.fn(),
}));

const backend = testProject('p1', 'Backend');
const frontend = testProject('p2', 'Frontend');
const alone = testProject('p3', 'Alone');
const projects = [backend, frontend, alone];
const shop: ProjectGroup = {
  id: 'g1',
  name: 'Shop',
  createdAt: '2026-12-01T00:00:00.000Z',
  projects: [
    { projectId: 'p1', role: 'The API', contractFile: 'docs/openapi.yaml', uses: [] },
    { projectId: 'p2', role: '', contractFile: '', uses: ['p1'] },
  ],
};
const task = (id: string, projectId: string, patch: Partial<GroupTicket> = {}): GroupTicket => ({
  id,
  projectId,
  key: id.toUpperCase(),
  title: `Task ${id}`,
  status: 'ready',
  dependsOn: [],
  ...patch,
});
const waits = [
  {
    ticketId: 't2',
    key: 'FRO-9',
    title: 'Checkout',
    project: 'Frontend',
    dependsOnKey: 'BAC-14',
    dependsOnProject: 'Backend',
  },
];
const refusal = () => new ApiRequestError(409, 'tasks_waiting', '1 task still waits.', { waits });

let sent: { path: string; body?: unknown }[];
let groupTickets: GroupTicket[];
let groupPlans: GroupPlan[];
let guidance: GroupGuidance;
let skillThere: boolean;
beforeEach(() => {
  installDialog();
  localStorage.clear();
  window.history.replaceState(null, '', '/');
  sent = [];
  groupTickets = [];
  groupPlans = [];
  skillThere = false;
  guidance = {
    files: [{ id: 'f1', name: 'notes.md', content: 'Prices are in cents.', enabled: true }],
    skills: [
      {
        id: 's1',
        name: 'pdf',
        description: 'For PDF files',
        enabled: true,
        tokens: 7,
        files: [
          { path: 'SKILL.md', sizeBytes: 9 },
          { path: 'scripts/fill.sh', sizeBytes: 9 },
        ],
      },
    ],
  };
  const kept = (path: string) => (body: unknown) => {
    sent.push({ path, body });
    return guidance;
  };
  vi.mocked(api).mockImplementation(
    apiRoutes({
      'GET /api/project-groups/g1/tickets': () => groupTickets,
      'GET /api/project-groups/g1/plans': () => groupPlans,
      'GET /api/project-groups/g1/guidance': () => guidance,
      'POST /api/project-groups/g1/guidance/files': kept('add files'),
      'PATCH /api/project-groups/g1/guidance/files/f1': kept('file'),
      'DELETE /api/project-groups/g1/guidance/files/f1': kept('delete file'),
      'POST /api/project-groups/g1/guidance/skills': (body) => {
        if (skillThere && !(body as { replace?: boolean }).replace)
          throw new ApiRequestError(409, 'skills_exist', 'There already.', { names: ['pdf'] });
        return kept('add skills')(body);
      },
      'PATCH /api/project-groups/g1/guidance/skills/s1': kept('skill'),
      'GET /api/project-groups/g1/guidance/skills/s1': () => ({ text: '---\nname: pdf\n---\nThe steps' }),
      'GET /api/project-groups': () => [shop],
      'GET /api/factory/templates': () => [],
      'POST /api/project-groups/g1/plans': (body) => {
        sent.push({ path: 'plan', body });
        return { ticket: {}, run: testRun('r9'), startError: null };
      },
      'POST /api/project-groups/g1/plans/plan/add': (body) => {
        sent.push({ path: 'add', body });
        groupPlans = [];
        return [{}, {}];
      },
      'POST /api/project-groups/g1/plans/plan/dismiss': (body) => {
        sent.push({ path: 'dismiss', body });
        return { ok: true };
      },
      'POST /api/tickets/plan/prompt': (body) => {
        sent.push({ path: 'prompt', body });
        return {};
      },
      'GET /api/away': () => ({ away: null }),
      'GET /api/factory/claude-usage': () => ({ authenticated: false }),
      'POST /api/project-groups': (body) => {
        sent.push({ path: 'create', body });
        return { ...shop, id: 'g2' };
      },
      'PATCH /api/project-groups/g1': (body) => {
        sent.push({ path: 'update', body });
        if (!(body as { dropWaits?: boolean }).dropWaits) throw refusal();
        return shop;
      },
      'PATCH /api/project-groups/g1/projects/p1': (body) => {
        sent.push({ path: 'member', body });
        return shop;
      },
      'DELETE /api/projects/p1?deleteFiles=0': () => {
        throw refusal();
      },
      'DELETE /api/projects/p1?deleteFiles=0&dropWaits=1': () => {
        sent.push({ path: 'removed' });
        return { ok: true, deletedProjectId: 'p1', nextActiveProjectId: null };
      },
    }),
  );
});
afterEach(async () => {
  await cleanup();
  vi.mocked(api).mockReset();
});

const noop = () => undefined;
const done = () => Promise.resolve();
const textOf = (sel = 'body') => document.querySelector(sel)?.textContent ?? '';
const box = (name: string) =>
  [...document.querySelectorAll<HTMLLabelElement>('.group-pick')]
    .find((l) => l.textContent?.includes(name))!
    .querySelector('input')!;

const groupPage = (runs: Run[] = []) =>
  createElement(GroupPage, {
    group: shop,
    groups: [shop],
    projects,
    runs,
    onChanged: done,
    onOpenRun: noop,
  });

const planned = (): GroupPlan => {
  const planTask = (id: string, projectId: string, after: string[], waitsFor: string[] = []) => ({
    id,
    projectId,
    title: `Do ${id}`,
    body: `Body of ${id}`,
    persona: 'coder' as const,
    priority: 1 as const,
    after,
    waitsFor,
  });
  return {
    ticketId: 'plan',
    projectId: 'p2',
    key: 'FRO-1',
    title: 'Delivery dates',
    runId: 'r1',
    status: 'proposed',
    tasks: [planTask('a', 'p1', [], ['bac-14']), planTask('b', 'p1', ['a']), planTask('c', 'p2', ['b'])],
    waitsFor: [{ id: 'bac-14', projectId: 'p1', key: 'BAC-14', title: 'Orders', status: 'in_progress' }],
  };
};

describe('a feature planned across the group', () => {
  it('shows the tasks in order and adds the chosen ones', async () => {
    groupPlans = [planned()];
    groupTickets = [task('fro-9', 'p2'), task('fro-10', 'p2', { dependsOn: ['fro-9'] })];
    await renderDom(
      groupPage([
        testRun('r1', {
          projectId: 'p2',
          title: 'Plan: Delivery dates',
          status: { kind: 'needs_you', reason: 'held', detail: 'The plan is ready' },
        }),
      ]),
    );
    await waitFor(() => expect(textOf('.group-plan')).toContain('3. Do c'));
    // The run itself is not asked about a second time.
    expect(document.querySelector('.ask')).toBeNull();
    expect(textOf('.group-plan li:nth-child(1)')).toContain('Waits for BAC-14 in Backend');
    expect(textOf('.group-plan li:nth-child(3)')).toContain('After task 2');
    expect(textOf('.group-plan')).toContain('also starts 1 other task');
    await click(document.querySelectorAll<HTMLInputElement>('.group-plan-task input')[1]!);
    // What the task left out waited for counts now.
    expect(textOf('.group-plan li:nth-child(3)')).toContain('After task 1');
    await click(getButton('Add and start'));
    expect(sent).toEqual([{ path: 'add', body: { start: true, taskIds: ['a', 'c'] } }]);
    await waitFor(() => expect(document.querySelector('.group-plan')).toBeNull());
  });

  it('asks the agent for changes, and dismisses only after a second look', async () => {
    groupPlans = [planned()];
    await renderDom(groupPage());
    await waitFor(() => expect(textOf('.group-plan')).toContain('Do a'));
    await click(document.querySelector<HTMLButtonElement>('[aria-label="More for this plan"]')!);
    await click(getButton('Dismiss the plan'));
    expect(sent).toEqual([]);
    await click(getButton('Dismiss the plan'));
    expect(sent).toEqual([{ path: 'dismiss', body: {} }]);
    await click(getButton('Cancel'));
    await click(getButton('Ask for changes'));
    await typeInto(document.querySelector<HTMLTextAreaElement>('.group-plan-changes textarea')!, 'No mail');
    await click(getButton('Send'));
    expect(sent.at(-1)).toEqual({ path: 'prompt', body: { text: 'No mail' } });
  });

  it('can go on the boards without starting, behind the arrow of Add and start', async () => {
    groupPlans = [planned()];
    await renderDom(groupPage());
    await waitFor(() => expect(textOf('.group-plan')).toContain('Do a'));
    await click(document.querySelector<HTMLButtonElement>('[aria-label="Other ways to add the plan"]')!);
    await click(getButton('Add to the boards'));
    await waitFor(() => expect(sent).toHaveLength(1));
    expect(sent[0]).toMatchObject({ path: 'add', body: { start: false } });
  });

  it('is asked for in the New task box, which has no choices only one project knows', async () => {
    await renderDom(
      createElement(NewTask, {
        projects,
        initialProjectId: 'p1',
        preset: { groupId: 'g1' },
        onClose: noop,
        onStarted: noop,
        onSaved: noop,
      }),
    );
    await waitFor(() =>
      expect(document.querySelector<HTMLSelectElement>('#task-project')!.value).toBe('group:g1'),
    );
    await click(document.querySelector<HTMLButtonElement>('.ui-disclosure-trigger')!);
    expect(textOf('.task-options')).not.toContain('Persona');
    expect(textOf('.task-options')).not.toContain('Plan this as several tasks first');
    await typeInto(document.querySelector<HTMLTextAreaElement>('#task-text')!, 'Delivery dates');
    await click(document.querySelector<HTMLButtonElement>('#task-start')!);
    await waitFor(() => expect(sent.map((s) => s.path)).toEqual(['plan']));
    expect(sent[0]!.body).toMatchObject({ prompt: 'Delivery dates', start: true });
  });
});

describe('the group page', () => {
  it('shows what is open in its projects, and how they belong together', async () => {
    groupTickets = [
      task('bac-14', 'p1', { status: 'in_progress' }),
      task('fro-9', 'p2', { dependsOn: ['bac-14'] }),
    ];
    await renderDom(
      groupPage([
        testRun('r1', { projectId: 'p1', title: 'Orders', status: { kind: 'ready', reason: 'finished' } }),
        testRun('r2', { projectId: 'p3', title: 'Elsewhere' }),
      ]),
    );
    await waitFor(() => expect(textOf()).toContain('Waits for BAC-14 in Backend'));
    expect(textOf()).toContain('Orders');
    expect(textOf()).not.toContain('Elsewhere');
    expect(textOf()).toContain('Used by Frontend');
    expect(textOf()).toContain('Uses Backend');
    expect(document.querySelector('a[href*="file="]')?.getAttribute('href')).toBe(
      '/projects/p1/code?file=docs%2Fopenapi.yaml',
    );
  });

  const pick = async (input: string, files: File[]) => {
    const field = document.querySelector<HTMLInputElement>(input)!;
    Object.defineProperty(field, 'files', { value: files, configurable: true });
    await act(async () => {
      field.dispatchEvent(new Event('change', { bubbles: true }));
      await Promise.resolve();
    });
  };
  const inFolder = (path: string, text: string) => {
    const file = new File([text], path.split('/').at(-1)!);
    Object.defineProperty(file, 'webkitRelativePath', { value: path });
    return file;
  };

  it('refuses a whole pack of skills before it is sent', async () => {
    await renderDom(groupPage());
    await waitFor(() => expect(textOf()).toContain('For PDF files'));
    await pick(
      '#group-skills-pick',
      Array.from({ length: 21 }, (_, i) => inFolder(`pack/s${i}/SKILL.md`, 'hi')),
    );
    await waitFor(() => expect(textOf('[role="alert"]')).toContain('This folder holds 21 skills'));
    expect(sent).toEqual([]);
  });

  it('lists the same way in the settings of one project, with those its group adds', async () => {
    const own = { ...guidance.skills[0]!, id: 's2', name: 'mail', description: 'For mails' };
    vi.mocked(api).mockImplementation(
      apiRoutes({
        'GET /api/projects/p1/skills': () => ({
          skills: [own],
          group: { id: 'g1', name: 'Shop', skills: ['pdf'] },
        }),
        'PATCH /api/projects/p1/skills/s2': (body) => {
          sent.push({ path: 'own skill', body });
          return { skills: [{ ...own, enabled: false }], group: null };
        },
        'GET /api/projects/p1/skills/s2': () => ({ text: 'Own steps' }),
      }),
    );
    await renderDom(createElement(ProjectSkillsSection, { project: projects[0]! }));
    await waitFor(() => expect(textOf()).toContain('Also from the group Shop: pdf'));
    expect(document.querySelector('a[href="/groups/g1"]')).not.toBeNull();
    await click(getButton('mail'));
    await waitFor(() => expect(textOf('#group-skill')).toContain('Own steps'));
    await click(getButton('Cancel'));
    await click(document.querySelector<HTMLButtonElement>('[aria-label="Give mail to the agents"]')!);
    expect(sent).toEqual([{ path: 'own skill', body: { enabled: false } }]);
    await waitFor(() => expect(textOf()).not.toContain('Also from the group'));
  });

  it('shows its instruction files and skills with what they cost, and switches them', async () => {
    await renderDom(groupPage());
    await waitFor(() => expect(textOf('#group-files-title')).toContain('~12 tokens per task'));
    await click(document.querySelector<HTMLButtonElement>('[aria-label="Give notes.md to the agents"]')!);
    await click(document.querySelector<HTMLButtonElement>('[aria-label="Give pdf to the agents"]')!);
    expect(sent).toEqual([
      { path: 'file', body: { enabled: false } },
      { path: 'skill', body: { enabled: false } },
    ]);
    await click(getButton('pdf'));
    await waitFor(() => expect(textOf('#group-skill')).toContain('The steps'));
    expect(textOf('#group-skill')).toContain('scripts/fill.sh');
  });

  it('saves an edited skill, and keeps what is typed while its dialog is closed', async () => {
    await renderDom(groupPage());
    await waitFor(() => expect(textOf()).toContain('For PDF files'));
    await click(getButton('pdf'));
    await waitFor(() => expect(textOf('#group-skill')).toContain('The steps'));
    await click(document.querySelector<HTMLButtonElement>('.group-file-view button')!);
    const text = '---\nname: pdf\ndescription: d\n---\nNew steps';
    await typeInto(document.querySelector<HTMLTextAreaElement>('#group-file-text')!, text);
    await click(getButton('Cancel'));
    expect(textOf()).toContain('Not saved');
    await click(getButton('pdf'));
    expect(document.querySelector<HTMLTextAreaElement>('#group-file-text')?.value).toBe(text);
    await click(getButton('Save'));
    await waitFor(() => expect(sent).toEqual([{ path: 'skill', body: { text } }]));
    expect(textOf()).not.toContain('Not saved');
  });

  it('asks before an uploaded skill takes the place of one in the group', async () => {
    skillThere = true;
    await renderDom(groupPage());
    await waitFor(() => expect(textOf()).toContain('For PDF files'));
    await pick('#group-skills-pick', [inFolder('pdf/SKILL.md', 'hi')]);
    await waitFor(() => expect(textOf()).toContain('Replace pdf?'));
    expect(sent).toEqual([]);
    await click(getButton('Replace'));
    const files = [{ path: 'pdf/SKILL.md', dataBase64: 'aGk=' }];
    await waitFor(() => expect(sent).toEqual([{ path: 'add skills', body: { files, replace: true } }]));
  });

  it('keeps an edited file that is not saved while the page is away, then saves it', async () => {
    await renderDom(groupPage());
    await waitFor(() => expect(textOf()).toContain('notes.md'));
    await click(getButton('notes.md'));
    expect(textOf('#group-file')).toContain('Prices are in cents.');
    await click(document.querySelector<HTMLButtonElement>('.group-file-view button')!);
    await typeInto(document.querySelector<HTMLTextAreaElement>('#group-file-text')!, 'Dates are UTC.');
    await cleanup();
    await renderDom(groupPage());
    await waitFor(() => expect(textOf()).toContain('Not saved'));
    await click(getButton('notes.md'));
    expect(document.querySelector<HTMLTextAreaElement>('#group-file-text')?.value).toBe('Dates are UTC.');
    await typeInto(document.querySelector<HTMLInputElement>('#group-file-name')!, 'rules.md');
    await click(getButton('Save'));
    await waitFor(() =>
      expect(sent).toEqual([{ path: 'file', body: { name: 'rules.md', content: 'Dates are UTC.' } }]),
    );
    expect(textOf()).not.toContain('Not saved');
  });

  it('uploads several files at once, and asks before one takes the place of another', async () => {
    await renderDom(groupPage());
    await waitFor(() => expect(textOf()).toContain('notes.md'));
    await pick('#group-files-pick', [new File(['a'], 'a.md'), new File(['b'], 'b.md')]);
    await waitFor(() =>
      expect(sent).toEqual([
        {
          path: 'add files',
          body: {
            files: [
              { name: 'a.md', content: 'a' },
              { name: 'b.md', content: 'b' },
            ],
          },
        },
      ]),
    );
    await pick('#group-files-pick', [new File(['new'], 'notes.md')]);
    await waitFor(() => expect(textOf()).toContain('Replace notes.md?'));
    expect(sent).toHaveLength(1);
    await click(getButton('Replace'));
    await waitFor(() => expect(sent).toHaveLength(2));
    await pick('#group-files-pick', [new File(['x'.repeat(16_001)], 'long.md')]);
    await waitFor(() => expect(textOf('[role="alert"]')).toContain('long.md is longer than 16,000'));
  });

  it('uploads the skills in a folder without what does not belong to them', async () => {
    await renderDom(groupPage());
    await waitFor(() => expect(textOf()).toContain('notes.md'));
    await pick('#group-skills-pick', [inFolder('repo/README.md', 'x')]);
    await waitFor(() => expect(textOf('[role="alert"]')).toContain('There is no SKILL.md'));
    await pick('#group-skills-pick', [
      inFolder('repo/README.md', 'x'),
      inFolder('repo/pdf/SKILL.md', 'hi'),
      inFolder('repo/pdf/.git/config', 'x'),
      inFolder('repo/pdf/scripts/run.sh', 'yo'),
    ]);
    await waitFor(() =>
      expect(sent).toEqual([
        {
          path: 'add skills',
          body: {
            files: [
              { path: 'repo/pdf/SKILL.md', dataBase64: 'aGk=' },
              { path: 'repo/pdf/scripts/run.sh', dataBase64: 'eW8=' },
            ],
          },
        },
      ]),
    );
  });

  it('counts only tasks nobody works on that wait for another project', () => {
    const list = [
      task('a', 'p1', { status: 'done' }),
      task('b', 'p1'),
      task('c', 'p2', { dependsOn: ['a'] }),
      task('d', 'p2', { dependsOn: ['c'] }),
      task('e', 'p2', { dependsOn: ['b'] }),
      task('f', 'p2', { dependsOn: ['b'], status: 'in_progress' }),
    ];
    expect(crossProjectWaits(list).map((w) => w.task.id)).toEqual(['e']);
  });
});

describe('the dialogs', () => {
  it('makes a group of the picked projects and offers none that is in another', async () => {
    const saved = vi.fn();
    await renderDom(createElement(GroupDialog, { groups: [shop], projects, onSaved: saved, onClose: noop }));
    expect(textOf()).toContain('Already in Shop');
    expect(box('Backend').disabled).toBe(true);
    await typeInto(document.querySelector<HTMLInputElement>('#group-name')!, 'Home');
    await click(box('Alone'));
    await click(getButton('Create group'));
    await waitFor(() => expect(saved).toHaveBeenCalled());
    expect(sent).toEqual([{ path: 'create', body: { name: 'Home', projectIds: ['p3'] } }]);
  });

  it('names the tasks that still wait before a project leaves, and goes on only when asked again', async () => {
    const saved = vi.fn();
    await renderDom(
      createElement(GroupDialog, { group: shop, groups: [shop], projects, onSaved: saved, onClose: noop }),
    );
    await click(box('Backend'));
    await click(getButton('Save'));
    await waitFor(() => expect(textOf()).toContain('FRO-9 in Frontend waits for BAC-14 in Backend'));
    expect(saved).not.toHaveBeenCalled();
    await click(getButton('Save anyway'));
    await waitFor(() => expect(saved).toHaveBeenCalled());
    expect(sent.map((s) => (s.body as { dropWaits: boolean }).dropWaits)).toEqual([false, true]);
  });

  it('refuses a file outside the project before it sends anything', async () => {
    await renderDom(
      createElement(GroupProjectDialog, {
        group: shop,
        member: shop.projects[0]!,
        project: backend,
        others: [frontend],
        onSaved: noop,
        onClose: noop,
      }),
    );
    const file = document.querySelector<HTMLInputElement>('#group-contract')!;
    await typeInto(file, '../secrets.env');
    await click(getButton('Save'));
    expect(textOf()).toContain('Give a file inside the project');
    expect(sent).toEqual([]);
    await typeInto(file, 'api.yaml');
    await click(box('Frontend'));
    await click(getButton('Save'));
    await waitFor(() =>
      expect(sent[0]?.body).toEqual({ role: 'The API', contractFile: 'api.yaml', uses: ['p2'] }),
    );
  });

  it('removing a project others wait for asks once more', async () => {
    const deleted = vi.fn();
    await renderDom(
      createElement(ProjectDeleteConfirm, { project: backend, onDeleted: deleted, onCancel: noop }),
    );
    await click(getButton('Remove from Emberline'));
    await waitFor(() => expect(textOf()).toContain('waits for BAC-14 in Backend'));
    expect(deleted).not.toHaveBeenCalled();
    await click(getButton('Remove from Emberline'));
    await waitFor(() => expect(deleted).toHaveBeenCalled());
  });
});

describe('where groups show', () => {
  it('Projects lists the groups first, then the projects in none', async () => {
    await renderDom(
      createElement(ProjectsPage, {
        projects,
        groups: [shop],
        error: null,
        onRetry: done,
        runs: [],
        onNewProject: noop,
      }),
    );
    expect([...document.querySelectorAll('h2')].map((h) => h.textContent)).toEqual([
      'Groups',
      'Not in a group',
    ]);
    expect([...document.querySelectorAll('.home-row-title')].map((a) => a.textContent)).toEqual([
      'Shop',
      'Alone',
    ]);
  });

  it('the sidebar folds a group, keeps the open project in sight and remembers it', async () => {
    const sidebar = () =>
      createElement(AppSidebar, {
        collapsed: false,
        onToggleCollapse: noop,
        location: '/projects/p1/tasks',
        system: undefined,
        updatesAvailable: 0,
        projects,
        groups: [shop],
        runs: [testRun('r1', { projectId: 'p2', status: { kind: 'needs_you', reason: 'question' } })],
        activeProject: backend,
        needsYou: 1,
        running: 0,
        onNewTask: noop,
        onOpenCommandPalette: noop,
      });
    await renderDom(sidebar());
    const group = () => document.querySelector('[role="group"][aria-label="Shop"]')!;
    expect(group().textContent).toContain('Frontend');
    expect(group().querySelector('.nav-fold-row .status-mark')).not.toBeNull();
    const fold = document.querySelector('.nav-fold')!;
    expect(fold.getAttribute('aria-label')).toBe('Hide the projects of Shop');
    await click(fold);
    expect(group().textContent).not.toContain('Frontend');
    expect(group().textContent).toContain('Backend');
    await cleanup();
    await renderDom(sidebar());
    expect(group().textContent).not.toContain('Frontend');
  });

  it("Home's filter shows the runs of one group", async () => {
    await renderDom(
      createElement(HomePage, {
        runs: [
          testRun('r1', { projectId: 'p1', title: 'In the shop' }),
          testRun('r3', { projectId: 'p3', title: 'Elsewhere' }),
        ],
        runsLoading: false,
        runsError: null,
        onRetryRuns: done,
        projects,
        groups: [shop],
        onOpenRun: noop,
        onNewTask: noop,
        onNewProject: noop,
        onSearch: noop,
      }),
    );
    expect(textOf('.home')).toContain('Elsewhere');
    await choose(document.querySelector<HTMLButtonElement>('.home-project')!, 'group:g1');
    await waitFor(() => expect(textOf('.home')).not.toContain('Elsewhere'));
    expect(textOf('.home')).toContain('In the shop');
  });

  it('a card says which project the task it waits for is in', () => {
    const blocker = { id: 'x', key: 'BAC-14', title: 'Orders', status: 'ready' as const };
    expect(blockerName(blocker)).toBe('BAC-14');
    expect(waitingLabel([{ ...blocker, otherProject: { id: 'p1', name: 'Backend' } }])).toContain(
      'BAC-14 in Backend',
    );
  });
});
