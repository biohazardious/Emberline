/**
 * Reads a pull request's feedback from Gitea or Forgejo; see pr-feedback-source.ts. The logs of their
 * Actions can be read with newer versions only; with others a failed check comes by its name.
 */
import { type FetchLike, type ForgeTarget, readJson } from './issues.js';
import {
  type CheckState,
  failedCheck,
  type FoundComment,
  LOGS_PER_READ,
  PrFeedbackSource,
  type PullRequestState,
} from './pr-feedback-source.js';

const CODE_EVENTS = new Set(['push', 'pull_request', 'pull_request_target', 'pull_request_sync']);
const MAY_WRITE = new Set(['owner', 'admin', 'write']);
/** Reviews whose comments are read, the newest ones: each takes a request. */
const REVIEWS_READ = 40;

interface User {
  login: string;
}
interface RawPullRequest {
  state: string;
  merged?: boolean;
  html_url: string;
  head: { label?: string; ref: string; sha: string; repo_id: number };
  base: { repo_id: number };
}
interface Review {
  id: number;
  body: string;
  state: string;
  dismissed?: boolean;
  comments_count?: number;
  html_url?: string;
  user: User | null;
}
interface ReviewComment {
  id: number;
  body: string;
  path: string;
  /** Newer Gitea only. */
  line?: number | null;
  position?: number;
  original_position?: number;
  html_url?: string;
  user: User | null;
  resolver?: User | null;
}
/** A run and a job of Actions: Gitea has the end in `conclusion`, Forgejo in `status`. */
interface ActionRun {
  id: number;
  event?: string;
  trigger_event?: string;
  status?: string;
  conclusion?: string | null;
  is_fork_pull_request?: boolean;
  repository?: { full_name?: string } | null;
  head_repository?: { full_name?: string } | null;
}
interface ActionJob {
  id: number;
  name: string;
  status?: string;
  conclusion?: string | null;
  html_url?: string;
}

const hasFailed = ({ status, conclusion }: Pick<ActionJob, 'status' | 'conclusion'>) =>
  (conclusion || status) === 'failure';

export class GiteaFeedbackReader extends PrFeedbackSource {
  constructor(fetch: FetchLike, now?: () => number) {
    super('gitea', fetch, now);
  }

  async pullRequest(target: ForgeTarget, number: number): Promise<PullRequestState> {
    const pr = await readJson<RawPullRequest>(
      await this.send(target, `${this.repoApi(target)}/pulls/${number}`),
    );
    const open = pr.state === 'open' && !pr.merged;
    const reviews = open
      ? ((await this.readAll<Review>(target, `/pulls/${number}/reviews`, {
          size: 50,
          max: 6,
          sizeName: 'limit',
        })) ?? [])
      : [];
    const found: FoundComment[] = [];
    const add = (user: User | null, comment: Omit<FoundComment, 'author' | 'mayWrite'>) =>
      found.push({
        ...comment,
        author: user?.login ?? '',
        mayWrite: async () => user !== null && this.mayWrite(target, user.login),
      });
    // An approval asks for nothing, and a pending review is not sent yet.
    const asking = reviews.filter(
      (r) => !r.dismissed && (r.state === 'REQUEST_CHANGES' || r.state === 'COMMENT'),
    );
    for (const review of asking.slice(-REVIEWS_READ)) {
      add(review.user, {
        id: `review-${review.id}`,
        body: review.body ?? '',
        path: null,
        line: null,
        url: review.html_url,
      });
      if (review.comments_count === 0) continue;
      const comments = await this.read<ReviewComment[]>(
        target,
        `/pulls/${number}/reviews/${review.id}/comments`,
      );
      for (const comment of comments ?? []) {
        if (comment.resolver) continue;
        add(comment.user, {
          id: comment.id,
          body: comment.body,
          path: comment.path,
          line: comment.line || comment.position || comment.original_position || null,
          url: comment.html_url,
        });
      }
    }
    return {
      open,
      headSha: pr.head.sha,
      // `ref` names another thing once the branch is deleted.
      headBranch: pr.head.repo_id === pr.base.repo_id ? pr.head.label || pr.head.ref : '',
      ...(await this.ofWriters(found)),
    };
  }

  async checks(target: ForgeTarget, { headSha: sha }: { headSha: string }): Promise<CheckState> {
    // Actions report here as well, as "workflow / job (event)" with a link to the job.
    const data = await this.read<{
      statuses?: { context: string; status: string; target_url?: string | null }[] | null;
    }>(target, `/commits/${sha}/status?limit=50`);
    const statuses = (data?.statuses ?? []).map(({ context, status, target_url }) => {
      const url = this.linkOf(target, target_url);
      const byActions = /\/actions\/runs\/\d+/.test(target_url ?? '');
      const event = /\((\w+)\)$/.exec(context)?.[1] ?? '';
      return { context, status, url, byActions, left: byActions && !CODE_EVENTS.has(event) };
    });
    const counted = statuses.filter((s) => !s.left);
    const bad = ({ status }: { status: string }) => status === 'failure' || status === 'error';
    const failedOnes = counted.filter(bad);
    const jobs = failedOnes.some((s) => s.byActions) ? await this.failedJobs(target, sha) : [];

    const failed: CheckState['failed'] = [];
    let logs = LOGS_PER_READ;
    for (const { context, url, byActions } of failedOnes) {
      const job = byActions ? jobOf(jobs, context, url) : undefined;
      const text = job && logs-- > 0 ? await this.log(target, `/actions/jobs/${job.id}/logs`) : '';
      failed.push(failedCheck(sha, context, url, text));
    }
    return {
      failed,
      leftOut: statuses.filter((s) => s.left && bad(s)).length,
      pending: counted.some(({ status }) => status === 'pending' || status === 'running'),
      unread: data === null,
    };
  }

  /** The failed jobs that ran on the code; none where the server cannot list them. */
  private async failedJobs(target: ForgeTarget, sha: string): Promise<(ActionJob & { event: string })[]> {
    const data = await this.read<{ workflow_runs?: ActionRun[] | null }>(
      target,
      `/actions/runs?head_sha=${sha}&limit=50`,
    );
    const found: (ActionJob & { event: string })[] = [];
    for (const run of data?.workflow_runs ?? []) {
      const event = run.trigger_event || run.event || '';
      // A fork's pull request can be at the same commit, with a title and text of anyone's.
      const fromFork =
        run.is_fork_pull_request ??
        (run.head_repository?.full_name !== undefined &&
          run.head_repository.full_name !== run.repository?.full_name);
      if (!CODE_EVENTS.has(event) || fromFork || !hasFailed(run)) continue;
      const answer = await this.read<ActionJob[] | { jobs?: ActionJob[] | null }>(
        target,
        `/actions/runs/${run.id}/jobs`,
      );
      const jobs = Array.isArray(answer) ? answer : (answer?.jobs ?? []);
      found.push(...jobs.filter(hasFailed).map((job) => ({ ...job, event })));
    }
    return found;
  }

  /** Links to its own pages come without the server. */
  private linkOf({ remote }: ForgeTarget, link: string | null | undefined): string | null {
    if (!link) return null;
    try {
      const url = new URL(link, remote.repoWebUrl);
      return url.protocol === 'https:' || url.protocol === 'http:' ? url.href : null;
    } catch {
      return null;
    }
  }

  private async mayWrite(target: ForgeTarget, login: string): Promise<boolean> {
    return this.writes(target, login, async () => {
      const data = await this.read<{ permission?: string }>(
        target,
        `/collaborators/${encodeURIComponent(login)}/permission`,
      );
      return MAY_WRITE.has(data?.permission ?? '');
    });
  }
}

const pathOf = (url: string | null | undefined): string | null =>
  url && URL.canParse(url) ? new URL(url).pathname.replace(/\/$/, '') : null;

/** The job a status speaks of: by its link, or by its name where only one is called so. */
function jobOf<T extends ActionJob & { event: string }>(
  jobs: readonly T[],
  context: string,
  url: string | null,
): T | undefined {
  const byLink = jobs.find((job) => job.html_url && pathOf(job.html_url) === pathOf(url));
  if (byLink) return byLink;
  const named = jobs.filter((job) => context.endsWith(` / ${job.name} (${job.event})`));
  return named.length === 1 ? named[0] : undefined;
}
