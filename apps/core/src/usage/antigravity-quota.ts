/**
 * Antigravity's limits as `agy usage --json` (agy 1.5.22 and later) prints them: per group of models
 * a 5-hour and a weekly limit. The command runs in the runner, starts no conversation and uses no
 * quota. The answer comes from a CLI agents can replace, so it is read as untrusted input.
 */
import path from 'node:path';
import type { AntigravityQuota, ClaudeUsageWindow } from '@emberline/protocol';
import type { RunnerClient } from '../ptyd-bridge.js';
import { z } from 'zod';

const FRESH_MS = 5 * 60_000;
/** A person's "Refresh usage" reads anew, but not more often than this. */
const FORCED_FRESH_MS = 10_000;
/** The last answer is shown this long when later reads fail. */
const KEEP_MS = 60 * 60_000;
const COMMAND_TIMEOUT_MS = 20_000;
/** How long the first request waits for an answer; later ones get the last answer at once. */
const FIRST_WAIT_MS = 5_000;
const MAX_GROUPS = 10;

const Bucket = z.object({
  window: z.string(),
  remaining_fraction: z.number().min(0).max(1).optional(),
  reset_time: z.string().max(64).optional(),
});
const UsageAnswer = z.object({
  command: z.object({
    data: z.object({
      groups: z.array(z.object({ name: z.string().min(1).max(100), buckets: z.array(z.unknown()) })),
    }),
  }),
});

/** Null for anything but an answer with at least one limit in it. */
export function parseAntigravityQuota(stdout: string, now: number): AntigravityQuota | null {
  let raw: unknown;
  try {
    raw = JSON.parse(stdout.slice(stdout.indexOf('{')));
  } catch {
    return null;
  }
  const answer = UsageAnswer.safeParse(raw);
  if (!answer.success) return null;
  const groups = answer.data.command.data.groups.slice(0, MAX_GROUPS).map(({ name, buckets }) => {
    const windowOf = (id: string): ClaudeUsageWindow | null => {
      const bucket = buckets
        .map((b) => Bucket.safeParse(b))
        .find((b) => b.success && b.data.window === id)?.data;
      // agy leaves the fraction out when it does not know it: that is no 0% and no 100%.
      if (bucket?.remaining_fraction === undefined) return null;
      const resets = bucket.reset_time ? new Date(bucket.reset_time) : null;
      return {
        utilizationPercent: (1 - bucket.remaining_fraction) * 100,
        resetsAt: resets && !Number.isNaN(resets.getTime()) ? resets.toISOString() : null,
        severity: 'normal',
      };
    };
    return { name, fiveHour: windowOf('5h'), sevenDay: windowOf('weekly') };
  });
  const known = groups.filter((g) => g.fiveHour || g.sevenDay);
  return known.length > 0 ? { groups: known, updatedAt: new Date(now).toISOString() } : null;
}

export interface AntigravityQuotaDeps {
  /** The runner's client, or null while there is nothing to ask (off, signed out, runner away). */
  client(): Pick<RunnerClient, 'exec'> | null;
  runnerHome: string;
  toolsDir: string;
  now?: () => number;
}

/** Keeps the last answer; at most one command runs at a time. */
export class AntigravityQuotaReader {
  private last: AntigravityQuota | null = null;
  private lastAt = -Infinity;
  private triedAt = -Infinity;
  private pending: Promise<void> | null = null;
  private readonly now: () => number;

  constructor(private readonly deps: AntigravityQuotaDeps) {
    this.now = deps.now ?? Date.now;
  }

  async read(opts: { forceRefresh?: boolean } = {}): Promise<AntigravityQuota | null> {
    const client = this.deps.client();
    if (!client) {
      // Another account may sign in next.
      this.last = null;
      this.triedAt = -Infinity;
      return null;
    }
    const age = this.now() - this.triedAt;
    if (!this.pending && age >= (opts.forceRefresh ? FORCED_FRESH_MS : FRESH_MS)) {
      this.pending = this.fetch(client).finally(() => (this.pending = null));
    }
    if (this.pending) {
      if (opts.forceRefresh) await this.pending;
      else if (!this.last) await Promise.race([this.pending, wait(FIRST_WAIT_MS)]);
    }
    return this.last && this.now() - this.lastAt < KEEP_MS ? this.last : null;
  }

  private async fetch(client: Pick<RunnerClient, 'exec'>): Promise<void> {
    this.triedAt = this.now();
    const agy = process.env.EMBERLINE_ANTIGRAVITY_COMMAND?.trim() || 'agy';
    try {
      const result = await client.exec({
        file: 'bash',
        args: [
          '-c',
          'export PATH="$1:$PATH"; exec "$2" --log-file /dev/null usage --json',
          'emberline-agy-usage',
          path.join(this.deps.toolsDir, 'bin'),
          agy,
        ],
        cwd: this.deps.runnerHome,
        signIn: 'antigravity',
        env: {},
        timeoutMs: COMMAND_TIMEOUT_MS,
      });
      if (result.exitCode !== 0 || result.timedOut || result.truncated) return;
      const quota = parseAntigravityQuota(result.stdout, this.now());
      if (!quota || !this.deps.client()) return;
      this.last = quota;
      this.lastAt = this.now();
    } catch {
      // The runner went away: the last answer stays until it is too old.
    }
  }
}

const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms).unref());
