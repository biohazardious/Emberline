import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import type { MonthlyCosts, Run } from '@emberline/protocol';
import { eq } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { projects, runs } from '../db/schema.js';
import { updateFactorySettings } from '../factory/settings.js';
import { nextWakeAt } from '../scheduler/next-wake.js';
import { type AgentHarness, startAgentHarness } from '../test-agent-harness.js';
import { createTestApp, type TestApp } from '../test-utils.js';
import { startCheck } from '../tickets/start-check.js';
import { noteAnswerCost } from './answer-costs.js';
import { costHold, holdForCosts, waitsForCosts } from './cost-hold.js';
import { type CostNews, CostService, monthEnd, monthFinder, monthOf } from './costs.js';
import { StepWatch } from './step-watch.js';

/** A step of 1M tokens read costs $4 with this model. */
const MODEL = 'claude-opus-5-6';
const MILLION = 1_000_000;

/** The log of a Claude session: one step of `tokens` at each time, whose command ended. */
function writeLog(dir: string, name: string, steps: { at: string; tokens?: number; model?: string }[]) {
  mkdirSync(dir, { recursive: true });
  const file = path.join(dir, `${name}.jsonl`);
  const lines = steps.flatMap(({ at, tokens = MILLION, model = MODEL }, i) => [
    {
      type: 'assistant',
      timestamp: at,
      message: {
        id: `${name}-${i}`,
        model,
        content: [{ type: 'tool_use', id: `t${i}`, name: 'Bash' }],
        usage: { input_tokens: tokens, output_tokens: 0 },
      },
    },
    { type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: `t${i}` }] } },
  ]);
  writeFileSync(file, lines.map((line) => `${JSON.stringify(line)}\n`).join(''));
  return file;
}

describe('a calendar month', () => {
  it('begins and ends by the clock on the wall', () => {
    expect(monthOf(Date.parse('2026-12-31T21:30:00Z'), 'Europe/Istanbul')).toBe('2027-01');
    expect(monthOf(Date.parse('2026-12-31T21:30:00Z'), 'UTC')).toBe('2026-12');
    const monthAt = monthFinder('Europe/Istanbul');
    const moments = [
      '2026-12-05T10:00:00Z',
      '2026-12-31T20:59:59Z',
      '2026-12-31T21:00:00Z',
      '2026-12-01T00:00:00Z',
    ];
    expect(moments.map((at) => monthAt(Date.parse(at)))).toEqual([
      '2026-12',
      '2026-12',
      '2027-01',
      '2026-12',
    ]);
    expect(monthAt(Date.parse('2026-11-30T20:59:59Z'))).toBe('2026-11');
    expect(monthEnd('2026-12', 'Europe/Istanbul').toISOString()).toBe('2026-12-31T21:00:00.000Z');
    expect(monthEnd('2027-03', 'Europe/Berlin').toISOString()).toBe('2027-03-31T22:00:00.000Z');
  });
});

describe('what a month cost', () => {
  let t: TestApp;
  let news: CostNews[];
  let service: CostService;

  beforeEach(async () => {
    vi.useFakeTimers({ toFake: ['Date'], now: Date.parse('2027-02-10T12:00:00Z') });
    t = await createTestApp();
    t.db
      .insert(projects)
      .values({ id: 'p1', name: 'P', slug: 'p', path: t.dir, createdAt: new Date() })
      .run();
    news = [];
    service = make();
  });
  afterEach(async () => {
    service.stop();
    holdForCosts(t.db, null);
    await t.close();
    vi.useRealTimers();
  });

  const make = () =>
    new CostService(t.db, t.runs, path.resolve(t.config.transcriptsDir, '../..'), new StepWatch(t.dir), {
      timeZone: 'UTC',
      tell: (said) => news.push(said),
      log: (message, error) => expect.unreachable(`${message}: ${String(error)}`),
    });
  const addRun = (id: string, over: Partial<typeof runs.$inferInsert> = {}) =>
    t.db
      .insert(runs)
      .values({
        id,
        projectId: 'p1',
        agent: 'claude',
        credential: 'api_key',
        state: 'done',
        worktreePath: `/w/${id}`,
        hookTokenHash: 'h',
        createdAt: new Date('2027-01-20T00:00:00Z'),
        stateChangedAt: new Date('2027-02-10T11:00:00Z'),
        endedAt: new Date('2027-02-10T11:00:00Z'),
        ...over,
      })
      .run();
  const log = (name: string, steps: Parameters<typeof writeLog>[2]) =>
    writeLog(t.config.transcriptsDir, name, steps);
  /** The figures once the runs that ended before are counted. */
  const counted = async (ready: (costs: MonthlyCosts) => boolean) => {
    service.start();
    let costs = await service.current();
    await expect.poll(async () => ready((costs = await service.current()))).toBe(true);
    return costs;
  };

  it('counts a run in each month it worked in, and plans apart from API keys', async () => {
    addRun('paid', {
      transcriptPath: log('paid', [
        { at: '2027-01-31T23:59:00Z' },
        { at: '2027-02-01T00:01:00Z' },
        { at: '2027-02-02T00:00:00Z' },
      ]),
    });
    addRun('plan', {
      credential: 'login',
      transcriptPath: log('plan', [{ at: '2027-02-03T00:00:00Z' }]),
    });
    const costs = await counted((c) => c.paidUsd > 0 && c.planUsd > 0);
    expect(costs).toMatchObject({ month: '2027-02', resetsAt: '2027-03-01T00:00:00.000Z', reached: false });
    expect(costs.paidUsd).toBeCloseTo(8);
    expect(costs.planUsd).toBeCloseTo(4);
    expect(costs.earlier).toEqual([{ month: '2027-01', paidUsd: 4, planUsd: 0 }]);
    expect(costs.unpriced).toEqual([]);
  });

  it('counts by project, holds only the one whose limit is reached, and tells about it once', async () => {
    t.db
      .insert(projects)
      .values({ id: 'p2', name: 'Q', slug: 'q', path: `${t.dir}/q`, createdAt: new Date() })
      .run();
    addRun('mine', { transcriptPath: log('mine', [{ at: '2027-02-03T00:00:00Z' }]) });
    addRun('other', { projectId: 'p2', transcriptPath: log('other', [{ at: '2027-02-03T00:00:00Z' }]) });
    noteAnswerCost('claude', { ANTHROPIC_API_KEY: 'k' }, { tokens: null, usd: 1 });
    const costs = await counted((c) => c.paidUsd === 9);
    expect(costs.projects.map((p) => [p.name, p.paidUsd, p.limitUsd])).toEqual([
      ['P', 4, null],
      ['Q', 4, null],
    ]);
    expect(costs.elsewhere).toEqual({ paidUsd: 1, planUsd: 0 });

    const paid = { agent: 'claude', model: null, credential: 'api_key' };
    service.setProjectLimit('p1', { limitUsd: 4 });
    expect(costHold(t.db)).toBeNull();
    expect(waitsForCosts(t.db, paid, 'p1')?.toISOString()).toBe('2027-03-01T00:00:00.000Z');
    expect(waitsForCosts(t.db, { ...paid, credential: 'login' }, 'p1')).toBeNull();
    expect(waitsForCosts(t.db, paid, 'p2')).toBeNull();
    expect(nextWakeAt(t.db, new Date())).toBe(Date.parse('2027-03-01T00:00:00Z'));
    expect(await service.ofProject('p1')).toMatchObject({ limitUsd: 4, paidUsd: 4, reached: true });
    // Who sets a limit sees it; one that is reached later is told of, also over a restart only once.
    expect(news).toEqual([]);
    service.setProjectLimit('p2', { limitUsd: 5 });
    service.stop();
    news.length = 0;
    service = make();
    expect(waitsForCosts(t.db, paid, 'p1')).not.toBeNull();
    addRun('more', { projectId: 'p2', transcriptPath: log('more', [{ at: '2027-02-04T00:00:00Z' }]) });
    await counted((c) => c.paidUsd === 13);
    await expect.poll(() => news).toMatchObject([{ kind: 'reached', project: { id: 'p2', name: 'Q' } }]);

    service.setProjectLimit('p1', { limitUsd: null });
    expect(waitsForCosts(t.db, paid, 'p1')).toBeNull();
    t.db.delete(projects).where(eq(projects.id, 'p2')).run();
    noteAnswerCost('claude', { ANTHROPIC_API_KEY: 'k' }, { tokens: null, usd: 1 });
    expect(await service.current()).toMatchObject({ elsewhere: { paidUsd: 10 } });
  });

  it('names the agents whose work it cannot count', async () => {
    addRun('new', { transcriptPath: log('new', [{ at: '2027-02-03T00:00:00Z', model: 'claude-next-9' }]) });
    addRun('aider', { agent: 'aider' });
    const costs = await counted((c) => c.unpriced.length === 2);
    expect(costs.unpriced.sort()).toEqual(['aider', 'claude']);
    expect(costs.paidUsd).toBe(0);
  });

  it('keeps what a run cost when the run and its log are gone, also over a restart', async () => {
    const file = log('old', [{ at: '2027-02-03T00:00:00Z' }]);
    addRun('old', { transcriptPath: file });
    await counted((c) => c.paidUsd > 0);
    t.db.delete(runs).where(eq(runs.id, 'old')).run();
    rmSync(file);
    service.stop();
    service = make();
    expect((await service.current()).paidUsd).toBeCloseTo(4);
  });

  it('counts answers without a run by who pays for them', async () => {
    const tokens = { input: MILLION, output: 0, cacheRead: 0, cacheCreation: 0 };
    noteAnswerCost('claude', { ANTHROPIC_API_KEY: 'k' }, { tokens: null, usd: 1.5 });
    noteAnswerCost('claude', { ANTHROPIC_API_KEY: 'k' }, { tokens, model: MODEL });
    noteAnswerCost('claude', {}, { tokens: null, usd: 2 });
    expect(await service.current()).toMatchObject({ paidUsd: 5.5, planUsd: 2, unpriced: [] });
    noteAnswerCost('codex', { OPENAI_API_KEY: 'k' }, { tokens: null });
    expect((await service.current()).unpriced).toEqual(['codex']);
  });

  it('says once that the limit is near and once that it is reached, and lets go in the next month', () => {
    const pay = (usd: number) => noteAnswerCost('claude', { ANTHROPIC_API_KEY: 'k' }, { tokens: null, usd });
    service.setLimit({ limitUsd: 10 });
    pay(7);
    expect(news).toEqual([]);
    pay(1);
    pay(1);
    expect(news.map((n) => n.kind)).toEqual(['near']);
    expect(costHold(t.db)).toBeNull();
    pay(2);
    pay(2);
    expect(news.map((n) => n.kind)).toEqual(['near', 'reached']);
    expect(costHold(t.db)?.until.toISOString()).toBe('2027-03-01T00:00:00.000Z');
    expect(nextWakeAt(t.db, new Date())).toBe(Date.parse('2027-03-01T00:00:00Z'));

    // A restart holds it at once, and says nothing again.
    service.stop();
    holdForCosts(t.db, null);
    service = make();
    expect(costHold(t.db)).not.toBeNull();
    expect(news).toHaveLength(2);

    // Who changes the limit sees where the month stands.
    service.setLimit({ limitUsd: 12 });
    expect(costHold(t.db)).not.toBeNull();
    service.setLimit({ limitUsd: 100 });
    expect(costHold(t.db)).toBeNull();
    service.setLimit({ limitUsd: 5 });
    expect(news).toHaveLength(2);

    vi.setSystemTime(Date.parse('2027-03-01T00:00:01Z'));
    expect(costHold(t.db)).toBeNull();
    pay(1);
    expect(costHold(t.db)).toBeNull();
    pay(4);
    expect(costHold(t.db)).not.toBeNull();
    expect(news.at(-1)).toMatchObject({ kind: 'reached', month: '2027-03', paidUsd: 5 });
  });
});

describe('the monthly cost limit', () => {
  let h: AgentHarness;
  let project: { id: string };

  beforeEach(async () => {
    vi.stubEnv('ANTHROPIC_API_KEY', 'sk-ant-api03-abcdefghijklmnopqrstuvwxyz0123456789');
    h = await startAgentHarness();
    const file = path.join(h.t.dir, 'agent.sh');
    writeFileSync(
      file,
      [
        '#!/bin/sh',
        `printf '%s\\n' "$@" > "${h.t.dir}/.args-$EMBERLINE_RUN_ID" && mv "${h.t.dir}/.args-$EMBERLINE_RUN_ID" "${h.t.dir}/args-$EMBERLINE_RUN_ID"`,
        `printf %s "$EMBERLINE_HOOK_TOKEN" > "${h.t.dir}/.token-$EMBERLINE_RUN_ID"`,
        `mv "${h.t.dir}/.token-$EMBERLINE_RUN_ID" "${h.t.dir}/token-$EMBERLINE_RUN_ID"`,
        'while read line; do :; done',
        '',
      ].join('\n'),
      { mode: 0o755 },
    );
    h.t.config.claudeCommand = file;
    updateFactorySettings(h.t.db, {
      personaRoutes: {
        coder: [
          { agent: 'claude', model: 'opus', credential: 'api_key' },
          { agent: 'claude', model: 'opus', credential: 'login' },
        ],
        qa: [{ agent: 'claude', model: 'opus', credential: 'login' }],
      },
    });
    project = await h.gitProject();
  });
  afterEach(async () => {
    vi.unstubAllEnvs();
    await h.close();
  });

  const setLimit = (limitUsd: unknown) => h.api('PUT', '/api/costs/limit', { limitUsd });
  const get = (id: string) => h.t.runs.getRun(id);
  const submit = async (credential: string): Promise<Run> => {
    const answer = await h.api('POST', '/api/runs', {
      projectId: project.id,
      prompt: 'Do it',
      persona: credential === 'api_key' ? 'coder' : 'qa',
    });
    expect(answer.statusCode, answer.body).toBeLessThan(300);
    return answer.json() as Run;
  };
  const pay = (usd: number) => noteAnswerCost('claude', { ANTHROPIC_API_KEY: 'k' }, { tokens: null, usd });

  it('is off at first, and takes only sensible amounts', async () => {
    expect((await h.api('GET', '/api/costs')).json()).toMatchObject({ limitUsd: null, reached: false });
    for (const wrong of [0, 0.5, -3, 1e9, 'x'])
      expect((await setLimit(wrong)).statusCode, String(wrong)).toBe(400);
    expect((await setLimit(12.34)).json()).toMatchObject({ limitUsd: 12.34 });
    expect((await setLimit(null)).json()).toMatchObject({ limitUsd: null });
  });

  it('lets work on an API key wait, and starts it when the limit is raised; a plan goes on', async () => {
    await setLimit(10);
    pay(10);
    const paid = await submit('api_key');
    expect(paid).toMatchObject({ state: 'queued', status: { kind: 'waiting', reason: 'cost_limit' } });
    await h.waitFile(`token-${(await submit('login')).id}`);
    const tools = { presence: () => ({ installed: true, installing: false, error: null }) };
    const check = startCheck(h.t.db, h.t.scheduler, tools, { persona: 'coder', projectId: project.id });
    expect(check.problem).toEqual({ kind: 'cost_limit', until: expect.any(String), ofProject: false });
    // Pressing Resume now on a usage limit opens nothing here.
    await h.api('POST', '/api/scheduler/resume', { agent: 'claude' });
    expect(get(paid.id)).toMatchObject({ state: 'queued', status: { until: expect.any(String) } });
    await setLimit(20);
    await h.waitFile(`token-${paid.id}`);
  });

  it('leaves the places of a project to plan work, and lets no more paid work than usual wait', async () => {
    await setLimit(10);
    pay(10);
    await h.api('PUT', `/api/projects/${project.id}/auto-start`, { enabled: true });
    const add = async (title: string, persona: string) => {
      const answer = await h.api('POST', `/api/projects/${project.id}/tickets`, {
        title,
        persona,
        status: 'ready',
      });
      return (answer.json() as { id: string }).id;
    };
    const paid = [await add('Paid 1', 'coder'), await add('Paid 2', 'coder'), await add('Paid 3', 'coder')];
    const plan = await add('On the plan', 'qa');
    const runOf = (ticketId: string) => h.t.runs.list().find((run) => run.ticketId === ticketId);
    await expect.poll(() => runOf(plan)?.state, { timeout: 10_000 }).toMatch(/starting|working/);
    // Two at once is the setting; a whole list of them would only take up branches and the daily budget.
    expect(paid.map((id) => runOf(id)?.status.reason)).toEqual(['cost_limit', 'cost_limit', undefined]);
  });

  it('gives the work to the next agent of the chain where the person chose that', async () => {
    updateFactorySettings(h.t.db, { quotaPolicy: { newRuns: 'fallback', inFlight: 'wait', failed: 'wait' } });
    await setLimit(10);
    pay(10);
    const run = await submit('api_key');
    expect(run.status.kind).not.toBe('waiting');
    expect(run.credential).toBe('login');
    await h.waitFile(`token-${run.id}`);
  });

  it('pauses a run at work between two steps, refuses to go on by hand, and goes on by itself', async () => {
    await setLimit(10);
    const { id } = await submit('api_key');
    const token = await h.waitFile(`token-${id}`);
    const steps = (n: number) =>
      writeLog(h.t.config.transcriptsDir, 's', Array(n).fill({ at: new Date().toISOString() }));
    const payload = { session_id: 'session-1', transcript_path: steps(2) };
    await h.hook(id, 'SessionStart', token, payload);
    await h.hook(id, 'UserPromptSubmit', token, payload);
    await h.hook(id, 'PreToolUse', token, { ...payload, tool_name: 'Bash' });
    expect(((await h.api('GET', '/api/costs')).json() as MonthlyCosts).paidUsd).toBeCloseTo(8);
    expect(get(id).state).toBe('working');

    steps(3);
    await expect.poll(() => get(id).state, { timeout: 10_000 }).toBe('rate_limited');
    expect(get(id)).toMatchObject({ endedAt: null, terminalId: null, status: { reason: 'cost_limit' } });
    for (const [url, body] of [
      ['resume', {}],
      ['prompt', { text: 'Go on' }],
    ] as const) {
      const refused = await h.api('POST', `/api/runs/${id}/${url}`, body);
      expect(refused.statusCode).toBe(409);
      expect(refused.json()).toMatchObject({ error: 'cost_limit' });
    }

    rmSync(path.join(h.t.dir, `token-${id}`));
    await setLimit(50);
    await h.waitFile(`token-${id}`);
    expect(readFileSync(path.join(h.t.dir, `args-${id}`), 'utf8')).toContain('session-1');
  });
});
