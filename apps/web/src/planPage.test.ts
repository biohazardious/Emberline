// @vitest-environment happy-dom
import { FactorySettings, type ProjectRoadmapState } from '@emberline/protocol';
import { act, createElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { api, ApiRequestError } from './api';
import type * as ApiModule from './api';
import { apiRoutes, choose, cleanup, click, getButton, renderDom, typeInto, waitFor } from './domRender';
import { PlanPage } from './pages/PlanPage';
import { installDialog, testRun } from './testRun';
import { Toasts } from './toast';

vi.mock('./api', async (importOriginal) => ({
  ...(await importOriginal<typeof ApiModule>()),
  api: vi.fn(),
}));

function makeSettings(): FactorySettings {
  const defaultChain = [{ agent: 'claude' as const, model: 'opus' as const, credential: 'login' as const }];
  return FactorySettings.parse({
    enabledProviders: ['claude', 'codex'],
    personaRoutes: {
      product_owner: defaultChain,
      architect: defaultChain,
      ui_ux: defaultChain,
      coder: defaultChain,
      dba: defaultChain,
      qa: defaultChain,
      security: defaultChain,
    },
  });
}

const BASE_PLAN: ProjectRoadmapState = {
  projectId: 'p1',
  visionSummary:
    'Self-hosted platform that runs official AI coding CLIs against a ticket board in isolated git worktrees.',
  totalItems: 4,
  completedItems: 1,
  completionPercent: 25,
  milestones: [
    {
      id: 'm1',
      code: 'M1',
      title: 'Core gameplay',
      description: 'Core mechanics and loop',
      status: 'active',
      items: [
        {
          id: 'a',
          milestoneId: 'm1',
          title: 'Flap physics',
          description: '',
          category: 'feature',
          persona: 'coder',
          preferredAgent: 'claude',
          preferredModel: 'auto',
          priority: 2,
          status: 'done',
          ticketId: null,
          ticketKey: null,
          createdAt: '2026-10-15T00:00:00.000Z',
        },
        {
          id: 'b',
          milestoneId: 'm1',
          title: 'Pipe spawner',
          description: '',
          category: 'architecture',
          persona: 'architect',
          preferredAgent: 'claude',
          preferredModel: 'auto',
          priority: 2,
          status: 'in_progress',
          ticketId: null,
          ticketKey: null,
          createdAt: '2026-10-15T00:00:00.000Z',
        },
        {
          id: 'c',
          milestoneId: 'm1',
          title: 'Score counter',
          description: 'shows the best score',
          category: 'feature',
          persona: 'coder',
          preferredAgent: 'claude',
          preferredModel: 'auto',
          priority: 1,
          status: 'planned',
          ticketId: null,
          ticketKey: null,
          createdAt: '2026-10-15T00:00:00.000Z',
        },
      ],
    },
    {
      id: 'm2',
      code: 'M2',
      title: 'Android release',
      description: 'Packaging and store readiness',
      status: 'planned',
      items: [
        {
          id: 'd',
          milestoneId: 'm2',
          title: 'Clean APK build',
          description: '',
          category: 'qa_security',
          persona: 'qa',
          preferredAgent: 'claude',
          preferredModel: 'auto',
          priority: 3,
          status: 'idea',
          ticketId: 't-94',
          ticketKey: 'FBA-94',
          createdAt: '2026-10-15T00:00:00.000Z',
        },
      ],
    },
  ],
  suggestions: [
    {
      id: 's1',
      title: 'Add offline leaderboard cache',
      rationale: 'Keep high scores available when the device has no network connection.',
      implementationPrompt: 'Cache top 50 scores in local storage.',
      category: 'feature',
      impact: 'high',
      effort: 'small',
      persona: 'coder',
      preferredAgent: 'claude',
      preferredModel: 'sonnet',
      suggestedMilestoneCode: 'M2',
    },
  ],
  updatedAt: '2026-10-15T00:00:00.000Z',
};

function clonePlan(overrides: Partial<ProjectRoadmapState> = {}): ProjectRoadmapState {
  return structuredClone({
    ...BASE_PLAN,
    ...overrides,
  });
}

beforeEach(() => {
  localStorage.clear();
});

afterEach(async () => {
  await cleanup();
  vi.mocked(api).mockReset();
});

function mock(routes: Record<string, (body?: unknown) => unknown> = {}, plan = () => clonePlan()) {
  vi.mocked(api).mockImplementation(
    apiRoutes({
      'GET /api/runs': () => [],
      'GET /api/factory/settings': () => makeSettings(),
      'GET /api/projects/p1/roadmap': plan,
      ...routes,
    }),
  );
}

async function open() {
  const { container } = await renderDom(createElement(PlanPage, { projectId: 'p1' }), {
    path: '/projects/p1/tasks?view=plan',
  });
  await waitFor(() => expect(container.textContent).toContain('Core gameplay'));
  return container;
}

const labelled = (container: Element, label: string) =>
  container.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`)!;

async function pick(container: Element, menu: string, item: string) {
  await click(labelled(container, menu));
  const entry = [...container.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((el) =>
    el.textContent?.includes(item),
  );
  if (!entry) throw new Error(`no ${item} in ${menu}`);
  await click(entry);
}

describe('the Plan', () => {
  it('shows the milestones with their tasks, how far they are, and the ideas', async () => {
    mock();
    const container = await open();
    expect([...container.querySelectorAll('h2')].map((h) => h.textContent)).toEqual([
      'Core gameplay',
      'Android release',
      'Ideas',
    ]);
    expect(container.textContent).toContain('1 of 4 done');
    expect(container.textContent).toContain('1 of 3 done');
    // A task on the board leads there; one that is not can be started from here.
    expect(container.querySelector('a.plan-item-title')?.getAttribute('href')).toContain('ticket=');
    expect(labelled(container, 'Start Score counter')).not.toBeNull();
    expect(labelled(container, 'Start Clean APK build')).toBeNull();
  });

  it('filters by status, persona and priority and by words, and hides milestones without a match', async () => {
    mock();
    const container = await open();
    const filter = (label: string, value: string) =>
      choose(container.querySelector<HTMLButtonElement>(`.ui-select[aria-label="${label}"]`)!, value);
    const titles = () => [...container.querySelectorAll('.plan-item-title')].map((el) => el.textContent);
    const idea = 'Add offline leaderboard cache';
    await filter('Filter by priority', '3');
    await filter('Filter by persona', 'qa');
    expect(titles()).toEqual(['Clean APK build', idea]);
    expect(container.textContent).not.toContain('Core gameplay');
    await click(getButton('Clear filter', container));
    await filter('Filter by status', 'off_board');
    expect(titles()).toEqual(['Score counter', idea]);
    await filter('Filter by status', '');
    const field = container.querySelector<HTMLInputElement>('input[type="search"]')!;
    await typeInto(field, 'best score');
    expect(titles()).toEqual(['Score counter', idea]);
    await typeInto(field, 'nothing like it');
    expect(container.textContent).toContain('Nothing in the plan matches.');
  });

  it('starts one task or a whole milestone, and can add a task to the board without starting it', async () => {
    const sent: unknown[] = [];
    mock({
      'POST /api/projects/p1/roadmap/dispatch': (body) => {
        sent.push(body);
        return { roadmap: clonePlan(), createdTickets: [{ id: 't1' }], startedRun: null };
      },
    });
    const container = await open();
    await click(labelled(container, 'Start Score counter'));
    expect(container.textContent).toContain('Not on the board');
    await click(labelled(container, 'Add Score counter to the board'));
    expect(container.querySelector('.plan-notice')?.textContent).toBe('1 task added to the board.');
    await click(labelled(container, 'Start Core gameplay'));
    expect(sent).toEqual([
      { itemIds: ['c'], autoStart: true },
      { itemIds: ['c'], autoStart: false },
      { itemIds: ['b', 'c'], autoStart: true },
    ]);
  });

  it('adds a task to a milestone, a task anywhere, and a milestone', async () => {
    const added: unknown[] = [];
    const add = (what: string) => (body?: unknown) => {
      added.push([what, body]);
      return clonePlan();
    };
    mock({
      'POST /api/projects/p1/roadmap/items': add('item'),
      'POST /api/projects/p1/roadmap/milestones': add('milestone'),
    });
    const container = await open();
    await typeInto(
      container.querySelector<HTMLInputElement>('input[aria-label="New task in Core gameplay"]')!,
      'Add sound effects',
    );
    await click(getButton('Add', container.querySelector('#plan-milestone-m1')!));
    const form = container.querySelector('.plan-add-any')!;
    await typeInto(form.querySelector<HTMLInputElement>('#plan-add')!, 'Fix the menu');
    await click(getButton('Add', form));
    await choose(form.querySelector<HTMLButtonElement>('.ui-select')!, 'new');
    await typeInto(form.querySelector<HTMLInputElement>('#plan-add')!, 'Store release');
    await click(getButton('Add', form));
    expect(added).toEqual([
      ['item', { milestoneId: 'm1', title: 'Add sound effects' }],
      ['item', { milestoneId: 'auto', title: 'Fix the menu' }],
      ['milestone', { title: 'Store release' }],
    ]);
  });

  it('keeps what was typed when adding it fails, and says why', async () => {
    mock({
      'POST /api/projects/p1/roadmap/items': () => {
        throw new Error('disk is full');
      },
    });
    const container = await open();
    const field = container.querySelector<HTMLInputElement>('#plan-add')!;
    await typeInto(field, 'Fix the menu');
    await click(getButton('Add', container.querySelector('.plan-add-any')!));
    expect(container.querySelector('[role="alert"]')?.textContent).toContain('disk is full');
    expect(field.value).toBe('Fix the menu');
  });

  it('collapses a milestone, and changes the agent, the state and the place of a task', async () => {
    const calls: unknown[] = [];
    mock({
      'PATCH /api/projects/p1/roadmap/items/c': (body) => {
        calls.push(body);
        return clonePlan();
      },
      'DELETE /api/projects/p1/roadmap/items/c': () => {
        calls.push('removed');
        return clonePlan();
      },
    });
    const container = await open();
    const toggle = getButton('Core gameplay', container);
    await click(toggle);
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    expect(container.textContent).not.toContain('Flap physics');
    await click(toggle);

    await pick(container, 'More for Score counter', 'Choose agent and model');
    await choose(container.querySelector<HTMLButtonElement>('.plan-agent .ui-select')!, 'codex');
    await pick(container, 'More for Score counter', 'Mark done');
    await pick(container, 'More for Score counter', 'Remove from the plan');
    expect(calls).not.toContain('removed');
    vi.spyOn(window, 'confirm').mockReturnValueOnce(true);
    await pick(container, 'More for Score counter', 'Remove from the plan');
    expect(calls).toEqual([
      expect.objectContaining({ preferredAgent: 'codex' }),
      { status: 'done' },
      'removed',
    ]);
  });

  it('asks before a task with unmerged work is marked done', async () => {
    const sent: unknown[] = [];
    mock({
      'PATCH /api/projects/p1/roadmap/items/c': (body) => {
        sent.push(body);
        if (!(body as { withoutMerging?: boolean }).withoutMerging)
          throw new ApiRequestError(409, 'merge_required', 'EL-3 may hold work.');
        return clonePlan();
      },
    });
    const container = await open();
    const ask = vi.spyOn(window, 'confirm').mockReturnValueOnce(false).mockReturnValueOnce(true);
    await pick(container, 'More for Score counter', 'Mark done');
    expect(sent).toEqual([{ status: 'done' }]);
    expect(container.querySelector('.plan-said')).toBeNull();
    await pick(container, 'More for Score counter', 'Mark done');
    expect(ask.mock.calls[1]![0]).toContain('without merging');
    expect(sent.slice(1)).toEqual([{ status: 'done' }, { status: 'done', withoutMerging: true }]);
  });

  it('writes the plan at once or with an agent, and leads to the agent while it works', async () => {
    const modes: unknown[] = [];
    mock({
      'POST /api/projects/p1/roadmap/auto-generate': (body) => {
        modes.push(body);
        return { roadmap: clonePlan(), agentRun: null };
      },
    });
    const container = await open();
    await pick(container, 'Write the plan', 'From PROJECT.md');
    await pick(container, 'Write the plan', 'With an agent');
    expect(modes).toEqual([{ mode: 'instant' }, { mode: 'agent' }]);
    await cleanup();

    mock({
      'GET /api/runs': () => [testRun('r9', { title: '[Roadmap] shop', endedAt: null, state: 'working' })],
    });
    const planning = await open();
    expect(planning.querySelector('.plan-notice a')?.getAttribute('href')).toBe('/runs/r9');
    await click(labelled(planning, 'Write the plan'));
    expect(getButton(/An agent is working on it/, planning).disabled).toBe(true);
  });

  it('suggests ideas about a topic, adds one to the plan and dismisses one', async () => {
    const calls: unknown[] = [];
    const answer = (name: string, value: () => unknown) => (body?: unknown) => {
      calls.push([name, body]);
      return value();
    };
    mock({
      'POST /api/projects/p1/roadmap/brainstorm': answer('suggest', () => ({
        roadmap: clonePlan(),
        agentRun: null,
      })),
      'POST /api/projects/p1/roadmap/items': answer('add', () => {
        const next = clonePlan();
        next.milestones[1]!.items.push({
          ...next.milestones[0]!.items[0]!,
          title: 'Add offline leaderboard cache',
        });
        return next;
      }),
      'DELETE /api/projects/p1/roadmap/items/s1': answer('drop', clonePlan),
    });
    const container = await open();
    const ideas = container.querySelector('.plan-ideas')!;
    await typeInto(ideas.querySelector<HTMLInputElement>('input')!, 'accessibility');
    await click(getButton('Suggest ideas', ideas));
    await click(labelled(container, 'Add Add offline leaderboard cache to the plan'));
    expect(calls).toEqual([
      ['suggest', { mode: 'instant', focus: 'accessibility', leadPersona: 'product_owner' }],
      ['add', expect.objectContaining({ milestoneId: 'm2', title: 'Add offline leaderboard cache' })],
      ['drop', undefined],
    ]);
    expect(container.querySelector('.plan-notice')?.textContent).toBe(
      'Added to Android release, not on the board yet.',
    );
  });

  it('shows all that an agent would be told before an idea starts', async () => {
    mock();
    const container = await open();
    expect(container.textContent).not.toContain('Cache top 50 scores');
    const ideas = container.querySelector('.plan-ideas')!;
    await click(getButton('Full instructions', ideas));
    expect(ideas.textContent).toContain('Cache top 50 scores in local storage.');
  });

  it('asks an agent for ideas with a button beside the quick ones', async () => {
    const sent: unknown[] = [];
    mock({
      'POST /api/projects/p1/roadmap/brainstorm': (body) => {
        sent.push(body);
        return { roadmap: { ...clonePlan(), suggestions: [] }, agentRun: testRun('r9', { endedAt: null }) };
      },
    });
    const container = await open();
    const ideas = container.querySelector('.plan-ideas')!;
    await typeInto(ideas.querySelector<HTMLInputElement>('input')!, 'accessibility');
    await click(getButton('Ask an agent', ideas));
    expect(sent).toEqual([{ mode: 'agent', focus: 'accessibility', leadPersona: 'product_owner' }]);
    // One agent at a time; and without ideas there is nothing for the menu to do.
    expect(getButton('Working…', ideas).disabled).toBe(true);
    expect(ideas.querySelector('[aria-label="More for ideas"]')).toBeNull();
  });

  it('puts an idea on the board without starting it', async () => {
    const sent: unknown[] = [];
    mock({
      'POST /api/projects/p1/roadmap/dispatch': (body) => {
        sent.push(body);
        return { roadmap: clonePlan(), createdTickets: [{ id: 't1' }], startedRun: null };
      },
    });
    const container = await open();
    await click(labelled(container, 'Other ways to add Add offline leaderboard cache'));
    await click(getButton('Add to plan and board'));
    // It is what the button does from now on.
    expect(labelled(container, 'Add Add offline leaderboard cache to the plan and the board')).toBeTruthy();
    expect(sent).toEqual([{ suggestionIds: ['s1'], autoStart: false }]);
  });

  it('takes a dismissed idea back, and removes it when nobody does', async () => {
    const dropped = vi.fn(() => clonePlan());
    mock({ 'DELETE /api/projects/p1/roadmap/items/s1': dropped });
    let container = await open();
    const title = 'Add offline leaderboard cache';
    const toasts = await renderDom(createElement(Toasts));
    const dismiss = async () => {
      await click(labelled(container, `More for ${title}`));
      await click(getButton('Dismiss', container));
    };
    await dismiss();
    expect(container.querySelector('.plan-ideas')?.textContent).not.toContain(title);
    await click(getButton('Undo', toasts.container));
    expect(container.querySelector('.plan-ideas')?.textContent).toContain(title);
    expect(dropped).not.toHaveBeenCalled();
    // The same with the keyboard, but not while typing.
    await dismiss();
    const undo = (target: EventTarget) =>
      act(async () => {
        target.dispatchEvent(new KeyboardEvent('keydown', { key: 'z', ctrlKey: true, bubbles: true }));
      });
    await undo(container.querySelector('.plan-ideas input')!);
    expect(container.querySelector('.plan-ideas')?.textContent).not.toContain(title);
    await undo(document.body);
    expect(container.querySelector('.plan-ideas')?.textContent).toContain(title);
    // Closing the message is the end of it.
    await dismiss();
    await click(labelled(toasts.container, 'Dismiss'));
    expect(dropped).toHaveBeenCalledTimes(1);
    await cleanup();
    dropped.mockClear();
    // Leaving the page is no change of mind.
    container = await open();
    await dismiss();
    await cleanup();
    expect(dropped).toHaveBeenCalledTimes(1);
  });

  it('asks with their number before it starts all ideas', async () => {
    const sent: unknown[] = [];
    mock({
      'POST /api/projects/p1/roadmap/dispatch': (body) => {
        sent.push(body);
        return { roadmap: clonePlan(), createdTickets: [], startedRun: null };
      },
    });
    const asked = vi.spyOn(window, 'confirm').mockClear().mockReturnValue(false);
    const container = await open();
    await pick(container, 'More for ideas', 'Start all ideas');
    expect(asked.mock.calls[0]?.[0]).toContain('Start 1 task?');
    expect(sent).toEqual([]);
    asked.mockReturnValue(true);
    await pick(container, 'More for ideas', 'Start all ideas');
    await waitFor(() => expect(sent).toEqual([{ suggestionIds: ['s1'], autoStart: true }]));
    asked.mockRestore();
  });

  it('renames a milestone, and changes a task and its milestone', async () => {
    installDialog();
    const sent: unknown[] = [];
    let fails = true;
    mock({
      'PATCH /api/projects/p1/roadmap/milestones/m1': (body) => {
        sent.push(body);
        return clonePlan();
      },
      'PATCH /api/projects/p1/roadmap/items/c': (body) => {
        if (fails) throw new Error('The disk is full');
        sent.push(body);
        return clonePlan();
      },
    });
    const container = await open();
    const dialog = () => document.querySelector<HTMLElement>('#plan-edit');
    await pick(container, 'More for Core gameplay', 'Rename milestone');
    await typeInto(dialog()!.querySelector('input')!, 'The game itself ');
    await click(getButton('Save', dialog()!));
    await waitFor(() => expect(dialog()).toBeNull());

    await pick(container, 'More for Score counter', 'Edit');
    await typeInto(dialog()!.querySelector('input')!, 'Score and record');
    await typeInto(dialog()!.querySelector('textarea')!, 'Shows both.');
    const [who, , milestone] = dialog()!.querySelectorAll<HTMLButtonElement>('.ui-select');
    await choose(who!, 'ui_ux');
    await choose(milestone!, 'm2');
    await click(getButton('Save', dialog()!));
    await waitFor(() => expect(dialog()!.textContent).toContain('The disk is full'));
    expect(dialog()!.querySelector('input')!.value).toBe('Score and record');
    fails = false;
    await click(getButton('Save', dialog()!));
    await waitFor(() => expect(dialog()).toBeNull());
    expect(sent).toEqual([
      { title: 'The game itself' },
      { title: 'Score and record', description: 'Shows both.', persona: 'ui_ux', milestoneId: 'm2' },
    ]);
  });

  it('only moves a task that is on the board, and asks before changes are lost', async () => {
    installDialog();
    const plan = clonePlan();
    plan.milestones[0]!.items[2]!.ticketId = 't1';
    mock({}, () => plan);
    const asked = vi.spyOn(window, 'confirm').mockClear().mockReturnValue(false);
    const container = await open();
    const dialog = () => document.querySelector<HTMLElement>('#plan-edit');
    await pick(container, 'More for Score counter', 'Move to another milestone');
    expect(dialog()!.querySelectorAll('input, textarea')).toHaveLength(0);
    await choose(dialog()!.querySelector<HTMLButtonElement>('.ui-select')!, 'm2');
    await click(getButton('Cancel', dialog()!));
    expect(asked).toHaveBeenCalledTimes(1);
    expect(dialog()).not.toBeNull();
    asked.mockRestore();
  });
});
