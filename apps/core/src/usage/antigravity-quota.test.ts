import { afterEach, describe, expect, it, vi } from 'vitest';
import { AntigravityQuotaReader, parseAntigravityQuota } from './antigravity-quota.js';

const now = Date.parse('2026-12-23T00:10:00.000Z');
const answer = (groups: unknown) =>
  JSON.stringify({ status: 'SUCCESS', command: { name: 'usage', data: { groups } } });
/** The shape agy 1.6.2 printed. */
const captured = answer([
  {
    name: 'Gemini Models',
    buckets: [
      { id: 'gemini-weekly', window: 'weekly', remaining_fraction: 0.75, reset_time: '2026-12-29T11:07:53Z' },
      { id: 'gemini-5h', window: '5h', remaining_fraction: 0.5, reset_time: '2026-12-23T00:34:00Z' },
    ],
  },
  {
    name: 'Claude and GPT models',
    buckets: [
      { id: '3p-weekly', window: 'weekly', remaining_fraction: 1 },
      { id: '3p-5h', window: '5h' },
    ],
  },
]);

describe('parseAntigravityQuota', () => {
  it('reads each group, and leaves a limit agy does not know unknown', () => {
    expect(parseAntigravityQuota(captured, now)).toEqual({
      groups: [
        {
          name: 'Gemini Models',
          fiveHour: { utilizationPercent: 50, resetsAt: '2026-12-23T00:34:00.000Z', severity: 'normal' },
          sevenDay: { utilizationPercent: 25, resetsAt: '2026-12-29T11:07:53.000Z', severity: 'normal' },
        },
        {
          name: 'Claude and GPT models',
          fiveHour: null,
          sevenDay: { utilizationPercent: 0, resetsAt: null, severity: 'normal' },
        },
      ],
      updatedAt: '2026-12-23T00:10:00.000Z',
    });
  });

  it.each([
    '',
    'Error: not signed in',
    '{',
    '{"command":{}}',
    answer([]),
    answer([{ name: 'x', buckets: [{ window: '5h', remaining_fraction: 7 }, null] }]),
  ])('answers null for %j', (out) => {
    expect(parseAntigravityQuota(out, now)).toBeNull();
  });
});

describe('AntigravityQuotaReader', () => {
  afterEach(() => vi.useRealTimers());

  const setup = () => {
    let time = now;
    let signedIn = true;
    const result = {
      stdout: captured,
      stderr: '',
      exitCode: 0,
      signal: null,
      timedOut: false,
      truncated: false,
    };
    const exec = vi.fn(async () => ({ ...result }));
    const reader = new AntigravityQuotaReader({
      client: () => (signedIn ? ({ exec } as never) : null),
      runnerHome: '/home/node',
      toolsDir: '/opt/ai-tools',
      now: () => time,
    });
    return {
      reader,
      exec,
      result,
      pass: (ms: number) => (time += ms),
      signOut: () => (signedIn = false),
    };
  };

  it('asks agy once for several requests and again after five minutes or a refresh', async () => {
    const { reader, exec, pass } = setup();
    const [a, b] = await Promise.all([reader.read(), reader.read()]);
    expect(a?.groups).toHaveLength(2);
    expect(b).toEqual(a);
    await reader.read();
    expect(exec).toHaveBeenCalledTimes(1);
    pass(30_000);
    await reader.read({ forceRefresh: true });
    expect(exec).toHaveBeenCalledTimes(2);
    pass(5 * 60_000);
    await reader.read();
    expect(exec).toHaveBeenCalledTimes(3);
  });

  it('keeps the last answer through a failed read, for an hour', async () => {
    const { reader, result, pass } = setup();
    await reader.read();
    result.exitCode = 1;
    pass(10 * 60_000);
    expect(await reader.read({ forceRefresh: true })).not.toBeNull();
    pass(60 * 60_000);
    expect(await reader.read({ forceRefresh: true })).toBeNull();
  });

  it('runs nothing and forgets the answer while signed out', async () => {
    const { reader, exec, signOut } = setup();
    await reader.read();
    signOut();
    expect(await reader.read({ forceRefresh: true })).toBeNull();
    expect(exec).toHaveBeenCalledTimes(1);
  });

  it('does not hold up the first request for a slow agy', async () => {
    vi.useFakeTimers();
    const { reader, exec } = setup();
    exec.mockReturnValue(new Promise(() => undefined));
    const read = reader.read();
    await vi.advanceTimersByTimeAsync(5_000);
    expect(await read).toBeNull();
  });
});
