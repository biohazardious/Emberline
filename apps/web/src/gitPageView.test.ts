// @vitest-environment happy-dom
import type { GitBranch, GitPageStatus, GitSync } from '@emberline/protocol';
import { createElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { api, ApiRequestError } from './api';
import type * as ApiModule from './api';
import {
  apiRoutes,
  choices,
  choose,
  cleanup,
  click,
  getButton,
  queryButton,
  renderDom,
  settle,
  waitFor,
} from './domRender';
import { GitPage } from './pages/GitPage';
import { setAsideNoteText } from './components/git/GitStatusStrip';

vi.mock('./api', async (importOriginal) => ({
  ...(await importOriginal<typeof ApiModule>()),
  api: vi.fn(),
}));

// The Commits tab imports the diff editor; Monaco does not load in a DOM test.
vi.mock('./components/MonacoDiff', () => ({ MonacoDiff: () => null }));

const sync = (over: Partial<GitSync> = {}): GitSync => ({
  state: 'idle',
  at: null,
  branch: null,
  files: [],
  message: null,
  ...over,
});
const status = (over: Partial<GitPageStatus> = {}): GitPageStatus =>
  ({
    isGitRepo: true,
    defaultBranch: 'main',
    workingBranch: 'develop',
    checkedOut: 'develop',
    workingMismatch: false,
    mainBehindWorking: 3,
    latestTag: 'v0.8.0',
    hasOrigin: true,
    originUrl: 'https://github.com/o/app.git',
    working: 'up_to_date',
    main: 'up_to_date',
    workingCounts: null,
    mainCounts: null,
    checkedAt: null,
    autoPull: true,
    sync: sync(),
    forgeRelease: false,
    release: { ok: true, reason: null },
    releaseJob: null,
    releaseDraft: null,
    releaseSummary: { head: null, commits: 0, tickets: 0, checks: [], hasChangelog: false },
    backups: [],
    tagsDifferFromOrigin: [],
    tagsNamedLikeBranches: [],
    originRefsUnread: false,
    notOnOrigin: { working: null, main: null },
    ...over,
  }) as GitPageStatus;
const branch = (name: string, kind: GitBranch['kind']) =>
  ({ name, kind, liveRuns: [] }) as unknown as GitBranch;

const calls: string[] = [];
function serve(s: GitPageStatus, extra: Record<string, (body: unknown) => unknown> = {}) {
  const log =
    (key: string, fn: (b: unknown) => unknown = () => ({})) =>
    (b: unknown) => {
      calls.push(`${key} ${JSON.stringify(b ?? null)}`);
      return fn(b);
    };
  vi.mocked(api).mockImplementation(
    apiRoutes({
      'GET /api/projects/p1/git': () => s,
      'GET /api/projects/p1/git/branches': () => [
        branch('develop', 'working'),
        branch('main', 'main'),
        branch('emberline/x', 'run'),
        branch('12112026_backup', 'origin'),
        branch('emberline/on-origin', 'origin'),
      ],
      'PATCH /api/projects/p1/git': log('PATCH'),
      'POST /api/projects/p1/git/fetch': log('fetch'),
      'POST /api/projects/p1/git/pull': log('pull'),
      'POST /api/projects/p1/git/match-origin': log('match'),
      'POST /api/projects/p1/git/working-branch': log('working'),
      ...Object.fromEntries(Object.entries(extra).map(([k, v]) => [k, log(k, v)])),
    }),
  );
}
const open = (path = '/projects/p1/git') => renderDom(createElement(GitPage, { projectId: 'p1' }), { path });

beforeEach(() => {
  calls.length = 0;
});
afterEach(cleanup);

describe('Git page', () => {
  it('says the last read of origin failed instead of when it was read', async () => {
    serve(status({ checkFailed: true, checkedAt: new Date().toISOString() }));
    const view = await open();
    await waitFor(() =>
      expect(view.container.querySelector('.git-strip')?.textContent).toContain('read failed'),
    );
  });

  it('with main as the working branch the strip does not compare main with itself, and keeps the tag', async () => {
    serve(status({ workingBranch: 'main', mainBehindWorking: 0 }));
    const view = await open();
    await waitFor(() => expect(view.container.textContent).toContain('v0.8.0'));
    const strip = view.container.querySelector('.git-strip')?.textContent ?? '';
    expect(strip).not.toContain('not behind');
    expect(strip).not.toContain('has everything in');
    expect(strip).not.toContain('behind main');
  });

  it('pushes the working branch, and says how many commits wait', async () => {
    serve(status({ working: 'ahead', workingCounts: { ahead: 3, behind: 0 } }), {
      'POST /api/projects/p1/git/push': () => ({ branch: 'develop' }),
    });
    const view = await open();
    const button = () => view.container.querySelector<HTMLButtonElement>('#git-push');
    await waitFor(() => expect(button()?.textContent).toContain('Push develop3'));
    await click(button()!);
    await waitFor(() => expect(calls).toContain('POST /api/projects/p1/git/push null'));
  });

  it('has nothing to push once origin has it all, and offers no push while the branches differ', async () => {
    serve(status());
    const view = await open();
    await waitFor(() =>
      expect(view.container.querySelector<HTMLButtonElement>('#git-push')?.disabled).toBe(true),
    );
    await cleanup();
    serve(status({ working: 'diverged', sync: sync({ state: 'diverged' }) }));
    const other = await open();
    await waitFor(() => expect(other.container.textContent).toContain('Match origin'));
    expect(other.container.querySelector('#git-push')).toBeNull();
  });

  it('shows the status strip with a tab skeleton', async () => {
    serve(status());
    const view = await open();
    await waitFor(() => expect(view.container.textContent).toContain('3 commits behind'));
    const text = view.container.textContent ?? '';
    expect(text).toContain('v0.8.0');
    expect(text).toContain('Up to date with origin');
    const tabs = [...view.container.querySelectorAll('[role="tab"]')].map((t) => t.textContent);
    expect(tabs).toEqual(['Commits', 'Branches', 'Release', 'Deploy']);
    // Run branches stay out of the picker; a branch only on origin is offered (picking it checks it out).
    const branches = view.container.querySelector<HTMLButtonElement>('.git-strip .ui-select')!;
    await settle();
    const offered = await choices(branches);
    expect(offered.map((o) => o.value)).toEqual(['develop', 'main', '12112026_backup']);
    expect(offered[2]!.label).toBe('12112026_backup (on origin)');
  });

  it("says when some of origin's branches could not be read", async () => {
    serve(status({ originRefsUnread: true }));
    const view = await open();
    await waitFor(() =>
      expect(view.container.textContent).toContain(
        "Some of origin's branches or tags could not be read. Emberline tries them again in a while.",
      ),
    );
  });

  it("says which of origin's tags are named like a branch", async () => {
    serve(status({ tagsNamedLikeBranches: ['main'] }));
    const view = await open();
    await waitFor(() =>
      expect(view.container.textContent).toContain('origin has a tag named like a branch (main)'),
    );
  });

  it("says which tags here differ from origin's", async () => {
    serve(status({ tagsDifferFromOrigin: ['v0.7.0'] }));
    const view = await open();
    await waitFor(() =>
      expect(view.container.textContent).toContain("The tag v0.7.0 here is not the same as origin's v0.7.0."),
    );
  });

  it('opens the tab named by the hash and Cut release opens Release', async () => {
    serve(status());
    const view = await open('/projects/p1/git#branches');
    await waitFor(() => getButton('Branches'));
    expect(getButton('Branches').getAttribute('aria-selected')).toBe('true');
    await click(getButton('More'));
    await click(getButton('Cut release'));
    expect(getButton('Release').getAttribute('aria-selected')).toBe('true');
    expect(window.location.hash).toBe('#release');
    expect(view.container.querySelector('[role="tabpanel"]')).not.toBeNull();
  });

  it('says so for a folder that is not a git repository, and shows nothing else', async () => {
    serve(status({ isGitRepo: false }));
    const view = await open();
    await waitFor(() => expect(view.container.textContent).toContain('not a git repository'));
    expect(view.container.querySelector('[role="tab"]')).toBeNull();
    expect(queryButton('Pull')).toBeNull();
  });

  it('asks for an origin and disables Pull without one', async () => {
    serve(status({ hasOrigin: false }));
    const view = await open();
    await waitFor(() => expect(view.container.textContent).toContain('No origin yet.'));
    expect(view.container.querySelector('a[href="/projects/p1/settings?tab=repository"]')).not.toBeNull();
    expect(getButton('Pull').disabled).toBe(true);
  });

  it('Pull, Refresh and the Auto-pull switch call core', async () => {
    serve(status());
    const view = await open();
    await waitFor(() => getButton('Pull'));
    await click(getButton('Pull'));
    await click(getButton('More'));
    await click(getButton('Refresh'));
    await click(view.container.querySelector('[role="switch"]') as HTMLElement);
    await waitFor(() => expect(calls).toEqual(['pull null', 'fetch null', 'PATCH {"autoPull":false}']));
  });

  it('says what it does while a pull runs', async () => {
    let end = () => undefined as void;
    serve(status(), {
      'POST /api/projects/p1/git/pull': () => new Promise<null>((done) => (end = () => done(null))),
    });
    const view = await open();
    await waitFor(() => getButton('Pull'));
    const said = () => [...view.container.querySelectorAll('[role="status"]')].map((e) => e.textContent);
    expect(said()).not.toContain('Pulling…');
    await click(getButton('Pull'));
    await waitFor(() => expect(said()).toContain('Pulling…'));
    end();
    await waitFor(() => expect(said()).not.toContain('Pulling…'));
  });

  it('switching the working branch posts it, and a 409 lists the live runs with their tickets', async () => {
    serve(status(), {
      'POST /api/projects/p1/git/working-branch': () => {
        throw new ApiRequestError(409, 'runs_live', 'Runs are live.', {
          runs: [
            { id: 'r1', ticketId: 't1', ticketKey: 'EMB-1', title: 'EMB-1 Fix login', status: 'live' },
            { id: 'r2', ticketId: null, ticketKey: null, title: 'Tidy up', status: 'waiting' },
            // A core from before the ticket fields says neither.
            { id: 'r3', title: 'Old core' },
          ],
        });
      },
    });
    const view = await open();
    await waitFor(() => expect(view.container.querySelector('.git-strip .ui-select')).not.toBeNull());
    await settle();
    const select = view.container.querySelector('.git-strip .ui-select') as HTMLButtonElement;
    await choose(select, 'main');
    await waitFor(() => expect(view.container.querySelector('.git-strip > [role="alert"]')).not.toBeNull());
    const alert = view.container.querySelector('.git-strip > [role="alert"]')!;
    const items = [...alert.querySelectorAll('li')].map((li) => li.textContent);
    expect(items).toEqual(['EMB-1 Fix login (running)', 'Tidy up (waiting to merge)', 'Old core']);
    expect(alert.querySelector('a[href="/projects/p1/tasks?ticket=t1"]')?.textContent).toBe('EMB-1');
    // Nothing is set aside from here.
    expect(queryButton('Set aside')).toBeNull();
  });

  it.each([
    ['conflict', { files: ['a.ts'] }, {}, 'Pull stopped: a.ts conflict', ['Resolve with a ticket']],
    [
      'conflict',
      { files: ['a.ts'], branch: 'develop' },
      { working: 'diverged' },
      'Pull stopped: a.ts conflict',
      ['Resolve with a ticket', 'Match origin…'],
    ],
    ['rewritten', {}, {}, "Origin's history was rewritten. Match origin keeps", ['Match origin…']],
    ['diverged', { message: 'Both moved.' }, {}, 'Both moved.', ['Match origin…']],
    ['workspace_dirty', {}, {}, 'Pull waits: the main workspace has uncommitted changes', []],
    ['main_unpushed', {}, {}, 'push or promote first', []],
    ['error', { message: 'Origin said no' }, {}, 'Origin said no', []],
    ['idle', { message: 'Checking the merge' }, {}, 'Checking the merge', []],
  ] as const)('shows the %s banner (%j, %j)', async (state, over, page, text, buttons) => {
    serve(
      status({ ...(page as Partial<GitPageStatus>), sync: sync({ state, ...(over as Partial<GitSync>) }) }),
    );
    const view = await open();
    await waitFor(() => expect(view.container.textContent).toContain(text));
    for (const b of ['Match origin…', 'Resolve with a ticket'])
      expect(queryButton(b) !== null).toBe((buttons as readonly string[]).includes(b));
  });

  it('a conflict in many files names ten in the banner and shows them all on request', async () => {
    const files = Array.from({ length: 90 }, (_, i) => `src/f${i + 1}.ts`);
    serve(status({ sync: sync({ state: 'conflict', files }) }));
    const view = await open();
    await waitFor(() => expect(view.container.textContent).toContain('and 80 more files conflict'));
    expect(view.container.textContent).not.toContain('src/f11.ts');
    await click(getButton('Show 90 files'));
    expect(view.container.querySelectorAll('.git-conflict-files li')).toHaveLength(90);
    await click(getButton('Hide files'));
    expect(view.container.querySelector('.git-conflict-files')).toBeNull();
  });

  it('Match origin… asks first, names the branch and the backup; Resolve with a ticket links to the ticket', async () => {
    serve(status({ sync: sync({ state: 'rewritten', branch: 'develop' }) }));
    await open();
    await waitFor(() => getButton('Match origin…'));
    await click(getButton('Match origin…'));
    const dialog = document.querySelector('[role="dialog"]')!;
    expect(dialog.textContent).toContain('refs/emberline/backup/develop-');
    // Cancel sends nothing.
    await click(getButton('Cancel', dialog));
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    expect(calls).toEqual([]);
    await click(getButton('Match origin…'));
    await click(getButton('Match origin', document.querySelector('[role="dialog"]')!));
    await waitFor(() => expect(calls).toContain('match {"branch":"develop"}'));
    await waitFor(() => expect(document.querySelector('[role="dialog"]')).toBeNull());
    await cleanup();

    // From a conflict whose branch has diverged from origin, too; the dialog says what only the backup keeps.
    calls.length = 0;
    serve(
      status({
        working: 'diverged',
        notOnOrigin: { working: 2, main: null },
        sync: sync({ state: 'conflict', branch: 'develop', files: ['a.ts'] }),
      }),
    );
    await open();
    await waitFor(() => getButton('Match origin…'));
    await click(getButton('Match origin…'));
    expect(document.querySelector('[role="dialog"]')?.textContent).toContain(
      '2 commits of develop are not on origin; Match origin keeps them only in the backup.',
    );
    await click(getButton('Match origin', document.querySelector('[role="dialog"]')!));
    await waitFor(() => expect(calls).toContain('match {"branch":"develop"}'));
    await cleanup();

    serve(status({ sync: sync({ state: 'conflict', files: ['a.ts'] }) }), {
      'POST /api/projects/p1/git/pull/ticket': () => ({ ticketId: 't9' }),
    });
    const view = await open();
    await waitFor(() => getButton('Resolve with a ticket'));
    await click(getButton('Resolve with a ticket'));
    await waitFor(() =>
      expect(view.container.querySelector('a[href="/projects/p1/tasks?ticket=t9"]')).not.toBeNull(),
    );
  });
});

describe('Match origin blocked by runs', () => {
  const blocking = [
    {
      id: 'r38',
      ticketId: 't38',
      ticketKey: 'EMB-38',
      title: 'EMB-38 Merge origin/main into main',
      status: 'waiting',
    },
    { id: 'r40', ticketId: 't40', ticketKey: 'EMB-40', title: 'EMB-40 Add a page', status: 'live' },
  ];
  it('keeps the dialog open, lists the runs with their tickets, and sets them aside on request', async () => {
    serve(status({ sync: sync({ state: 'rewritten', branch: 'develop' }) }), {
      'POST /api/projects/p1/git/match-origin': (body) => {
        if ((body as { setAside?: string[] }).setAside) return sync({ state: 'pulled' });
        throw new ApiRequestError(409, 'runs_live', 'develop stays as it is while runs are live.', {
          runs: blocking,
        });
      },
    });
    const view = await open();
    await waitFor(() => getButton('Match origin…'));
    await click(getButton('Match origin…'));
    await click(getButton('Match origin', document.querySelector('[role="dialog"]')!));
    await waitFor(() =>
      expect(document.querySelector('[role="dialog"]')?.textContent).toContain('Set aside'),
    );
    const dialog = document.querySelector('[role="dialog"]')!;
    expect([...dialog.querySelectorAll('li')].map((li) => li.textContent)).toEqual([
      'EMB-38 Merge origin/main into main (waiting to merge)',
      'EMB-40 Add a page (running)',
    ]);
    expect(dialog.querySelector('a[href="/projects/p1/tasks?ticket=t38"]')?.textContent).toBe('EMB-38');
    expect(dialog.querySelector('a[href="/projects/p1/tasks?ticket=t40"]')?.textContent).toBe('EMB-40');
    expect(dialog.textContent).toContain('develop stays as it is while runs are live.');
    expect(dialog.textContent).toContain(
      'Their branches stay as they are; their tickets go back to Backlog.',
    );
    // The refusal is the dialog's to show, not the strip's.
    expect(view.container.querySelector('.git-strip > [role="alert"]')).toBeNull();
    const setAside = getButton('Set aside', dialog);
    expect(setAside.className).toContain('danger');
    await click(setAside);
    await waitFor(() =>
      expect(calls).toContain(
        'POST /api/projects/p1/git/match-origin {"branch":"develop","setAside":["r38","r40"]}',
      ),
    );
    await waitFor(() => expect(document.querySelector('[role="dialog"]')).toBeNull());
  });

  it('a run that blocks since the refusal comes back listed, and the button resends the ids shown then', async () => {
    const later = { id: 'r41', ticketId: 't41', ticketKey: 'EMB-41', title: 'EMB-41 Later', status: 'live' };
    serve(status({ sync: sync({ state: 'rewritten', branch: 'develop' }) }), {
      'POST /api/projects/p1/git/match-origin': (body) => {
        const ids = (body as { setAside?: string[] }).setAside;
        if (ids?.includes('r41')) return sync({ state: 'pulled' });
        throw new ApiRequestError(409, 'runs_live', 'develop stays as it is while runs are live.', {
          runs: ids ? [blocking[0], later] : [blocking[0]],
        });
      },
    });
    await open();
    await waitFor(() => getButton('Match origin…'));
    await click(getButton('Match origin…'));
    await click(getButton('Match origin', document.querySelector('[role="dialog"]')!));
    await waitFor(() => getButton('Set aside', document.querySelector('[role="dialog"]')!));
    await click(getButton('Set aside', document.querySelector('[role="dialog"]')!));
    await waitFor(() =>
      expect(document.querySelector('[role="dialog"]')?.textContent).toContain('EMB-41 Later (running)'),
    );
    await click(getButton('Set aside', document.querySelector('[role="dialog"]')!));
    await waitFor(() =>
      expect(calls).toContain(
        'POST /api/projects/p1/git/match-origin {"branch":"develop","setAside":["r38","r41"]}',
      ),
    );
    expect(calls).toContain('POST /api/projects/p1/git/match-origin {"branch":"develop","setAside":["r38"]}');
    await waitFor(() => expect(document.querySelector('[role="dialog"]')).toBeNull());
  });

  it('says the factory may start the tickets again when Backlog pickup is on', async () => {
    serve(status({ sync: sync({ state: 'rewritten', branch: 'develop' }) }), {
      'POST /api/projects/p1/git/match-origin': () => {
        throw new ApiRequestError(409, 'runs_live', 'develop stays as it is while runs are live.', {
          runs: blocking,
          backlogPickup: true,
        });
      },
    });
    await open();
    await waitFor(() => getButton('Match origin…'));
    await click(getButton('Match origin…'));
    await click(getButton('Match origin', document.querySelector('[role="dialog"]')!));
    await waitFor(() =>
      expect(document.querySelector('[role="dialog"]')?.textContent).toContain(
        "Their branches stay as they are; their tickets go back to Backlog, where Backlog auto-pickup may start them again, on origin's history.",
      ),
    );
  });

  it("says the pull's own ticket is closed, and the others go back to Backlog", async () => {
    const runs = blocking.map((r) => ({ ...r, status: r.status as 'waiting' | 'live' }));
    const problem = { text: '', runs, backlogPickup: false, pullTicketId: 't38' };
    expect(setAsideNoteText(problem)).toBe(
      "Their branches stay as they are. EMB-38 is closed: once the branch takes origin's history, nothing is left to merge. The other tickets go back to Backlog.",
    );
    expect(setAsideNoteText({ ...problem, runs: runs.slice(0, 1) })).toBe(
      "Its branch stays as it is. EMB-38 is closed: once the branch takes origin's history, nothing is left to merge.",
    );
    expect(setAsideNoteText({ ...problem, pullTicketId: null })).toBe(
      'Their branches stay as they are; their tickets go back to Backlog.',
    );
    // A run with no ticket is never taken for the pull's.
    expect(
      setAsideNoteText({
        ...problem,
        pullTicketId: null,
        runs: [{ ...runs[0]!, ticketId: null, ticketKey: null }],
      }),
    ).toBe('Their branches stay as they are; their tickets go back to Backlog.');
  });

  it('a set-aside that fails for another reason closes the dialog, and the strip says why', async () => {
    serve(status({ sync: sync({ state: 'rewritten', branch: 'develop' }) }), {
      'POST /api/projects/p1/git/match-origin': (body) => {
        if ((body as { setAside?: string[] }).setAside)
          throw new ApiRequestError(
            409,
            'backup_failed',
            'Could not keep a backup of develop, so it was not changed.',
          );
        throw new ApiRequestError(409, 'runs_live', 'develop stays as it is while runs are live.', {
          runs: blocking,
        });
      },
    });
    const view = await open();
    await waitFor(() => getButton('Match origin…'));
    await click(getButton('Match origin…'));
    await click(getButton('Match origin', document.querySelector('[role="dialog"]')!));
    await waitFor(() => getButton('Set aside', document.querySelector('[role="dialog"]')!));
    await click(getButton('Set aside', document.querySelector('[role="dialog"]')!));
    await waitFor(() => expect(document.querySelector('[role="dialog"]')).toBeNull());
    expect(view.container.querySelector('.git-strip > [role="alert"]')?.textContent).toBe(
      'Could not keep a backup of develop, so it was not changed.',
    );
  });
});

describe('Git page, main workspace off the working branch', () => {
  it('warns on a mismatch and switches back', async () => {
    serve(status({ checkedOut: 'feature', workingMismatch: true }));
    const view = await open();
    await waitFor(() =>
      expect(view.container.textContent).toContain(
        'The main workspace is on feature, not the working branch develop. Factory merges wait until it is switched back.',
      ),
    );
    await click(getButton('Switch back'));
    await waitFor(() => expect(calls).toEqual(['working {"branch":"develop"}']));
  });

  it('warns when the main workspace is detached', async () => {
    serve(status({ checkedOut: null }));
    const view = await open();
    await waitFor(() =>
      expect(view.container.textContent).toContain(
        'The main workspace is not on a branch. Factory merges wait until a branch is checked out.',
      ),
    );
    expect(queryButton(/Switch back/)).toBeNull();
  });

  it("counts origin's new commits, and shows a pulled banner as information", async () => {
    serve(
      status({
        working: 'behind',
        workingCounts: { ahead: 0, behind: 2 },
        sync: sync({ state: 'pulled', message: 'develop now matches origin.' }),
      }),
    );
    const view = await open();
    await waitFor(() => expect(view.container.textContent).toContain('2 new commits on origin'));
    expect(view.container.querySelector('.banner-info')?.textContent).toContain('now matches origin');
  });
});
