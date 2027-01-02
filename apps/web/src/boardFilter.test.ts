import type { Run, Ticket } from '@emberline/protocol';
import { describe, expect, it } from 'vitest';
import { filterTickets, ticketFacts } from './boardFilter';
import { filterOptions, NO_FILTER, type TaskFilter } from './taskFilter';
import { testStatus } from './testStatus';

function makeTicket(overrides: Partial<Ticket> = {}): Ticket {
  return {
    id: 't1',
    projectId: 'p1',
    key: 'EMB-19',
    title: 'Responsive dashboard UX & filtering',
    body: 'Polish filter bars and error boundaries across views.',
    persona: 'ui_ux',
    status: 'in_progress',
    priority: 2,
    permissionMode: null,
    testAccount: null,
    startAt: null,
    labels: [],
    position: 1024,
    depth: 0,
    dependsOn: [],
    blockedBy: [],
    completion: null,
    external: null,
    waitingOn: null,
    createdAt: '2026-11-12T00:00:00.000Z',
    updatedAt: '2026-11-12T00:00:00.000Z',
    ...overrides,
  };
}

function makeRun(overrides: Partial<Run> = {}): Run {
  return {
    id: 'r1',
    projectId: 'p1',
    ticketId: 't1',
    title: 'EMB-19 Responsive dashboard UX',
    agent: 'claude',
    persona: 'ui_ux',
    state: 'working',
    prompt: 'Implement board filter',
    permissionMode: 'default',
    branch: 'emberline/emb-19-responsive',
    worktreePath: '/workspaces/.worktrees/p1/r1',
    terminalId: 'term-1',
    agentSessionId: null,
    lastEvent: 'tool_use',
    stateChangedAt: '2026-11-12T00:05:00.000Z',
    createdAt: '2026-11-12T00:01:00.000Z',
    endedAt: null,
    resumable: false,
    cancelled: false,
    attention: null,
    reviewReady: false,
    status: testStatus(),
    ...overrides,
  } as Run;
}

describe('the filter of the board', () => {
  const urgent = makeTicket({
    id: 't1',
    key: 'EMB-1',
    priority: 3,
    external: {
      source: 'github',
      number: 404,
      url: 'https://github.com/org/repo/issues/404',
      state: 'open',
      labels: ['accessibility'],
      triage: false,
      changed: false,
    },
  });
  const blocked = makeTicket({
    id: 't2',
    key: 'EMB-2',
    title: 'Add the orders table',
    persona: 'dba',
    priority: 1,
    blockedBy: [{ id: 't1', key: 'EMB-1', title: 'Dep', status: 'in_progress' }],
  });
  const runs = new Map([['t1', makeRun({ agent: 'codex', branch: 'feat/mobile-drawer' })]]);
  const choose = (filter: Partial<TaskFilter>) =>
    filterTickets([urgent, blocked], runs, { ...NO_FILTER, ...filter }).map((t) => t.key);
  const find = (query: string) => choose({ query });

  it('shows every task without a word', () => {
    expect(find('')).toEqual(['EMB-1', 'EMB-2']);
    expect(find('   ')).toEqual(['EMB-1', 'EMB-2']);
  });

  it('finds every word in the task, its issue, its branch and its agent', () => {
    expect(find('emb-1 accessibility')).toEqual(['EMB-1']);
    expect(find('#404 mobile-drawer codex')).toEqual(['EMB-1']);
    expect(find('emb-1 orders')).toEqual([]);
  });

  it('narrows by status, persona and priority, together with the search', () => {
    expect(choose({ priority: '3' })).toEqual(['EMB-1']);
    expect(choose({ persona: 'dba' })).toEqual(['EMB-2']);
    expect(choose({ status: 'blocked' })).toEqual(['EMB-2']);
    expect(choose({ status: runs.get('t1')!.status.kind })).toEqual(['EMB-1']);
    expect(choose({ status: 'blocked', persona: 'dba', query: 'orders' })).toEqual(['EMB-2']);
    expect(choose({ status: 'blocked', priority: '3' })).toEqual([]);
  });

  it('narrows by a label of the task or of its issue, however it is spelled', () => {
    const styled = { ...blocked, labels: ['Tasarım', 'Bug'] };
    const byLabel = (label: string) =>
      filterTickets([urgent, styled], runs, { ...NO_FILTER, label }).map((t) => t.key);
    expect(byLabel('tasarim')).toEqual(['EMB-2']);
    expect(byLabel('accessibility')).toEqual(['EMB-1']);
    expect(byLabel('gone')).toEqual([]);
    const facts = [urgent, styled].map((t) => ticketFacts(t, undefined));
    expect(filterOptions(facts, { ...NO_FILTER, label: 'gone' }).label.map((o) => o.value)).toEqual([
      'accessibility',
      'Bug',
      'gone',
      'Tasarım',
    ]);
    expect(filterTickets([urgent, styled], runs, { ...NO_FILTER, query: 'tasarım' })).toEqual([styled]);
  });

  it('searches only the text: the names of the choices are not words of a task', () => {
    expect(find('urgent')).toEqual([]);
    expect(find('blocked')).toEqual([]);
  });

  it('offers the choices that lead to a task, and keeps a chosen one that nothing has now', () => {
    const facts = [urgent, blocked].map((t) => ticketFacts({ ...t, status: 'ready' }, undefined));
    const options = filterOptions(facts, { ...NO_FILTER, persona: 'qa' });
    expect(options.status.map((o) => o.value)).toEqual(['not_started', 'blocked']);
    expect(options.priority.map((o) => o.label)).toEqual(['Urgent', 'Normal']);
    expect(options.persona.map((o) => o.value).sort()).toEqual(['dba', 'qa', 'ui_ux']);
  });
});
