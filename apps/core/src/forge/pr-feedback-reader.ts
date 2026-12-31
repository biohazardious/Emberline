/** Reads a pull request's feedback from GitHub; see pr-feedback-source.ts. */
import type { ForgeCiStatus } from '@emberline/protocol';
import { type FetchLike, type ForgeTarget, RateLimitError, readJson } from './issues.js';
import {
  type CheckState,
  failedCheck,
  type FoundComment,
  LOGS_PER_READ,
  PrFeedbackSource,
  type PullRequestState,
  webUrl,
} from './pr-feedback-source.js';

const FAILED = new Set(['failure', 'timed_out', 'startup_failure']);
/**
 * What starts a workflow that runs on the code. Every other event is left out, a new one too: a
 * comment or a review anyone can write, and those that pass on what another workflow was given.
 */
const CODE_EVENTS = new Set(['push', 'pull_request', 'pull_request_target', 'merge_group']);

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

export class PrFeedbackReader extends PrFeedbackSource {
  constructor(fetch: FetchLike, now?: () => number) {
    super('github', fetch, now);
  }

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
      throw this.notReturned(answer.errors?.[0]?.message ?? 'no such pull request');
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
    const { comments, leftOut } = await this.ofWriters(
      found.map(({ raw, path, line }): FoundComment => ({
        id: raw.id,
        body: raw.body,
        author: raw.author?.login ?? '',
        mayWrite: async () => raw.author !== null && this.mayWrite(target, raw.author),
        path,
        line,
        url: raw.url,
      })),
    );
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

  async checks(target: ForgeTarget, { headSha: sha }: { headSha: string }): Promise<CheckState> {
    const statuses = await this.statuses(target, sha);
    const checkRuns = await this.checkRuns(target, sha);
    const workflowRuns = await this.workflowRuns(target, sha);
    const others = [...(statuses ?? []), ...(checkRuns ?? []).filter((c) => !c.byActions)];
    const byActions = (checkRuns ?? []).filter((c) => c.byActions);
    const ofCode = (workflowRuns ?? []).filter((r) => r.ofCode);

    const failed: CheckState['failed'] = [];
    const add = (name: string, url: string | null, text = '') =>
      failed.push(failedCheck(sha, name, url, text));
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
        const text = logs >= 0 ? await this.log(target, `/actions/jobs/${job.id}/logs`) : '';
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

  /** Whether the person may push to the repository. An app has no such right that could be asked for. */
  private async mayWrite(
    target: ForgeTarget,
    author: { login: string; __typename: string },
  ): Promise<boolean> {
    if (author.__typename !== 'User') return false;
    return this.writes(target, author.login, async () => {
      const data = await this.read<{ permission?: string }>(
        target,
        `/collaborators/${encodeURIComponent(author.login)}/permission`,
      );
      return data?.permission === 'admin' || data?.permission === 'write';
    });
  }
}
