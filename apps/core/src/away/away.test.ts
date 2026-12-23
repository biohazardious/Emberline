import type { ServerEvent } from '@emberline/protocol';
import { eq } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import WebSocket from 'ws';
import { projects, runEvents, runs } from '../db/schema.js';
import { authHeaders, createTestApp, setupAndLogin, type TestApp, wsProtocols } from '../test-utils.js';
import { AWAY_AFTER_MS, AwayService } from './service.js';

const START = Date.parse('2026-12-01T10:00:00.000Z');
const HOUR = 3_600_000;
const iso = (ms: number) => new Date(ms).toISOString();

let t: TestApp;
let now: number;
let away: AwayService;

beforeEach(async () => {
  t = await createTestApp();
  now = START;
  away = new AwayService(
    t.db,
    () => t.runs.list(),
    () => now,
  );
  t.db
    .insert(projects)
    .values({ id: 'p1', name: 'P', slug: 'p', path: '/tmp/p', createdAt: new Date(START) })
    .run();
});
afterEach(() => t.close());

const finished = (id: string, at: number) =>
  t.db
    .insert(runs)
    .values({
      id,
      projectId: 'p1',
      agent: 'claude',
      state: 'done',
      prompt: 'x',
      worktreePath: `/tmp/${id}`,
      hookTokenHash: id,
      stateChangedAt: new Date(at),
      createdAt: new Date(at),
    } as typeof runs.$inferInsert)
    .run();

describe('AwayService', () => {
  it('has nothing to report on the first visit or after a short pause', () => {
    away.active();
    now += AWAY_AFTER_MS - 1;
    away.active();
    expect(away.state()).toEqual({ away: null });
  });

  it('counts a pause from the last sign of a person, not from the first', () => {
    away.active();
    now += 20 * 60_000;
    away.active();
    now += 20 * 60_000;
    away.active();
    expect(away.state()).toEqual({ away: null });
  });

  it('reports the time between the last sign of a person and the return, also after a restart', () => {
    away.active();
    now += 8 * HOUR;
    new AwayService(
      t.db,
      () => [],
      () => now,
    ).active();
    expect(away.state()).toEqual({ away: { from: iso(START), to: iso(START + 8 * HOUR) } });
  });

  it('a short look keeps what was not dismissed yet', () => {
    away.active();
    finished('r1', START + HOUR);
    now += 2 * HOUR;
    away.active();
    now += 2 * HOUR;
    away.active();
    expect(away.state()).toEqual({ away: { from: iso(START), to: iso(START + 4 * HOUR) } });
  });

  it('still reports a run the automatic clean-up removed, but not one a person removed', async () => {
    away.active();
    for (const id of ['r1', 'r2', 'r3']) finished(id, START + HOUR);
    for (const id of ['r1', 'r2']) t.db.update(runs).set({ state: 'failed' }).where(eq(runs.id, id)).run();
    now += 2 * HOUR;
    away.active();
    await t.runs.remove('r1', { automatic: true });
    await t.runs.remove('r2');
    await t.runs.remove('r3', { automatic: true });
    expect(away.state()).toMatchObject({ removed: [{ id: 'r1', outcome: 'failed' }] });
    now += 2 * HOUR;
    away.active();
    expect(away.state().away?.from).toBe(iso(START));
    expect(away.dismiss()).toEqual({ away: null });
  });

  it('an absence with nothing left to tell gives way to the next one', () => {
    away.active();
    finished('r1', START + HOUR);
    now += 2 * HOUR;
    away.active();
    t.runs.dismiss('r1');
    now += 2 * HOUR;
    away.active();
    expect(away.state()).toEqual({ away: { from: iso(START + 2 * HOUR), to: iso(START + 4 * HOUR) } });
  });

  it('is gone once dismissed, and says so once', () => {
    const states: unknown[] = [];
    away.on('change', (state) => states.push(state.away));
    away.active();
    now += HOUR;
    away.active();
    away.dismiss();
    away.dismiss();
    expect(states).toEqual([{ from: iso(START), to: iso(START + HOUR) }, null]);
  });

  it('dates an automatic merge by the merge, not by the end of the turn before it', () => {
    finished('r1', START - HOUR);
    t.db
      .insert(runEvents)
      .values({ runId: 'r1', ts: new Date(START - HOUR), source: 'hook', type: 'Stop', state: 'done' })
      .run();
    t.runs.note('r1', 'merged_to_main', {});
    const { status } = t.runs.getRun('r1');
    expect(status.reason).toBe('merged_automatically');
    expect(Date.parse(status.since)).toBeGreaterThan(START - HOUR);
  });
});

describe('the absence on every device', () => {
  it('ends when a person acts, not when a page is merely open, and Got it reaches the others', async () => {
    const cookie = await setupAndLogin(t.app);
    const headers = authHeaders(cookie);
    away.active(); // Long ago: the server's own clock is weeks ahead of START.
    const address = await t.app.listen({ port: 0, host: '127.0.0.1' });
    const ws = new WebSocket(`${address.replace('http', 'ws')}/api/events`, wsProtocols(cookie), {
      headers: { cookie, origin: address },
    });
    const events: ServerEvent[] = [];
    ws.on('message', (raw) => events.push(JSON.parse(String(raw)) as ServerEvent));
    await new Promise((resolve, reject) => {
      ws.once('open', resolve);
      ws.once('error', reject);
    });
    const say = (message: object) => ws.send(JSON.stringify({ type: 'presence', runId: null, ...message }));
    const told = () => events.filter((e) => e.type === 'away');
    say({ visible: true });
    say({ visible: false, active: true });
    say({ visible: true, active: true });
    await expect.poll(() => told().length).toBe(1);
    expect(told()[0]).toMatchObject({ away: { from: iso(START) } });

    const read = await t.app.inject({ method: 'GET', url: '/api/away', headers });
    expect(read.json()).toMatchObject({ away: { from: iso(START) } });
    const res = await t.app.inject({ method: 'POST', url: '/api/away/dismiss', headers });
    expect(res.json()).toEqual({ away: null });
    await expect.poll(() => told().length).toBe(2);
    expect(told()[1]).toMatchObject({ away: null });
    ws.close();
  });
});
