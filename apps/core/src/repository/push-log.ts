import { randomUUID } from 'node:crypto';
import type { PushLog } from '@emberline/protocol';
import { conflict } from '../errors.js';
import { describeGitError, type KnownSecrets, redactGitText } from '../git-gateway/gateway.js';

const MAX_LINES = 200;
const MAX_LINE = 500;

/** What a push tells while it runs: a line of its own, or one that replaces the last such one. */
export interface PushTeller {
  line(text: string): void;
  /** What changes by the moment, such as how much was sent. */
  live(text: string): void;
  /** What git printed, also of a git that failed. */
  git(output: { stdout?: unknown; stderr?: unknown }): void;
}

const MB = 1024 ** 2;
const mb = (bytes: number) => (bytes / MB).toFixed(bytes < MB ? 2 : 1);

/** How far an upload is. The whole is an estimate, so it never claims to have sent it all. */
export function sentText(bytes: number, whole: number | null, ms: number): string {
  const speed = mb(ms > 0 ? (bytes / ms) * 1000 : bytes);
  if (!whole) return `Sent ${mb(bytes)} MB, ${speed} MB/s`;
  const percent = Math.min(99, Math.floor((bytes / whole) * 100));
  return `Sent ${mb(bytes)} MB of about ${mb(Math.max(whole, bytes))} MB (${percent}%), ${speed} MB/s`;
}

/** For a git that sends by itself, where the bytes cannot be counted: that it still does. */
export function sendingText(whole: number | null, ms: number): string {
  const seconds = Math.round(ms / 1000);
  return whole ? `Sending about ${mb(whole)} MB, ${seconds} s so far` : `Sending, ${seconds} s so far`;
}

/** git's own progress ("Writing objects:  40% …"), here and on origin. */
const PROGRESS =
  /^(?:remote: )?(?:Enumerating|Counting|Compressing|Writing|Resolving|Total|Delta compression)\b.*$/;
const lastState = (line: string) => line.split('\r').findLast((part) => part.trim()) ?? '';

/** git's error output without its progress, which is no reason for a failure. */
export const withoutProgress = (stderr: string): string =>
  stderr
    .split('\n')
    .map(lastState)
    .filter((line) => !PROGRESS.test(line))
    .join('\n');

/** One push a person asked for, as the page shows it. Each line is masked before it is kept. */
export class PushRecord implements PushTeller {
  readonly log: PushLog = {
    id: randomUUID(),
    state: 'running',
    branch: null,
    commit: null,
    reason: null,
    startedAt: new Date().toISOString(),
    endedAt: null,
    lines: [],
  };
  private known: KnownSecrets = {};
  private origin = 'origin';
  private isLive = false;

  /** What is pushed, and what must never show in its lines. */
  about(push: { branch: string; commit: string; origin: string; known: KnownSecrets }): void {
    this.log.branch = push.branch;
    this.log.commit = push.commit.slice(0, 7);
    this.origin = push.origin;
    this.known = push.known;
  }

  private masked(text: string): string {
    return (
      redactGitText(text, this.known)
        // Emberline's own one-time address stands for origin's.
        .replace(/https?:\/\/[^\s'"]*\/api\/internal\/git\/[^\s'"]*/g, this.origin)
        .slice(0, MAX_LINE)
    );
  }

  line(text: string, git = false): void {
    this.isLive = false;
    this.log.lines.push({ text: this.masked(text), git });
    if (this.log.lines.length > MAX_LINES) this.log.lines.shift();
  }

  live(text: string): void {
    if (this.isLive) this.log.lines.pop();
    this.line(text);
    this.isLive = true;
  }

  git({ stdout, stderr }: { stdout?: unknown; stderr?: unknown }): void {
    for (const line of `${String(stderr ?? '')}\n${String(stdout ?? '')}`.split('\n')) {
      const text = lastState(line).replaceAll('\t', ' ').trimEnd();
      if (text && text !== 'Done') this.line(text, true);
    }
  }

  end(error?: unknown): void {
    this.log.state = error === undefined ? 'done' : 'failed';
    if (error !== undefined)
      this.log.reason = this.masked(describeGitError(error, this.known)).replace(/^Push failed: /, '');
    this.log.endedAt = new Date().toISOString();
  }
}

/** The last push a person asked for, per project, since core started. */
export class PushLogs {
  private readonly records = new Map<string, PushRecord>();

  of(projectId: string): PushLog | null {
    return this.records.get(projectId)?.log ?? null;
  }

  async run<T>(projectId: string, push: (record: PushRecord) => Promise<T>): Promise<T> {
    if (this.of(projectId)?.state === 'running')
      throw conflict('A push of this project is already running.', 'push_running');
    const record = new PushRecord();
    this.records.set(projectId, record);
    try {
      const result = await push(record);
      record.end();
      return result;
    } catch (error) {
      record.end(error);
      throw error;
    }
  }
}
