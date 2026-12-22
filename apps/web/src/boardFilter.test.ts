import { type Run, RUN_STATUS_LABELS, type Ticket } from '@emberline/protocol';
import { describe, expect, it } from 'vitest';
import { filterTickets } from './boardFilter';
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

describe('the one filter field of the board', () => {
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
  const find = (query: string) => filterTickets([urgent, blocked], runs, query).map((t) => t.key);

  it('shows every task without a word', () => {
    expect(find('')).toEqual(['EMB-1', 'EMB-2']);
    expect(find('   ')).toEqual(['EMB-1', 'EMB-2']);
  });

  it('finds every word in the task, its issue, its branch and its agent', () => {
    expect(find('emb-1 accessibility')).toEqual(['EMB-1']);
    expect(find('#404 mobile-drawer codex')).toEqual(['EMB-1']);
    expect(find('emb-1 orders')).toEqual([]);
  });

  it('finds a priority, a persona, a status and what waits, by the words on the card', () => {
    expect(find('urgent')).toEqual(['EMB-1']);
    expect(find('DBA')).toEqual(['EMB-2']);
    expect(find('blocked')).toEqual(['EMB-2']);
    expect(find(RUN_STATUS_LABELS[runs.get('t1')!.status.kind])).toEqual(['EMB-1']);
  });
});
