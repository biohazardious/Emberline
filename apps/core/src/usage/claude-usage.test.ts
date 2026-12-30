import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { rmTemp } from '../test-rm.js';
import {
  claudeUsageTelemetry,
  MAX_LINE_BYTES,
  MAX_SMALL_FILE_BYTES,
  readClaudeUsage,
} from './claude-usage.js';

let root: string;
let home: string;
const now = Date.parse('2026-11-10T12:00:00.000Z');

beforeEach(() => {
  root = mkdtempSync(path.join(tmpdir(), 'claude-usage-'));
  home = path.join(root, 'home');
  mkdirSync(path.join(home, '.claude', 'projects', 'p1'), { recursive: true });
});
afterEach(() => rmTemp(root));

const write = (rel: string, content: string) => {
  mkdirSync(path.dirname(path.join(home, rel)), { recursive: true });
  writeFileSync(path.join(home, rel), content);
};
const turn = (id: string, minutesAgo: number, usage: Record<string, unknown>) =>
  JSON.stringify({
    type: 'assistant',
    timestamp: new Date(now - minutesAgo * 60_000).toISOString(),
    message: { id, usage },
  });
const credentials = JSON.stringify({
  claudeAiOauth: {
    accessToken: 'sk-ant-oat-secret',
    refreshToken: 'sk-ant-ort-secret',
    subscriptionType: 'max',
    rateLimitTier: 'default_claude_max_20x',
    expiresAt: now + 3_600_000,
  },
});
const limits = JSON.stringify({
  fiveHour: { utilizationPercent: 42, resetsAt: '2026-11-10T14:00:00.000Z', severity: 'normal' },
  sevenDay: { utilizationPercent: 7, resetsAt: null, severity: 'normal' },
  extraUsage: null,
  updatedAt: '2026-11-10T11:59:00.000Z',
});

describe('readClaudeUsage', () => {
  it('readClaudeUsage reads credentials, project logs and the rate-limit file', async () => {
    write('.claude/.credentials.json', credentials);
    write('.claude/emberline-rate-limits.json', limits);
    write(
      '.claude/projects/p1/session.jsonl',
      [
        turn('m1', 30, { input_tokens: 10, output_tokens: 5, cache_read_input_tokens: 100 }),
        turn('m1', 30, { input_tokens: 10, output_tokens: 5, cache_read_input_tokens: 100 }), // the same message again
        JSON.stringify({ type: 'user', message: { content: 'hi' } }),
        turn('m2', 5 * 60, { input_tokens: 1, output_tokens: 2, cache_creation_input_tokens: 3 }),
        turn('m3', 3 * 24 * 60, { input_tokens: 1000, output_tokens: 0 }),
        turn('m4', 9 * 24 * 60, { input_tokens: 99_999 }), // older than a week
      ].join('\n'),
    );

    const usage = await readClaudeUsage(home, now);
    expect(usage).toMatchObject({
      available: true,
      authenticated: true,
      subscriptionType: 'max',
      rateLimitTier: 'default_claude_max_20x',
      tokenExpiresAt: new Date(now + 3_600_000).toISOString(),
      fiveHour: { utilizationPercent: 42, resetsAt: '2026-11-10T14:00:00.000Z', severity: 'normal' },
      sevenDay: { utilizationPercent: 7, resetsAt: null, severity: 'normal' },
      extraUsage: null,
      limitsUpdatedAt: '2026-11-10T11:59:00.000Z',
      updatedAt: new Date(now).toISOString(),
    });
    expect(usage?.hourlyTokens).toEqual({
      inputTokens: 10,
      outputTokens: 5,
      cacheReadTokens: 100,
      cacheCreationTokens: 0,
      totalTokens: 115,
      turnCount: 1,
    });
    expect(usage?.dailyTokens.totalTokens).toBe(121);
    expect(usage?.dailyTokens.turnCount).toBe(2);
    expect(usage?.weeklyTokens.totalTokens).toBe(1121);
    expect(usage?.weeklyTokens.turnCount).toBe(3);
    // The tokens in the credentials file are never part of the answer.
    expect(JSON.stringify(usage)).not.toMatch(/sk-ant/);
  });

  it('oversized or malformed files give null fields, never throw', async () => {
    write('.claude/.credentials.json', credentials + ' '.repeat(MAX_SMALL_FILE_BYTES));
    write('.claude/emberline-rate-limits.json', '{"fiveHour": {"utilizationPercent": 4');
    write(
      '.claude/projects/p1/a.jsonl',
      [
        'not json "usage"',
        JSON.stringify({ usage: 'lots' }),
        turn('n1', 10, { input_tokens: -5, output_tokens: 'NaN', cache_read_input_tokens: 1e300 }),
        // A line over the cap is skipped as a whole; the next one still counts.
        turn('big', 10, { input_tokens: 1, pad: 'x'.repeat(MAX_LINE_BYTES) }),
        turn('n2', 10, { input_tokens: 4, output_tokens: 1 }),
      ].join('\n'),
    );
    // A FIFO where a transcript would be never blocks the scan.
    execFileSync('mkfifo', [path.join(home, '.claude/projects/p1/fifo.jsonl')]);

    const usage = await readClaudeUsage(home, now);
    expect(usage).toMatchObject({
      available: true,
      authenticated: false,
      subscriptionType: null,
      rateLimitTier: null,
      tokenExpiresAt: null,
      fiveHour: null,
      sevenDay: null,
      extraUsage: null,
      limitsUpdatedAt: null,
    });
    // n1 counts as a turn without tokens (nothing negative, nothing absurd); n2 counts in full.
    expect(usage?.hourlyTokens).toMatchObject({
      inputTokens: 4,
      outputTokens: 1,
      totalTokens: 5,
      turnCount: 2,
    });
    expect(usage?.hourlyTokens.cacheReadTokens).toBe(0);

    // Limits of the wrong shape are dropped one by one.
    write(
      '.claude/emberline-rate-limits.json',
      JSON.stringify({
        fiveHour: { utilizationPercent: 'all' },
        sevenDay: { utilizationPercent: 3, resetsAt: null },
      }),
    );
    write(
      '.claude/.credentials.json',
      JSON.stringify({ claudeAiOauth: { accessToken: 'x', subscriptionType: { a: 1 } } }),
    );
    const second = await readClaudeUsage(home, now);
    expect(second).toMatchObject({
      authenticated: true,
      subscriptionType: null,
      fiveHour: null,
      sevenDay: { utilizationPercent: 3, resetsAt: null, severity: 'normal' },
    });

    // No runner home at all (no runner-home mount): nothing to report.
    await expect(readClaudeUsage(path.join(root, 'missing'), now)).resolves.toBeNull();
  });

  it('a symlink in .claude pointing outside is not followed', async () => {
    const outside = path.join(root, 'outside');
    mkdirSync(path.join(outside, 'proj'), { recursive: true });
    writeFileSync(path.join(outside, 'creds.json'), credentials);
    writeFileSync(path.join(outside, 'limits.json'), limits);
    writeFileSync(path.join(outside, 't.jsonl'), turn('o1', 10, { input_tokens: 7 }));
    writeFileSync(path.join(outside, 'proj', 's.jsonl'), turn('o2', 10, { input_tokens: 9 }));
    symlinkSync(path.join(outside, 'creds.json'), path.join(home, '.claude/.credentials.json'));
    symlinkSync(path.join(outside, 'limits.json'), path.join(home, '.claude/emberline-rate-limits.json'));
    symlinkSync(path.join(outside, 't.jsonl'), path.join(home, '.claude/projects/p1/linked.jsonl'));
    symlinkSync(path.join(outside, 'proj'), path.join(home, '.claude/projects/linked-dir'));

    const usage = await readClaudeUsage(home, now);
    expect(usage).toMatchObject({
      authenticated: false,
      fiveHour: null,
      sevenDay: null,
      limitsUpdatedAt: null,
    });
    expect(usage?.weeklyTokens.turnCount).toBe(0);

    // `.claude` itself a link: nothing behind it is read either.
    rmTemp(path.join(home, '.claude'));
    mkdirSync(path.join(outside, 'claude', 'projects', 'p'), { recursive: true });
    writeFileSync(path.join(outside, 'claude', '.credentials.json'), credentials);
    writeFileSync(
      path.join(outside, 'claude', 'projects', 'p', 's.jsonl'),
      turn('o3', 10, { input_tokens: 9 }),
    );
    symlinkSync(path.join(outside, 'claude'), path.join(home, '.claude'));
    const viaLink = await readClaudeUsage(home, now);
    expect(viaLink).toMatchObject({ authenticated: false });
    expect(viaLink?.weeklyTokens.turnCount).toBe(0);
  });
});

describe('claudeUsageTelemetry', () => {
  const at = (msAgo: number) => new Date(Date.now() - msAgo).toISOString();
  const jsonl = (...lines: unknown[]) => lines.map((l) => JSON.stringify(l)).join('\n') + '\n';
  const read = () => claudeUsageTelemetry(home, { forceRefresh: true, timeZone: 'Europe/Istanbul' });

  it('measures speed from the prompt or tool result to the end of the answer', async () => {
    const usage = { input_tokens: 1, output_tokens: 100 };
    write(
      '.claude/projects/p1/s.jsonl',
      jsonl(
        { type: 'user', timestamp: at(60_000), message: { content: 'go' } },
        // Two blocks of one message, a subagent's prompt between them.
        { type: 'assistant', timestamp: at(58_000), message: { id: 'm1', usage } },
        { type: 'user', isSidechain: true, timestamp: at(57_000), message: { content: 'sub' } },
        { type: 'assistant', timestamp: at(56_000), message: { id: 'm1', usage } },
        // The tool ran for 26 seconds, which is not the model's time.
        { type: 'user', timestamp: at(30_000), message: { content: [{ type: 'tool_result' }] } },
        { type: 'assistant', timestamp: at(24_000), message: { id: 'm2', usage } },
        // Nothing was asked in between: no time to measure.
        { type: 'assistant', timestamp: at(1_000), message: { id: 'm3', usage } },
      ),
    );
    write(
      '.claude/projects/p1/s/subagents/agent-1.jsonl',
      jsonl({ type: 'assistant', isSidechain: true, timestamp: at(57_000), message: { id: 'a1', usage } }),
    );
    const claude = (await read()).providerTokens?.claude;
    expect(claude?.tokensPerSecond).toBe(20); // 200 tokens in 4 + 6 seconds
    expect(claude?.dailyTokens.turnCount).toBe(4);
    expect(claude?.days).toHaveLength(7);
    expect(claude?.days?.reduce((sum, d) => sum + d.totalTokens, 0)).toBe(404);
  });

  it('adds the answers no agent keeps a log of', async () => {
    const answer = (id: string, msAgo: number, output: number) => ({
      key: id,
      ts: Date.now() - msAgo,
      tokens: { input: 1, output, cacheRead: 0, cacheCreation: 0 },
      ms: null,
      model: null,
    });
    const { providerTokens } = await claudeUsageTelemetry(home, {
      forceRefresh: true,
      unsaved: () => ({
        claude: [answer('a', 60_000, 99), answer('b', 2 * 86_400_000, 9)],
        codex: [answer('c', 1, 4)],
      }),
    });
    expect(providerTokens?.claude?.dailyTokens.totalTokens).toBe(100);
    expect(providerTokens?.claude?.weeklyTokens.totalTokens).toBe(110);
    expect(providerTokens?.codex?.dailyTokens.totalTokens).toBe(5);
  });

  it('counts what a transcript gained since the last scan', async () => {
    const first = jsonl({ timestamp: at(5_000), message: { id: 'm1', usage: { input_tokens: 5 } } });
    write('.claude/projects/p1/s.jsonl', first);
    expect((await read()).dailyTokens.totalTokens).toBe(5);
    write(
      '.claude/projects/p1/s.jsonl',
      first + jsonl({ timestamp: at(1_000), message: { id: 'm2', usage: { input_tokens: 7 } } }),
    );
    expect((await read()).dailyTokens.totalTokens).toBe(12);
  });

  it("reads Codex's running totals and its newest limits", async () => {
    const totals = (input: number, cached: number, output: number, used: number, ago: number) => ({
      timestamp: at(ago),
      type: 'event_msg',
      payload: {
        type: 'token_count',
        info: {
          total_token_usage: { input_tokens: input, cached_input_tokens: cached, output_tokens: output },
        },
        rate_limits: {
          primary: { used_percent: used, window_minutes: 299, resets_at: 1_900_000_000 },
          secondary: { used_percent: 61, window_minutes: 10_080, resets_in_seconds: 60 },
        },
      },
    });
    write(
      '.codex/sessions/2026/12/01/rollout-a.jsonl',
      // The second record repeats the first one's totals.
      jsonl(totals(100, 60, 10, 20, 9_000), totals(100, 60, 10, 21, 8_000), totals(300, 200, 30, 25, 5_000)),
    );
    const usage = await read();
    expect(usage.providerTokens?.codex?.dailyTokens).toMatchObject({
      inputTokens: 100,
      cacheReadTokens: 200,
      outputTokens: 30,
      totalTokens: 330,
      turnCount: 2,
    });
    expect(usage.providerTokens?.codex?.tokensPerSecond).toBeNull();
    expect(usage.codexLimits).toMatchObject({
      fiveHour: { utilizationPercent: 25, resetsAt: new Date(1_900_000_000_000).toISOString() },
      sevenDay: { utilizationPercent: 61 },
    });
    // The same answer when the file did not change and is not read again.
    expect((await read()).codexLimits).toEqual(usage.codexLimits);
  });

  it("keeps models on the user's own servers apart from Claude's plan", async () => {
    const start = Date.now() - 10_000;
    write(
      '.claude/projects/emberline-opencode/r1.jsonl',
      jsonl(
        { type: 'step_start', timestamp: start, part: {} },
        {
          type: 'step_finish',
          timestamp: start + 2_000,
          part: { tokens: { input: 50, output: 30, reasoning: 10, cache: { read: 5, write: 0 } } },
        },
      ),
    );
    write(
      '.claude/projects/emberline-local/projects/p1/s.jsonl',
      jsonl({ timestamp: at(1_000), message: { id: 'l1', usage: { input_tokens: 5 } } }),
    );
    const usage = await read();
    expect(usage.providerTokens?.local?.dailyTokens.totalTokens).toBe(100);
    expect(usage.providerTokens?.local?.tokensPerSecond).toBe(20);
    expect(usage.providerTokens?.claude?.dailyTokens.totalTokens).toBe(0);
  });
});
