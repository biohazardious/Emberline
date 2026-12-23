/**
 * Reads what a pull request got back on GitHub: the checks of its newest commit and its open review
 * comments. Only reads. Everything it returns was written elsewhere, by a check or a person.
 */
import { createHash } from 'node:crypto';
import type { ForgeCiStatus, PrFeedbackItem } from '@emberline/protocol';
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
const LOGS_PER_READ = 5;
/** What is kept of a job log's end to find the error in, and where reading a log gives up. */
const LOG_TAIL_BYTES = 256 * 1024;
const LOG_MAX_BYTES = 50 * 1024 * 1024;
const LOG_LINES = 60;
const LOGS_CACHED = 50;
const ACCESS_TTL_MS = 60 * 60_000;
const FAILED = new Set(['failure', 'timed_out', 'startup_failure']);
/**
 * What starts a workflow that runs on the code. Every other event is left out, a new one too: a
 * comment or a review anyone can write, and those that pass on what another workflow was given.
 */
const CODE_EVENTS = new Set(['push', 'pull_request', 'pull_request_target', 'merge_group']);

export interface PullRequestState {
  open: boolean;
  headSha: string;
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

interface Check {
  name: string;
  failed: boolean;
  pending: boolean;
  url: string | null;
}

interface CheckRun extends Check {
  id: number;
  byActions: boolean;
}

interface WorkflowRun extends Check {
  id: number;
  /** Started by this repository's own code: not by a comment, nor by a pull request from a fork. */
  ofCode: boolean;
}

const PULL_REQUEST_QUERY = `query($owner: String!, $name: String!, $number: Int!) {
  repository(owner: $owner, name: $name) {
    pullRequest(number: $number) {
      state headRefOid headRefName isCrossRepository
      reviewThreads(last: 100) { nodes {
        isResolved path line
        comments(last: 30) { nodes { id state body url author { login __typename } } }
      } }
      reviews(last: 50) { nodes { id state body url author { login __typename } } }
    }
  }
}`;

interface RawComment {
  id: string;
  state: string;
  body: string;
  url: string;
  author: { login: string; __typename: string } | null;
}
interface RawPullRequest {
  state: string;
  headRefOid: string;
  headRefName: string;
  isCrossRepository: boolean;
  reviewThreads: {
    nodes: { isResolved: boolean; path: string; line: number | null; comments: { nodes: RawComment[] } }[];
  };
  reviews: { nodes: RawComment[] };
}

const clean = (text: string) => stripControlChars(text.replace(/\r\n?/g, '\n')).trim();
const clipEnd = (text: string) => (text.length > TEXT_MAX ? `…${text.slice(1 - TEXT_MAX)}` : text);
const clipStart = (text: string) => (text.length > TEXT_MAX ? `${text.slice(0, TEXT_MAX - 1)}…` : text);
const digest = (text: string) => createHash('sha256').update(text).digest('hex').slice(0, 12);

function webUrl(value: unknown): string | null {
  return typeof value === 'string' && /^https?:\/\//i.test(value) ? value : null;
}

/** The lines of a job log that end in its last error, without colours and the time on every line. */
export function logExcerpt(log: string): string {
  const lines = log
    // eslint-disable-next-line no-control-regex
    .replace(/\x1b\[[0-9;]*[A-Za-z]/g, '')
    .split('\n')
    .map((line) => line.replace(/^\uFEFF?\d{4}-\d\d-\d\dT[\d:.]+Z /, '').trimEnd());
  const error = lines.findLastIndex((line) => line.startsWith('##[error]'));
  const end = error < 0 ? lines.length : error + 1;
  return clipEnd(clean(lines.slice(Math.max(0, end - LOG_LINES), end).join('\n')));
}

export class PrFeedbackReader {
  /** Logs of finished jobs never change. */
  private readonly logs = new Map<string, string>();
  private readonly access = new Map<string, { write: boolean; at: number }>();

  constructor(
    private readonly fetch: FetchLike,
    private readonly now: () => number = Date.now,
  ) {}

  async pullRequest(target: ForgeTarget, number: number): Promise<PullRequestState> {
    const [owner, name] = target.remote.repoPath.split('/');
    const base = target.remote.apiBaseUrl;
    // GitHub Enterprise has REST under /api/v3 and GraphQL under /api/graphql.
    const url = `${base.replace(/\/v3$/, '')}/graphql`;
    const res = await this.send(target, url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ query: PULL_REQUEST_QUERY, variables: { owner, name, number } }),
    });
    const answer = await readJson<{
      data?: { repository?: { pullRequest?: RawPullRequest | null } | null } | null;
      errors?: { type?: string; message?: string }[];
    }>(res);
    if (answer.errors?.some((e) => e.type === 'RATE_LIMITED'))
      throw new RateLimitError(this.now() + 60 * 60_000, '');
    const pr = answer.data?.repository?.pullRequest;
    if (!pr) {
      const why = answer.errors?.[0]?.message ?? 'no such pull request';
      throw new HttpError(502, 'forge_error', `GitHub did not return the pull request: ${why.slice(0, 300)}`);
    }

    const found: { raw: RawComment; path: string | null; line: number | null }[] = [];
    for (const review of pr.reviews?.nodes ?? []) {
      // An approval asks for nothing, and a pending review is not sent yet.
      if (review.state === 'CHANGES_REQUESTED' || review.state === 'COMMENTED')
        found.push({ raw: review, path: null, line: null });
    }
    for (const thread of pr.reviewThreads?.nodes ?? []) {
      if (thread.isResolved) continue;
      for (const raw of thread.comments.nodes) {
        if (raw.state !== 'PENDING') found.push({ raw, path: thread.path, line: thread.line });
      }
    }
    const comments: PrFeedbackItem[] = [];
    let leftOut = 0;
    for (const { raw, path, line } of found) {
      const text = clipStart(clean(raw.body));
      if (!text) continue;
      if (!raw.author || !(await this.mayWrite(target, raw.author))) {
        leftOut += 1;
        continue;
      }
      comments.push({
        key: `comment:${raw.id}:${digest(raw.body)}`,
        kind: 'comment',
        title: null,
        author: raw.author.login,
        path,
        line,
        text,
        url: webUrl(raw.url),
      });
    }
    return {
      open: pr.state === 'OPEN',
      headSha: pr.headRefOid,
      headBranch: pr.isCrossRepository ? '' : pr.headRefName,
      comments,
      leftOut,
    };
  }

  /** How the checks of a commit stand, all of them; what they say is not read. */
  async status(target: ForgeTarget, sha: string): Promise<ForgeCiStatus> {
    const statuses = (await this.statuses(target, sha)) ?? [];
    const runs = await this.checkRuns(target, sha);
    const all = [...statuses, ...(runs ?? (await this.workflowRuns(target, sha)) ?? [])];
    if (all.some((c) => c.failed)) return 'failure';
    if (all.some((c) => c.pending)) return 'pending';
    return all.length > 0 ? 'success' : 'unknown';
  }

  /**
   * The failed checks of a commit, with the end of the log of those whose workflow runs on the code.
   * A workflow that a comment starts can print that comment, and other apps can quote one: words of
   * someone without write access. The first are left out, the others come without their text.
   */
  async checks(target: ForgeTarget, sha: string): Promise<CheckState> {
    const statuses = await this.statuses(target, sha);
    const checkRuns = await this.checkRuns(target, sha);
    const workflowRuns = await this.workflowRuns(target, sha);
    const others = [...(statuses ?? []), ...(checkRuns ?? []).filter((c) => !c.byActions)];
    const byActions = (checkRuns ?? []).filter((c) => c.byActions);
    const ofCode = (workflowRuns ?? []).filter((r) => r.ofCode);

    const failed: PrFeedbackItem[] = [];
    const add = (name: string, url: string | null, text = '') =>
      failed.push({
        key: `check:${sha}:${digest(name)}`,
        kind: 'check',
        title: clean(name).replace(/\n/g, ' ').slice(0, 200),
        author: null,
        path: null,
        line: null,
        text,
        url,
      });
    for (const check of others) if (check.failed) add(check.name, check.url);
    const jobIds = new Set<number>();
    let logs = LOGS_PER_READ;
    for (const run of ofCode) {
      if (!run.failed) continue;
      const jobs = await this.failedJobs(target, run.id);
      if (jobs.length === 0) add(run.name, run.url);
      for (const job of jobs) {
        jobIds.add(job.id);
        logs -= 1;
        const text = logs >= 0 ? await this.jobLog(target, job.id) : '';
        add(`${run.name} / ${job.name}`, webUrl(job.html_url), text);
      }
    }
    // The check run of a job has the job's id. One without a job was made by a workflow, any of them.
    const leftOut =
      workflowRuns === null
        ? 0
        : checkRuns === null
          ? workflowRuns.filter((r) => r.failed && !r.ofCode).length
          : byActions.filter((c) => c.failed && !jobIds.has(c.id)).length;
    return {
      failed,
      leftOut,
      pending: [...others, ...ofCode].some((c) => c.pending),
      unread: statuses === null || (workflowRuns === null && (checkRuns === null || byActions.length > 0)),
    };
  }

  /** What services outside GitHub report; null when the token may not read it. */
  private async statuses(target: ForgeTarget, sha: string): Promise<Check[] | null> {
    const data = await this.read<{
      statuses?: { context: string; state: string; target_url?: string | null }[];
    }>(target, `/commits/${sha}/status?per_page=100`);
    return (
      data &&
      (data.statuses ?? []).map((s) => ({
        name: s.context,
        failed: s.state === 'failure' || s.state === 'error',
        pending: s.state === 'pending',
        url: webUrl(s.target_url),
      }))
    );
  }

  /** Checks of GitHub Actions and of apps; null with a fine-grained token, which cannot read them. */
  private async checkRuns(target: ForgeTarget, sha: string): Promise<CheckRun[] | null> {
    const data = await this.read<{
      check_runs?: {
        id: number;
        name: string;
        status: string;
        conclusion: string | null;
        html_url?: string | null;
        app?: { slug?: string } | null;
      }[];
    }>(target, `/commits/${sha}/check-runs?per_page=100&filter=latest`);
    return (
      data &&
      (data.check_runs ?? []).map((c) => ({
        id: c.id,
        name: c.name,
        failed: FAILED.has(c.conclusion ?? ''),
        pending: c.status !== 'completed',
        url: webUrl(c.html_url),
        byActions: c.app?.slug === 'github-actions',
      }))
    );
  }

  /** The workflow runs of a commit, with what started each; null when the token may not read them. */
  private async workflowRuns(target: ForgeTarget, sha: string): Promise<WorkflowRun[] | null> {
    const data = await this.read<{
      workflow_runs?: {
        id: number;
        name?: string | null;
        event?: string;
        repository?: { full_name?: string } | null;
        head_repository?: { full_name?: string } | null;
        status: string;
        conclusion: string | null;
        html_url?: string;
      }[];
    }>(target, `/actions/runs?head_sha=${sha}&per_page=100`);
    return (
      data &&
      (data.workflow_runs ?? []).map((r) => ({
        id: r.id,
        name: r.name ?? 'GitHub Actions',
        // A fork's pull request can be at the same commit, with a title and text of anyone's.
        ofCode:
          CODE_EVENTS.has(r.event ?? '') &&
          Boolean(r.repository?.full_name) &&
          r.head_repository?.full_name === r.repository?.full_name,
        failed: FAILED.has(r.conclusion ?? ''),
        pending: r.status !== 'completed',
        url: webUrl(r.html_url),
      }))
    );
  }

  private async failedJobs(target: ForgeTarget, runId: number) {
    const data = await this.read<{
      jobs?: { id: number; name: string; conclusion: string | null; html_url?: string }[];
    }>(target, `/actions/runs/${runId}/jobs?filter=latest&per_page=100`);
    return (data?.jobs ?? []).filter((j) => FAILED.has(j.conclusion ?? ''));
  }

  /** The end of a job's log; empty when it cannot be read (expired, or not the token's to read). */
  private async jobLog(target: ForgeTarget, jobId: number): Promise<string> {
    const { apiBaseUrl, repoPath } = target.remote;
    const url = `${apiBaseUrl}/repos/${repoPath}/actions/jobs/${jobId}/logs`;
    const known = this.logs.get(url);
    if (known !== undefined) return known;
    try {
      const options = { redirect: 'manual' as const, signal: AbortSignal.timeout(30_000) };
      let res = await this.fetch(url, { ...options, headers: authHeaders('github', target.token) });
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

  /** Whether the person may push to the repository. An app has no such right that could be asked for. */
  private async mayWrite(
    target: ForgeTarget,
    author: { login: string; __typename: string },
  ): Promise<boolean> {
    if (author.__typename !== 'User') return false;
    const key = `${target.remote.apiBaseUrl}|${target.remote.repoPath}|${author.login}`.toLowerCase();
    const known = this.access.get(key);
    if (known && this.now() - known.at < ACCESS_TTL_MS) return known.write;
    const data = await this.read<{ permission?: string }>(
      target,
      `/collaborators/${encodeURIComponent(author.login)}/permission`,
    );
    const write = data?.permission === 'admin' || data?.permission === 'write';
    this.access.set(key, { write, at: this.now() });
    return write;
  }

  /** A read below the repository; null when it is not there or not the token's to read. */
  private async read<T>(target: ForgeTarget, path: string): Promise<T | null> {
    const { apiBaseUrl, repoPath } = target.remote;
    const res = await this.send(target, `${apiBaseUrl}/repos/${repoPath}${path}`, {}, [403, 404]);
    if (res.ok) return readJson<T>(res);
    await res.body?.cancel().catch(() => undefined);
    return null;
  }

  private async send(
    target: ForgeTarget,
    url: string,
    init: RequestInit,
    allowed: number[] = [],
  ): Promise<Response> {
    const res = await forgeFetch(this.fetch, url, {
      ...init,
      headers: { ...authHeaders('github', target.token), ...(init.headers as Record<string, string>) },
    });
    if (res.ok) return res;
    const retryAfter = Number(res.headers.get('retry-after') ?? 0);
    const limited =
      res.status === 429 ||
      (res.status === 403 && (retryAfter > 0 || res.headers.get('x-ratelimit-remaining') === '0'));
    if (limited) {
      const reset = Number(res.headers.get('x-ratelimit-reset') ?? 0) * 1000;
      throw new RateLimitError(
        retryAfter > 0 ? this.now() + retryAfter * 1000 : reset || this.now() + 60_000,
        '',
      );
    }
    if (allowed.includes(res.status)) return res;
    await res.body?.cancel().catch(() => undefined);
    throw new HttpError(502, 'forge_error', `GitHub did not return the pull request (${res.status})`);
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
