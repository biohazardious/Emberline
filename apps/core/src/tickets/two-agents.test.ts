import { existsSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import type { Run, RunMergeCheck, Ticket, TicketUsage, TwoAgentsComparison } from '@emberline/protocol';
import { eq } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { runEvents, runs, tickets } from '../db/schema.js';
import { type AgentHarness, startAgentHarness, wgit, writeStandIn } from '../test-agent-harness.js';

let h: AgentHarness;
let project: { id: string; path: string };

beforeEach(async () => {
  h = await startAgentHarness();
  process.env.EMBERLINE_CODEX_COMMAND = writeStandIn(h.t.dir, { name: 'codex.sh' });
  await h.api('PATCH', '/api/factory/settings', { enabledProviders: ['claude', 'codex'] });
  project = await h.gitProject();
});
afterEach(async () => {
  delete process.env.EMBERLINE_CODEX_COMMAND;
  await h.close();
});

const BOTH = [{ agent: 'claude' }, { agent: 'codex' }];
const row = (id: string) => h.t.db.select().from(runs).where(eq(runs.id, id)).get()!;
const get = (id: string) => h.t.runs.getRun(id);
const status = (id: string) => h.t.db.select().from(tickets).where(eq(tickets.id, id)).get()!.status;
const branches = () => wgit(project.path, 'branch', '--format=%(refname:short)').split('\n');

async function task(input: object = {}): Promise<Ticket> {
  const body = { title: 'Login page', body: 'Build it', ...input };
  return (await h.api('POST', `/api/projects/${project.id}/tickets`, body)).json() as Ticket;
}
const start = (id: string, agents: object[] = BOTH) =>
  h.api('POST', `/api/tickets/${id}/two-agents`, { agents, permissionMode: 'auto' });
const keep = (id: string, runId: string | null) =>
  h.api('POST', `/api/tickets/${id}/two-agents/keep`, { runId });

async function two(input?: object): Promise<{ ticket: Ticket; a: Run; b: Run }> {
  const ticket = await task(input);
  const response = await start(ticket.id);
  expect(response.statusCode, response.body).toBe(201);
  const [a, b] = (response.json() as { runs: Run[] }).runs as [Run, Run];
  return { ticket, a, b };
}

/** The agent works, leaves a file and ends its turn, with a completion of its own. */
async function finishes(run: Run, file: string): Promise<void> {
  const token = await h.waitFile(`token-${run.id}`);
  const payload = { session_id: `s-${run.id}` };
  await h.hook(run.id, 'SessionStart', token, payload);
  await h.hook(run.id, 'UserPromptSubmit', token, payload);
  writeFileSync(path.join(get(run.id).worktreePath, file), `${file}\n`);
  h.t.runs.recordCompletion(run.id, token, {
    summary: `Wrote ${file}`,
    handoff: `See ${file}`,
    blockers: [],
  });
  await h.hook(run.id, 'Stop', token, payload);
  await expect.poll(() => get(run.id).state).toBe('done');
}

describe('two agents on one task', () => {
  it('starts both in branches of their own, neither falling back on the other', async () => {
    const { ticket, a, b } = await two();
    expect([a.agent, b.agent]).toEqual(['claude', 'codex']);
    expect([a.contender, b.contender]).toEqual(['a', 'b']);
    expect(a.worktreePath).not.toBe(b.worktreePath);
    expect(a.branch).not.toBe(b.branch);
    expect(a.routes.some((r) => r.agent === 'codex' && r.model === b.model)).toBe(false);
    expect(b.routes.some((r) => r.agent === 'claude' && r.model === a.model)).toBe(false);
    expect(status(ticket.id)).toBe('in_progress');
  });

  it('tells both what the group of the project is told', async () => {
    const other = (await h.api('POST', '/api/projects', { name: 'Prices', initGit: false })).json().project;
    const projectIds = [project.id, other.id];
    const made = await h.api('POST', '/api/project-groups', { name: 'Shop', projectIds });
    expect(made.statusCode, made.body).toBeLessThan(300);
    const { a, b } = await two();
    for (const run of [a, b]) expect(row(run.id).prompt).toContain('- Prices');
  });

  it('refuses the same agent twice, a check, a plan, and a project without git, and starts nothing', async () => {
    const plain = await task();
    expect((await start(plain.id, [{ agent: 'claude' }, { agent: 'claude' }])).statusCode).toBe(400);
    const plan = await task({ persona: 'product_owner' });
    expect((await start(plan.id)).json()).toMatchObject({ error: 'two_agents_unsuited' });
    const noGit = (await h.api('POST', '/api/projects', { name: 'Plain', initGit: false })).json().project;
    const other = (await h.api('POST', `/api/projects/${noGit.id}/tickets`, { title: 'X' })).json();
    expect((await start(other.id)).json()).toMatchObject({ error: 'two_agents_unsuited' });
    expect(h.t.runs.list()).toHaveLength(0);
  });

  it('waits for both, then asks for a choice, and lets nothing past it', async () => {
    const { ticket, a, b } = await two();
    await finishes(a, 'a.txt');
    expect(status(ticket.id)).toBe('in_progress');
    expect(get(a.id).status).toMatchObject({ kind: 'waiting', reason: 'other_agent' });

    await finishes(b, 'b.txt');
    expect(status(ticket.id)).toBe('review');
    for (const run of [a, b]) {
      expect(get(run.id)).toMatchObject({ reviewReady: false, status: { kind: 'ready', reason: 'compare' } });
      const check = (await h.api('GET', `/api/runs/${run.id}/merge-check`)).json() as RunMergeCheck;
      expect(check).toMatchObject({ state: 'blocked', canForce: false, reasons: [{ code: 'compare' }] });
      const merge = { runId: run.id, force: true };
      const refused = [
        await h.api('POST', `/api/projects/${project.id}/sync-worktree`, merge),
        await h.api('POST', `/api/runs/${run.id}/dismiss`, {}),
        await h.api('POST', `/api/runs/${run.id}/forge/pr`, {}),
      ];
      expect(refused.slice(0, 2).map((r) => r.statusCode)).toEqual([409, 409]);
      expect(refused[2]!.statusCode).toBeGreaterThanOrEqual(400);
    }
    for (const response of [
      await h.api('PATCH', `/api/tickets/${ticket.id}`, { status: 'done' }),
      await h.api('POST', `/api/tickets/${ticket.id}/start`, {}),
      await h.api('POST', `/api/tickets/${ticket.id}/prompt`, { text: 'go on' }),
      await h.api('DELETE', `/api/tickets/${ticket.id}`),
      await start(ticket.id),
    ])
      expect(response.json()).toMatchObject({ error: 'compare_open' });
    const bulk = { action: 'move', status: 'backlog', ids: [ticket.id] };
    expect(
      (await h.api('POST', `/api/projects/${project.id}/tickets/bulk`, bulk)).json().failed,
    ).toHaveLength(1);

    expect(h.t.tickets.get(ticket.id).completion).toBeNull();
    const { results } = (
      await h.api('GET', `/api/tickets/${ticket.id}/two-agents`)
    ).json() as TwoAgentsComparison;
    expect(results.map((r) => [r.run.id, r.changes?.files, r.summary])).toEqual([
      [a.id, 1, 'Wrote a.txt'],
      [b.id, 1, 'Wrote b.txt'],
    ]);
  });

  it('keeps one: only that merges, and the other leaves with its folder and branch', async () => {
    const { ticket, a, b } = await two();
    await finishes(a, 'a.txt');
    await finishes(b, 'b.txt');
    expect((await keep(ticket.id, a.id)).statusCode).toBe(200);

    expect(get(a.id)).toMatchObject({ contender: null, ticketId: ticket.id });
    expect(h.t.tickets.get(ticket.id).completion).toMatchObject({ runId: a.id, handoff: 'See a.txt' });
    expect(get(b.id)).toMatchObject({
      ticketId: null,
      contender: 'b',
      status: { kind: 'done', reason: 'not_kept' },
    });
    await expect.poll(() => existsSync(b.worktreePath), { timeout: 15_000 }).toBe(false);
    await expect.poll(() => branches().includes(b.branch!)).toBe(false);
    expect(branches()).toContain(a.branch);
    expect((await h.api('GET', `/api/tickets/${ticket.id}/two-agents`)).json()).toEqual({ results: [] });
    expect((await keep(ticket.id, b.id)).statusCode).toBe(409);

    const merge = (id: string) => h.api('POST', `/api/projects/${project.id}/sync-worktree`, { runId: id });
    expect((await merge(b.id)).statusCode).toBe(409);
    await expect.poll(() => get(a.id).status.kind).toBe('ready');
    const merged = await merge(a.id);
    expect(merged.json(), merged.body).toMatchObject({ ok: true });
    expect(existsSync(path.join(project.path, 'a.txt'))).toBe(true);
    expect(existsSync(path.join(project.path, 'b.txt'))).toBe(false);
  });

  it('goes on with the one that is left when the other was deleted', async () => {
    const { ticket, a, b } = await two();
    await finishes(a, 'a.txt');
    await finishes(b, 'b.txt');
    await expect.poll(() => get(a.id).status.reason).toBe('compare');
    const removed = await h.api('DELETE', `/api/runs/${b.id}`);
    expect(removed.statusCode, removed.body).toBe(200);
    expect(get(a.id)).toMatchObject({ contender: null, ticketId: ticket.id });
    expect((await h.api('GET', `/api/tickets/${ticket.id}/two-agents`)).json()).toEqual({ results: [] });
    await expect.poll(() => get(a.id).status.kind).toBe('ready');
  });

  it('merges by itself only what was kept, where that is turned on', async () => {
    await h.api('PATCH', '/api/factory/settings', {
      mergeWhenChecksPass: true,
      selfHealingBuildGate: false,
      crossProviderCritic: false,
    });
    const { ticket, a, b } = await two();
    await h.t.tickets.switchAutoStart(project.id, true);
    await finishes(a, 'a.txt');
    await finishes(b, 'b.txt');
    await new Promise((resolve) => setTimeout(resolve, 300));
    expect(status(ticket.id)).toBe('review');
    expect(existsSync(path.join(project.path, 'a.txt'))).toBe(false);

    await keep(ticket.id, b.id);
    await expect.poll(() => status(ticket.id), { timeout: 10_000 }).toBe('done');
    expect(existsSync(path.join(project.path, 'b.txt'))).toBe(true);
    expect(existsSync(path.join(project.path, 'a.txt'))).toBe(false);
  });

  it('keeps one that still works, which then finishes like any other run', async () => {
    const { ticket, a, b } = await two();
    await finishes(b, 'b.txt');
    expect((await keep(ticket.id, a.id)).statusCode).toBe(200);
    expect(status(ticket.id)).toBe('in_progress');
    await finishes(a, 'a.txt');
    expect(status(ticket.id)).toBe('review');
    expect(h.t.tickets.get(ticket.id).completion).toMatchObject({ runId: a.id });
  });

  it('keeps neither: both go and the task is back in the backlog', async () => {
    const { ticket, a, b } = await two();
    await finishes(a, 'a.txt');
    // The other one is still at work: it is stopped first.
    await h.waitFile(`token-${b.id}`);
    expect((await keep(ticket.id, null)).statusCode).toBe(200);
    expect(status(ticket.id)).toBe('backlog');
    for (const run of [a, b]) {
      await expect.poll(() => existsSync(run.worktreePath), { timeout: 15_000 }).toBe(false);
      await expect.poll(() => branches().includes(run.branch!)).toBe(false);
    }
    expect((await h.api('POST', `/api/tickets/${ticket.id}/start`, {})).statusCode).toBe(201);
  });

  it('asks for a choice when one of them failed', async () => {
    const { ticket, a, b } = await two();
    await finishes(a, 'a.txt');
    await h.t.runs.stop(b.id);
    await expect.poll(() => get(b.id).endedAt, { timeout: 10_000 }).not.toBeNull();
    await expect.poll(() => status(ticket.id)).toBe('review');
    expect(get(a.id).status.reason).toBe('compare');
  });

  it('hands one over to its next agent and still compares two', async () => {
    const { ticket, a, b } = await two();
    const token = await h.waitFile(`token-${a.id}`);
    await h.hook(a.id, 'SessionStart', token, { session_id: 's' });
    const route = { agent: 'claude', model: 'claude-haiku-5-5', credential: 'login' } as const;
    const next = await h.t.runs.handOff(a.id, route, { reason: 'limit', source: 'system', automatic: true });
    expect(next).toMatchObject({ contender: 'a', ticketId: ticket.id });
    expect(h.t.tickets.contenders.current(ticket.id).map((r) => r.id)).toEqual([next.id, b.id]);
    expect((await keep(ticket.id, a.id)).json()).toMatchObject({ error: 'compare_changed' });

    expect((await keep(ticket.id, b.id)).statusCode).toBe(200);
    expect([row(a.id).ticketId, row(next.id).ticketId]).toEqual([null, null]);
    await expect.poll(() => existsSync(a.worktreePath), { timeout: 15_000 }).toBe(false);
  });

  it('counts the tokens of both, also after the choice', async () => {
    const { ticket, a, b } = await two();
    await finishes(a, 'a.txt');
    await finishes(b, 'b.txt');
    await keep(ticket.id, a.id);
    const usage = (await h.api('GET', `/api/tickets/${ticket.id}/usage`)).json() as TicketUsage;
    expect(usage.runs + usage.uncounted.reduce((n, u) => n + u.runs, 0)).toBe(2);
  });

  it('ends one that was not kept while it waited for its limit, and never starts it again', async () => {
    const { ticket, a, b } = await two();
    await finishes(a, 'a.txt');
    await h.t.runs.stop(b.id);
    await expect.poll(() => get(b.id).endedAt, { timeout: 10_000 }).not.toBeNull();
    // Its process ended, and it waits for its limit.
    h.t.db.update(runs).set({ state: 'rate_limited', cancelledAt: null }).where(eq(runs.id, b.id)).run();
    await expect.poll(() => status(ticket.id)).toBe('review');
    expect((await keep(ticket.id, a.id)).statusCode).toBe(200);
    await expect.poll(() => row(b.id).state).toBe('failed');
    await expect.poll(() => existsSync(b.worktreePath), { timeout: 15_000 }).toBe(false);
  });

  it('finishes a removal that a restart cut off', async () => {
    const { ticket, a, b } = await two();
    await finishes(a, 'a.txt');
    await finishes(b, 'b.txt');
    const ended = new Date();
    h.t.db
      .update(runs)
      .set({
        resolution: 'not_kept',
        ticketId: null,
        cancelledAt: ended,
        endedAt: ended,
        ptydSessionId: null,
      })
      .where(eq(runs.id, b.id))
      .run();
    h.t.tickets.contenders.resume();
    // Noted once the whole removal ended, a moment after the folder is gone.
    const pruned = () =>
      h.t.db
        .select()
        .from(runEvents)
        .where(eq(runEvents.runId, b.id))
        .all()
        .some((e) => e.type === 'worktree_pruned');
    await expect.poll(pruned, { timeout: 15_000 }).toBe(true);
    expect(existsSync(b.worktreePath)).toBe(false);
    expect(existsSync(a.worktreePath)).toBe(true);
    expect(status(ticket.id)).toBe('review');
  });
});
