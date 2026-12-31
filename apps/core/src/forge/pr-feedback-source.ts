/**
 * What a pull request got back on its Git server, read in the same shape from each of them: how its
 * newest commit's checks ended and its open review comments. Only reads. Everything it returns was
 * written elsewhere, by a check or a person.
 */
import { createHash } from 'node:crypto';
import type { ForgeProvider, PrFeedbackItem } from '@emberline/protocol';
import { HttpError } from '../errors.js';
import { stripControlChars } from '../text/control-chars.js';
import {
  authHeaders,
  type FetchLike,
  forgeFetch,
  type ForgeTarget,
  RateLimitError,
  readJson,
} from './issues.js';

/** The longest text of one item, and how many job logs one read fetches. */
const TEXT_MAX = 4_000;
export const LOGS_PER_READ = 5;
/** What is kept of a job log's end to find the error in, and where reading a log gives up. */
const LOG_TAIL_BYTES = 256 * 1024;
const LOG_MAX_BYTES = 50 * 1024 * 1024;
const LOG_LINES = 60;
const LOGS_CACHED = 50;
const ACCESS_TTL_MS = 60 * 60_000;

export const SERVER_NAME: Record<ForgeProvider, string> = {
  github: 'GitHub',
  gitlab: 'GitLab',
  gitea: 'Gitea',
  azure: 'Azure DevOps',
};

export interface PullRequestState {
  open: boolean;
  headSha: string;
  /** Empty for one that comes from a fork. */
  headBranch: string;
  comments: PrFeedbackItem[];
  /** Comments of people without write access. */
  leftOut: number;
}

export interface CheckState {
  failed: PrFeedbackItem[];
  /** Failed checks that something other than the code started. */
  leftOut: number;
  /** One that is not left out has not ended. */
  pending: boolean;
  /** The token may not read them. */
  unread: boolean;
}

/** One comment as a server tells it, before it is known whether its author may write here. */
export interface FoundComment {
  id: string | number;
  body: string;
  author: string;
  mayWrite: () => Promise<boolean>;
  path: string | null;
  line: number | null;
  url: unknown;
}

export const clean = (text: string) => stripControlChars(text.replace(/\r\n?/g, '\n')).trim();
const clipEnd = (text: string) => (text.length > TEXT_MAX ? `…${text.slice(1 - TEXT_MAX)}` : text);
const clipStart = (text: string) => (text.length > TEXT_MAX ? `${text.slice(0, TEXT_MAX - 1)}…` : text);
const digest = (text: string) => createHash('sha256').update(text).digest('hex').slice(0, 12);

export function webUrl(value: unknown): string | null {
  return typeof value === 'string' && /^https?:\/\//i.test(value) ? value : null;
}

/** Where a job's log says that it failed: GitHub, a Gitea or Forgejo runner, GitLab. */
const ERROR_LINE = /^(##\[error\]|::error|\s*❌|ERROR: )/;

/** The lines of a job log that end in its last error, without colours and the time on every line. */
export function logExcerpt(log: string): string {
  const lines = log
    // GitLab marks where a part of the log folds.
    .replace(/section_(?:start|end):\d+:[^\r\n]*\r/g, '')
    // eslint-disable-next-line no-control-regex
    .replace(/\x1b\[[0-9;]*[A-Za-z]/g, '')
    .split('\n')
    .map((line) => line.replace(/^\uFEFF?\d{4}-\d\d-\d\dT[\d:.]+Z (?:\d\d[OE][+ ]?)?/, '').trimEnd());
  const error = lines.findLastIndex((line) => ERROR_LINE.test(line));
  const end = error < 0 ? lines.length : error + 1;
  return clipEnd(clean(lines.slice(Math.max(0, end - LOG_LINES), end).join('\n')));
}

export function failedCheck(sha: string, name: string, url: string | null, text = ''): PrFeedbackItem {
  return {
    key: `check:${sha}:${digest(name)}`,
    kind: 'check',
    title: clean(name).replace(/\n/g, ' ').slice(0, 200),
    author: null,
    path: null,
    line: null,
    text: clipEnd(text),
    url,
  };
}

export abstract class PrFeedbackSource {
  /** Logs of finished jobs never change. */
  private readonly logs = new Map<string, string>();
  private readonly access = new Map<string, { write: boolean; at: number }>();

  constructor(
    protected readonly provider: ForgeProvider,
    private readonly fetch: FetchLike,
    protected readonly now: () => number = Date.now,
  ) {}

  abstract pullRequest(target: ForgeTarget, number: number): Promise<PullRequestState>;

  /**
   * The failed checks of its newest commit, with the end of the log of those that run on the code.
   * What a comment starts can print that comment, and other services can quote one: words of someone
   * without write access. The first are left out, the others come without their text.
   */
  abstract checks(target: ForgeTarget, pr: { number: number; headSha: string }): Promise<CheckState>;

  /** The comments of people who may write to the repository, and how many others there are. */
  protected async ofWriters(
    found: readonly FoundComment[],
  ): Promise<{ comments: PrFeedbackItem[]; leftOut: number }> {
    const comments: PrFeedbackItem[] = [];
    let leftOut = 0;
    for (const { id, body, author, mayWrite, path, line, url } of found) {
      const text = clipStart(clean(body));
      if (!text) continue;
      if (!(await mayWrite())) {
        leftOut += 1;
        continue;
      }
      comments.push({
        key: `comment:${id}:${digest(body)}`,
        kind: 'comment',
        title: null,
        author,
        path,
        line,
        text,
        url: webUrl(url),
      });
    }
    return { comments, leftOut };
  }

  /** Whether someone may push to the repository, asked once an hour. */
  protected async writes(target: ForgeTarget, who: string, ask: () => Promise<boolean>): Promise<boolean> {
    const key = `${target.remote.apiBaseUrl}|${target.remote.repoPath}|${who}`.toLowerCase();
    const known = this.access.get(key);
    if (known && this.now() - known.at < ACCESS_TTL_MS) return known.write;
    const write = await ask();
    this.access.set(key, { write, at: this.now() });
    return write;
  }

  /** The end of a job's log; empty when it cannot be read (expired, or not the token's to read). */
  protected log(target: ForgeTarget, path: string): Promise<string> {
    return this.logAt(target, `${this.repoApi(target)}${path}`);
  }

  protected async logAt(
    target: ForgeTarget,
    url: string,
    headers = authHeaders(this.provider, target.token),
  ): Promise<string> {
    const known = this.logs.get(url);
    if (known !== undefined) return known;
    try {
      const options = { redirect: 'manual' as const, signal: AbortSignal.timeout(30_000) };
      let res = await this.fetch(url, { ...options, headers });
      if (res.status >= 300 && res.status < 400) {
        // The log is on a storage server that has a link of its own: the token never goes there.
        const next = new URL(res.headers.get('location') ?? '', url);
        await res.body?.cancel().catch(() => undefined);
        if (next.protocol !== 'https:' && next.origin !== new URL(url).origin) return '';
        res = await this.fetch(next.href, { ...options, headers: { 'User-Agent': 'Emberline-Core' } });
      }
      if (!res.ok || !res.body) {
        await res.body?.cancel().catch(() => undefined);
        return '';
      }
      const excerpt = logExcerpt(await tailOf(res.body));
      if (this.logs.size >= LOGS_CACHED) this.logs.delete(this.logs.keys().next().value!);
      this.logs.set(url, excerpt);
      return excerpt;
    } catch {
      return '';
    }
  }

  /** Where the server's API has the repository. */
  protected repoApi({ remote }: ForgeTarget): string {
    return `${remote.apiBaseUrl}/repos/${remote.repoPath}`;
  }

  /** A read below the repository; null when it is not there or not the token's to read. */
  protected async read<T>(target: ForgeTarget, path: string): Promise<T | null> {
    const res = await this.send(target, `${this.repoApi(target)}${path}`, {}, [403, 404]);
    if (res.ok) return readJson<T>(res);
    await res.body?.cancel().catch(() => undefined);
    return null;
  }

  /** Pages of a list below the repository, `max` of them at most; null like {@link read}. */
  protected async readAll<T>(
    target: ForgeTarget,
    path: string,
    { size, max, sizeName }: { size: number; max: number; sizeName: 'per_page' | 'limit' },
  ): Promise<T[] | null> {
    const all: T[] = [];
    for (let page = 1; page <= max; page++) {
      const part = await this.read<T[]>(target, `${path}?${sizeName}=${size}&page=${page}`);
      if (!Array.isArray(part)) return page === 1 ? null : all;
      all.push(...part);
      if (part.length < size) break;
    }
    return all;
  }

  protected async send(
    target: ForgeTarget,
    url: string,
    init: RequestInit = {},
    allowed: number[] = [],
  ): Promise<Response> {
    const res = await forgeFetch(this.fetch, url, {
      ...init,
      headers: {
        ...authHeaders(this.provider, target.token),
        ...(init.headers as Record<string, string>),
      },
    });
    if (res.ok) return res;
    const retryAfter = Number(res.headers.get('retry-after') ?? 0);
    const limited =
      res.status === 429 ||
      (res.status === 403 && (retryAfter > 0 || res.headers.get('x-ratelimit-remaining') === '0'));
    if (limited) {
      const reset =
        Number(res.headers.get('x-ratelimit-reset') ?? res.headers.get('ratelimit-reset') ?? 0) * 1000;
      throw new RateLimitError(
        retryAfter > 0 ? this.now() + retryAfter * 1000 : reset || this.now() + 60_000,
        '',
      );
    }
    if (allowed.includes(res.status)) return res;
    await res.body?.cancel().catch(() => undefined);
    throw this.notReturned(String(res.status));
  }

  protected notReturned(why: string): HttpError {
    const server = SERVER_NAME[this.provider];
    return /^\d+$/.test(why)
      ? new HttpError(502, 'forge_error', `${server} did not return the pull request (${why})`)
      : new HttpError(502, 'forge_error', `${server} did not return the pull request: ${why.slice(0, 300)}`);
  }
}

async function tailOf(body: ReadableStream<Uint8Array>): Promise<string> {
  const reader = body.getReader();
  let tail = Buffer.alloc(0);
  let read = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    read += value.length;
    tail = Buffer.concat([tail, value]);
    if (tail.length > 2 * LOG_TAIL_BYTES) tail = tail.subarray(-LOG_TAIL_BYTES);
    if (read > LOG_MAX_BYTES) {
      await reader.cancel().catch(() => undefined);
      throw new Error('the log is too long');
    }
  }
  return tail.subarray(-LOG_TAIL_BYTES).toString('utf8');
}
