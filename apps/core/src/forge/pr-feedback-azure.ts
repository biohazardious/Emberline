/**
 * Reads a pull request's feedback from Azure DevOps; see pr-feedback-source.ts. Its builds run on the
 * merge of the pull request (`refs/pull/<number>/merge`), and other services report on the pull request.
 */
import type { PrFeedbackItem } from '@emberline/protocol';
import { API_VERSIONS, repositoryApi, tooOldFor } from './azure.js';
import { authHeaders, type FetchLike, type ForgeTarget, readJson } from './issues.js';
import {
  type CheckState,
  clean,
  failedCheck,
  type FoundComment,
  LOGS_PER_READ,
  PrFeedbackSource,
  type PullRequestState,
  webUrl,
} from './pr-feedback-source.js';

/** Threads that still ask for something; one made over the API may have no status of its own. */
const OPEN_THREAD = new Set(['active', 'pending', 'unknown']);
const BUILDS_READ = 50;

interface Position {
  line?: number;
}
interface Thread {
  id: number;
  status?: string;
  isDeleted?: boolean;
  threadContext?: {
    filePath?: string;
    rightFileStart?: Position | null;
    leftFileStart?: Position | null;
  } | null;
  comments?: ThreadComment[];
}
interface ThreadComment {
  id: number;
  content?: string;
  commentType?: string;
  isDeleted?: boolean;
  author?: { id?: string; displayName?: string } | null;
}
interface RawPullRequest {
  status: string;
  sourceRefName: string;
  forkSource?: unknown;
  lastMergeSourceCommit?: { commitId?: string } | null;
  lastMergeCommit?: { commitId?: string } | null;
}
interface Build {
  id: number;
  status?: string;
  result?: string;
  sourceVersion?: string;
  triggerInfo?: Record<string, string> | null;
  definition?: { id?: number; name?: string } | null;
}
interface TimelineRecord {
  type?: string;
  name?: string;
  result?: string | null;
  finishTime?: string | null;
  log?: { id?: number } | null;
  issues?: { type?: string; message?: string }[] | null;
}
interface Status {
  state?: string;
  iterationId?: number | null;
  targetUrl?: string | null;
  context?: { name?: string; genre?: string | null } | null;
}

export class AzureFeedbackReader extends PrFeedbackSource {
  constructor(
    private readonly azure: FetchLike,
    now?: () => number,
  ) {
    super('azure', azure, now);
  }

  async pullRequest(target: ForgeTarget, number: number): Promise<PullRequestState> {
    const { api } = await repositoryApi(this.azure, target);
    const pr = await this.ask<RawPullRequest>(target, `${api}/pullRequests/${number}`);
    if (!pr) throw this.notReturned('404');
    const open = pr.status === 'active';
    const threads = open
      ? await this.ask<{ value?: Thread[] }>(target, `${api}/pullRequests/${number}/threads`)
      : null;
    const found: FoundComment[] = [];
    for (const thread of threads?.value ?? []) {
      if (thread.isDeleted || !OPEN_THREAD.has(thread.status ?? 'unknown')) continue;
      const at = thread.threadContext;
      for (const comment of thread.comments ?? []) {
        // Its own notes: a vote, a new push, somebody added as a reviewer.
        if (comment.isDeleted || comment.commentType === 'system') continue;
        const who = comment.author?.id ?? '';
        found.push({
          // A comment's number counts within its thread.
          id: `${thread.id}-${comment.id}`,
          body: comment.content ?? '',
          author: comment.author?.displayName ?? '',
          mayWrite: async () => who !== '' && this.mayWrite(target, api, who),
          path: at?.filePath?.replace(/^\//, '') ?? null,
          line: at?.rightFileStart?.line ?? at?.leftFileStart?.line ?? null,
          url: `${target.remote.repoWebUrl}/pullrequest/${number}?discussionId=${thread.id}`,
        });
      }
    }
    return {
      open,
      headSha: pr.lastMergeSourceCommit?.commitId ?? '',
      headBranch: pr.forkSource ? '' : pr.sourceRefName.replace(/^refs\/heads\//, ''),
      ...(await this.ofWriters(found)),
    };
  }

  async checks(
    target: ForgeTarget,
    { number, headSha: sha }: { number: number; headSha: string },
  ): Promise<CheckState> {
    const { project, api } = await repositoryApi(this.azure, target);
    const branch = encodeURIComponent(`refs/pull/${number}/merge`);
    const [pr, data] = await Promise.all([
      this.ask<RawPullRequest>(target, `${api}/pullRequests/${number}`),
      this.ask<{ value?: Build[] }>(
        target,
        `${project}/_apis/build/builds?branchName=${branch}&queryOrder=queueTimeDescending&$top=${BUILDS_READ}`,
      ),
    ]);
    const merge = pr?.lastMergeCommit?.commitId;
    const failed: PrFeedbackItem[] = [];
    let pending = false;
    let logs = LOGS_PER_READ;
    const seen = new Set<unknown>();
    for (const build of data?.value ?? []) {
      // Older servers do not say which commit the pull request was at, only the merge that was built.
      const built = build.triggerInfo?.['pr.sourceSha'];
      if (built ? built !== sha : build.sourceVersion !== merge) continue;
      // A build that was started again takes the place of the one before.
      const definition = build.definition?.id ?? build.id;
      if (seen.has(definition)) continue;
      seen.add(definition);
      if (build.status !== 'completed') pending = true;
      else if (build.result === 'failed') {
        const builds = `${project}/_apis/build/builds/${build.id}`;
        failed.push(
          failedCheck(
            sha,
            build.definition?.name || `Build ${build.id}`,
            webUrl(`${project}/_build/results?buildId=${build.id}`),
            logs-- > 0 ? await this.whyFailed(target, builds) : '',
          ),
        );
      }
    }
    for (const status of await this.statuses(target, `${api}/pullRequests/${number}`)) {
      if (status.state === 'pending') pending = true;
      if (status.state !== 'failed' && status.state !== 'error') continue;
      const name = [status.context?.genre, status.context?.name].filter(Boolean).join('/');
      failed.push(failedCheck(sha, name, webUrl(status.targetUrl)));
    }
    return { failed, leftOut: 0, pending, unread: data === null };
  }

  /** The end of the log of the step that failed last, or what the build says when no step ran. */
  private async whyFailed(target: ForgeTarget, build: string): Promise<string> {
    const timeline = await this.ask<{ records?: TimelineRecord[] | null }>(target, `${build}/timeline`);
    const bad = (timeline?.records ?? [])
      .filter((r) => r.result === 'failed')
      .sort((a, b) => (a.finishTime ?? '').localeCompare(b.finishTime ?? ''));
    const step = bad.findLast((r) => r.type === 'Task' && r.log?.id !== undefined);
    const log = step
      ? await this.logAt(target, `${build}/logs/${step.log!.id}?api-version=${API_VERSIONS.at(-1)}`, {
          ...authHeaders('azure', target.token),
          Accept: 'text/plain',
        })
      : '';
    if (log) return step?.name ? `${clean(step.name)}\n${log}` : log;
    const said = bad.flatMap((r) => r.issues ?? []).filter((issue) => issue.type === 'error');
    return clean([...new Set(said.map((issue) => issue.message ?? ''))].join('\n'));
  }

  /** What other services say about the newest push, the last word of each. */
  private async statuses(target: ForgeTarget, pr: string): Promise<Status[]> {
    const all = (await this.ask<{ value?: Status[] }>(target, `${pr}/statuses`))?.value ?? [];
    if (all.length === 0) return [];
    const pushes = await this.ask<{ value?: { id?: number }[] }>(target, `${pr}/iterations`);
    const newest = Math.max(0, ...(pushes?.value ?? []).map((push) => push.id ?? 0));
    const last = new Map<string, Status>();
    for (const status of all) {
      if (status.iterationId && status.iterationId < newest) continue;
      last.set(`${status.context?.genre ?? ''}/${status.context?.name ?? ''}`, status);
    }
    return [...last.values()];
  }

  /**
   * Azure DevOps lets people comment who may only read, and tells nobody else's rights. Whoever has
   * pushed to the repository may write, and so may the person whose token this is.
   */
  private mayWrite(target: ForgeTarget, api: string, who: string): Promise<boolean> {
    return this.writes(target, who, async () => {
      const pushes = await this.ask<{ value?: unknown[] }>(
        target,
        `${api}/pushes?searchCriteria.pusherId=${encodeURIComponent(who)}&$top=1`,
      );
      if (pushes?.value?.length) return true;
      const res = await this.send(
        target,
        `${target.remote.apiBaseUrl}/_apis/connectionData`,
        {},
        [401, 403, 404],
      );
      const me = res.ok ? await readJson<{ authenticatedUser?: { id?: string } }>(res) : null;
      return me?.authenticatedUser?.id === who;
    });
  }

  /** A read; null when it is not there or not the token's to read. */
  private async ask<T>(target: ForgeTarget, url: string): Promise<T | null> {
    for (const [i, version] of API_VERSIONS.entries()) {
      const at = `${url}${url.includes('?') ? '&' : '?'}api-version=${version}`;
      const res = await this.send(target, at, {}, [400, 401, 403, 404]);
      if (res.ok) return readJson<T>(res);
      if (i < API_VERSIONS.length - 1 && (await tooOldFor(res))) continue;
      await res.body?.cancel().catch(() => undefined);
      if (res.status === 400) throw this.notReturned('400');
      return null;
    }
    return null;
  }
}
