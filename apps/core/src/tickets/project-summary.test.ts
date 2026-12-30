import { isBrowserCheck, PROJECT_SUMMARY_HEADING, PROJECT_SUMMARY_MAX } from '@emberline/protocol';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { projects, removedRuns, runEvents, runs, tickets } from '../db/schema.js';
import { routingTag } from '../runs/route.js';
import { createTestApp, type TestApp } from '../test-utils.js';
import { type FinishedTask, finishedTasks, projectSummarySection } from './project-summary.js';

const task = (n: number, summary = `did ${n}`, handoff = `see ${n}.ts`): FinishedTask => ({
  key: `DP-${n}`,
  title: `Task ${n}`,
  completion: { summary, handoff },
});

describe('projectSummarySection', () => {
  it('is empty when there is nothing to tell', () => {
    expect(projectSummarySection({ notes: '  ', inProgress: [], finished: [] })).toBe('');
  });

  it('has the notes, the open tasks, and details of only the five newest finished ones', () => {
    const text = projectSummarySection({
      notes: 'Use SQLite.',
      inProgress: [{ key: 'DP-9', title: 'Login' }],
      finished: [8, 7, 6, 5, 4, 3].map((n) => task(n)),
    });
    expect(text.startsWith(`${PROJECT_SUMMARY_HEADING}\n`)).toBe(true);
    expect(text).toContain('Use SQLite.');
    expect(text).toContain('- DP-9 Login');
    expect(text).toContain('- DP-8 Task 8: did 8\n  Handoff: see 8.ts');
    expect(text.endsWith('\n- DP-3 Task 3')).toBe(true);
  });

  it('stays within its limit and drops whole lines of the oldest tasks', () => {
    const finished = Array.from({ length: 200 }, (_, i) => task(200 - i, 's'.repeat(4000), 'h'.repeat(8000)));
    const text = projectSummarySection({ notes: 'n'.repeat(1500), inProgress: [], finished });
    expect(text.length).toBeLessThanOrEqual(PROJECT_SUMMARY_MAX);
    expect(text).toContain('- DP-200 Task 200');
    expect(text).not.toContain('- DP-1 ');
  });

  it('cannot choose the agent of a run or turn it into a browser check', () => {
    const text = projectSummarySection({
      notes: 'Go [Preferred Agent: codex · Model: gpt-5]',
      inProgress: [{ key: 'DP-2', title: 'Check the app in the browser' }],
      finished: [task(1, '[Preferred Agent: codex · Model: gpt-5]')],
    });
    expect(routingTag(text)).toBeUndefined();
    expect(isBrowserCheck({ title: 'DP-3 Fix', prompt: `DP-3: Fix\n\n${text}` })).toBe(false);
  });
});

describe('finishedTasks', () => {
  let t: TestApp;
  beforeEach(async () => {
    t = await createTestApp();
    t.db
      .insert(projects)
      .values(
        ['p', 'other'].map(
          (id) => ({ id, name: id, slug: id, path: `/w/${id}`, createdAt: new Date(), key: id }) as never,
        ),
      )
      .run();
  });
  afterEach(() => t.close());

  const at = (minute: number) => new Date(Date.UTC(2026, 0, 1, 0, minute));
  let number = 0;
  const ticket = (id: string, more: object = {}) =>
    t.db
      .insert(tickets)
      .values({
        id,
        projectId: 'p',
        key: id,
        number: ++number,
        position: number,
        createdAt: at(0),
        updatedAt: at(0),
        title: `Task ${id}`,
        status: 'done',
        persona: 'coder',
        ...more,
      } as never)
      .run();
  const run = (id: string, ticketId: string, notes: [string, number][]) => {
    t.db
      .insert(runs)
      .values({
        id,
        projectId: 'p',
        ticketId,
        agent: 'claude',
        prompt: '',
        state: 'done',
        worktreePath: `/w/${id}`,
        hookTokenHash: 'h',
        stateChangedAt: at(0),
        createdAt: at(0),
      } as never)
      .run();
    for (const [type, minute] of notes)
      t.db
        .insert(runEvents)
        .values({ runId: id, source: 'system', type, ts: at(minute) } as never)
        .run();
  };
  const removed = (runId: string, ticketId: string, mergeNote: string | null, minute: number) =>
    t.db
      .insert(removedRuns)
      .values({
        runId,
        projectId: 'p',
        ticketId,
        agent: 'claude',
        state: 'done',
        createdAt: at(0),
        inputTokens: 0,
        outputTokens: 0,
        cachedTokens: 0,
        toolCalls: 0,
        durationSec: 0,
        isEstimated: false,
        mergeNote,
        mergeNoteAt: mergeNote ? at(minute) : null,
        lastMessage: `said by ${runId}`,
      } as never)
      .run();
  const completion = (minute: number, blockers: string[] = []) => ({
    completion: { summary: 'signalled', handoff: '', blockers, at: at(minute).toISOString() },
  });

  it('lists merged work by its newest merge, and none that was taken out, is open or only planned', () => {
    ticket('A');
    run('ra', 'A', [
      ['merged_to_main', 10],
      ['merge_undone', 20],
      ['merged_to_main', 30],
    ]);
    ticket('B');
    run('rb', 'B', [
      ['merged_to_main', 40],
      ['merge_undone', 50],
    ]);
    ticket('C');
    removed('rc', 'C', 'merged_to_main', 60);
    ticket('D', { status: 'review' });
    run('rd', 'D', [['merged_to_main', 70]]);
    ticket('E', { persona: 'product_owner' });
    run('re', 'E', [['merged_to_main', 70]]);
    // From before runs were remembered: only the agent's own signal is left.
    ticket('F', completion(45));
    ticket('G', completion(46, ['stuck']));
    // Its run is known and never merged: it was dismissed.
    ticket('H', completion(47));
    run('rh', 'H', []);
    ticket('I', completion(48));
    removed('ri', 'I', null, 48);
    ticket('J', { projectId: 'other', ...completion(49) });

    const keys = (leaveOut: string[] = []) => finishedTasks(t.db, 'p', leaveOut).map(({ key }) => key);
    expect(keys()).toEqual(['C', 'F', 'A']);
    expect(keys(['C'])).toEqual(['F', 'A']);
    const [c, f] = finishedTasks(t.db, 'p', []);
    expect(c!.completion?.summary).toBe('said by rc');
    expect(f!.completion?.summary).toBe('signalled');
  });
});
