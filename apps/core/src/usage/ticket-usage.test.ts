import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { TicketUsage } from '@emberline/protocol';
import { eq } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { projects, removedRuns, runs, runUsage, tickets } from '../db/schema.js';
import { rmTemp } from '../test-rm.js';
import { authHeaders, createTestApp, setupAndLogin, type TestApp } from '../test-utils.js';
import { turnCost } from './prices.js';
import { TicketUsageService } from './ticket-usage.js';

const START = Date.parse('2026-12-20T10:00:00.000Z');
const at = (minutes: number) => new Date(START + minutes * 60_000);

let home: string;
let t: TestApp;
let cookie: string;
let service: TicketUsageService;

beforeEach(async () => {
  home = mkdtempSync(path.join(tmpdir(), 'ticket-usage-'));
  t = await createTestApp({ transcriptsDir: path.join(home, '.claude/projects') });
  cookie = await setupAndLogin(t.app);
  t.db
    .insert(projects)
    .values({ id: 'p1', name: 'P', slug: 'p', path: t.dir, createdAt: at(0) })
    .run();
  t.db
    .insert(tickets)
    .values({
      id: 't1',
      projectId: 'p1',
      number: 1,
      key: 'P-1',
      title: 'Task',
      status: 'review',
      position: 1,
      createdAt: at(0),
      updatedAt: at(0),
    })
    .run();
  service = new TicketUsageService(t.db, t.runs, home, { settleMs: 0 });
});
afterEach(async () => {
  service.stop();
  await t.close();
  rmTemp(home);
});

const write = (rel: string, lines: unknown[]) => {
  const file = path.join(home, rel);
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, lines.map((l) => `${JSON.stringify(l)}\n`).join(''));
  return file;
};
const addRun = (id: string, over: Partial<typeof runs.$inferInsert> = {}) =>
  t.db
    .insert(runs)
    .values({
      id,
      projectId: 'p1',
      ticketId: 't1',
      agent: 'claude',
      state: 'done',
      worktreePath: `/w/${id}`,
      hookTokenHash: 'h',
      stateChangedAt: at(30),
      createdAt: at(0),
      endedAt: at(30),
      ...over,
    })
    .run();
const answer = (id: string, model: string, usage: Record<string, unknown>) => ({
  type: 'assistant',
  timestamp: at(5).toISOString(),
  message: { id, model, usage },
});
const claudeLog = (id: string, model = 'claude-opus-5-6') => {
  const million = { input_tokens: 1_000_000, output_tokens: 100_000, cache_read_input_tokens: 0 };
  // One message on two lines, and one of a subagent.
  write(`.claude/projects/w/${id}/subagents/a.jsonl`, [answer(`${id}-sub`, model, million)]);
  return write(`.claude/projects/w/${id}.jsonl`, [
    answer(`${id}-m`, model, million),
    answer(`${id}-m`, model, million),
  ]);
};

describe('tokens and cost of a task', () => {
  it('prices runs on an API key only, and counts a message once', async () => {
    addRun('key', { credential: 'api_key', transcriptPath: claudeLog('key') });
    addRun('plan', { transcriptPath: claudeLog('plan') });
    const usage = await service.ofTicket('t1');
    expect(usage).toMatchObject({
      runs: 2,
      totalTokens: 4_400_000,
      outputTokens: 400_000,
      uncounted: [],
      unpriced: false,
    });
    expect([...usage.billing].sort()).toEqual(['api_key', 'sign_in']);
    // Two answers of 1M in ($4) and 0.1M out ($2).
    expect(usage.costUsd).toBeCloseTo(12);
  });

  it('knows no cost for a model without a price', async () => {
    addRun('key', { credential: 'api_key', transcriptPath: claudeLog('key', 'claude-next-9') });
    expect(await service.ofTicket('t1')).toMatchObject({ runs: 1, costUsd: null, unpriced: true });
  });

  it('keeps the figures when the run and its log are gone', async () => {
    const log = claudeLog('old');
    addRun('old', { transcriptPath: log });
    await service.start();
    t.db.delete(runs).where(eq(runs.id, 'old')).run();
    rmSync(log);
    expect(await service.ofTicket('t1')).toMatchObject({ runs: 1, totalTokens: 2_200_000 });
  });

  it('keeps the figures when only the log is gone', async () => {
    const log = claudeLog('old');
    addRun('old', { transcriptPath: log });
    await service.start();
    t.db
      .update(runUsage)
      .set({ measuredAt: at(1) })
      .run();
    rmSync(log);
    expect(await service.ofTicket('t1')).toMatchObject({ runs: 1, totalTokens: 2_200_000 });
  });

  it('measures a run by itself once it finishes', async () => {
    addRun('r', { transcriptPath: claudeLog('r') });
    t.runs.emit('run', t.runs.getRun('r'), true);
    await vi.waitFor(() => expect(t.db.select().from(runUsage).all()).toHaveLength(1));
  });

  it('does not read the log of a finished run again for what else changes on it', async () => {
    addRun('r', { transcriptPath: claudeLog('r') });
    t.runs.emit('run', t.runs.getRun('r'), false);
    await new Promise((resolve) => setTimeout(resolve, 30));
    expect(t.db.select().from(runUsage).all()).toEqual([]);
  });

  it('names agents without counts, and runs cleaned up before figures were kept', async () => {
    addRun('cop', { agent: 'copilot' });
    t.db
      .insert(removedRuns)
      .values({
        runId: 'gone',
        projectId: 'p1',
        ticketId: 't1',
        agent: 'claude',
        state: 'done',
        createdAt: at(0),
        inputTokens: 1,
        outputTokens: 1,
        cachedTokens: 1,
        toolCalls: 1,
        durationSec: 1,
        isEstimated: true,
      })
      .run();
    const usage = await service.ofTicket('t1');
    expect(usage.runs).toBe(0);
    expect(usage.uncounted).toEqual([
      { agent: 'copilot', runs: 1 },
      { agent: 'claude', runs: 1 },
    ]);
  });

  it("finds Codex's session by worktree and time", async () => {
    const session = (name: string, cwd: string, began: Date, input: number) =>
      write(`.codex/sessions/2026/12/20/rollout-${name}.jsonl`, [
        {
          timestamp: began.toISOString(),
          type: 'session_meta',
          payload: { cwd, timestamp: began.toISOString() },
        },
        { type: 'turn_context', payload: { model: 'gpt-6.2-sol' } },
        ...[1, 2, 2].map((n) => ({
          timestamp: at(5).toISOString(),
          type: 'event_msg',
          payload: {
            type: 'token_count',
            info: {
              total_token_usage: {
                input_tokens: input * n,
                cached_input_tokens: (input * n) / 2,
                output_tokens: 1_000 * n,
              },
            },
          },
        })),
      ]);
    session('own', '/w/cx', at(1), 100_000);
    session('elsewhere', '/w/other', at(1), 100_000);
    session('earlier', '/w/cx', at(-60), 100_000);
    addRun('cx', { agent: 'codex', credential: 'api_key', model: 'gpt-6.2-sol' });
    const usage = await service.ofTicket('t1');
    expect(usage).toMatchObject({ runs: 1, totalTokens: 202_000, cacheReadTokens: 100_000 });
    // 0.1M in at $2, 0.1M cached at $0.10, 2K out at $10.
    expect(usage.costUsd).toBeCloseTo(0.2 + 0.01 + 0.02);
  });

  it("counts only the run's own turns of an Antigravity conversation", async () => {
    const id = '0a1b2c3d-0000-4000-8000-000000000001';
    write('.gemini/antigravity-cli/cache/last_conversations.json', [{}]);
    writeFileSync(
      path.join(home, '.gemini/antigravity-cli/cache/last_conversations.json'),
      JSON.stringify({ '/w/agy': id }),
    );
    write(
      `.gemini/antigravity-cli/brain/${id}/.system_generated/logs/transcript.jsonl`,
      [at(-60), at(5)].map((ts) => ({
        type: 'PLANNER_RESPONSE',
        created_at: ts.toISOString(),
        model: 'gemini-4-neon-high',
        input_tokens: 1_000_000,
        output_tokens: 0,
        cache_read_tokens: 0,
      })),
    );
    addRun('agy', { agent: 'antigravity', credential: 'api_key' });
    const usage = await service.ofTicket('t1');
    expect(usage.totalTokens).toBe(1_000_000);
    expect(usage.costUsd).toBeCloseTo(3);
  });

  it('is served per task, and forgets with it', async () => {
    addRun('r', { transcriptPath: claudeLog('r') });
    const get = (id: string) =>
      t.app.inject({ url: `/api/tickets/${id}/usage`, headers: authHeaders(cookie) });
    expect((await get('t1')).json<TicketUsage>().totalTokens).toBe(2_200_000);
    expect((await get('nope')).statusCode).toBe(404);
    t.db.delete(tickets).where(eq(tickets.id, 't1')).run();
    expect(t.db.select().from(runUsage).all()).toEqual([]);
  });

  it('leaves the database alone when a run ends after the stop', async () => {
    addRun('late');
    let ended: (run: { id: string; ticketId: string; state: string }) => void = () => undefined;
    const source = { on: (_event: string, listener: typeof ended) => (ended = listener) };
    const stopping = new TicketUsageService(t.db, source as never, home, { settleMs: 0 });
    stopping.stop();
    const select = vi.spyOn(t.db, 'select');
    ended({ id: 'late', ticketId: 't1', state: 'done' });
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(select).not.toHaveBeenCalled();
    select.mockRestore();
  });
});

describe('turnCost', () => {
  const turn = (
    model: string,
    tokens: Partial<Record<'input' | 'output' | 'cacheRead' | 'cacheCreation', number>>,
  ) => ({
    key: 'k',
    ts: 0,
    ms: null,
    model,
    tokens: { input: 0, output: 0, cacheRead: 0, cacheCreation: 0, ...tokens },
  });
  it('prices cache writes by how long they are kept, and fast answers double', () => {
    const written = turn('claude-opus-5-6[1m]', { cacheCreation: 1_000_000 });
    expect(turnCost(written)).toBeCloseTo(5);
    expect(turnCost({ ...written, cacheHour: 1_000_000 })).toBeCloseTo(8);
    expect(turnCost({ ...written, fast: true })).toBeCloseTo(10);
  });
  it('uses the rates for long prompts, and reads past a release date', () => {
    expect(turnCost(turn('gpt-6.2-sol', { input: 200_000 }))).toBeCloseTo(0.4);
    expect(turnCost(turn('gpt-6.2-sol', { input: 300_000 }))).toBeCloseTo(1.2);
    expect(turnCost(turn('claude-haiku-4-5-20251001', { input: 1_000_000 }))).toBeCloseTo(1);
  });
  it('charges a price that was announced from its day on', () => {
    const at = (model: string, day: string, tokens: Parameters<typeof turn>[1]) =>
      turnCost({ ...turn(model, tokens), ts: Date.parse(day) });
    const written = { cacheCreation: 1_000_000 };
    expect(at('gemini-4-neon-high', '2027-01-11T23:59:59Z', written)).toBeCloseTo(3);
    expect(at('gemini-4-neon-high', '2027-01-12T00:00:00Z', written)).toBeCloseTo(3.75);
    const flash = { input: 1_000_000, output: 1_000_000 };
    expect(at('gemini-3.8-flash-medium', '2026-12-31T23:59:59Z', flash)).toBeCloseTo(4.5);
    expect(at('gemini-3.8-flash-medium', '2027-01-01T00:00:00Z', flash)).toBeCloseTo(9);
  });
  it('has no price for a name it does not list', () => {
    expect(turnCost(turn('constructor', { input: 1 }))).toBeNull();
    expect(turnCost({ ...turn('', { input: 1 }), model: null })).toBeNull();
  });
});
