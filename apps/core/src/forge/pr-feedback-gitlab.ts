/** Reads a merge request's feedback from GitLab; see pr-feedback-source.ts. */
import { type FetchLike, type ForgeTarget, readJson } from './issues.js';
import {
  type CheckState,
  failedCheck,
  type FoundComment,
  LOGS_PER_READ,
  PrFeedbackSource,
  type PullRequestState,
  webUrl,
} from './pr-feedback-source.js';

/** From here on a member may push: Developer. */
const DEVELOPER = 30;
/** Pipelines that run on the code. Others may be given words of anyone, as a chat command or a trigger is. */
const CODE_SOURCES = new Set(['push', 'merge_request_event', 'web', 'parent_pipeline']);
/** Not in it: `manual` and `scheduled`, which can wait for a person or for days. */
const PENDING = new Set(['created', 'waiting_for_resource', 'preparing', 'pending', 'running']);
/** Accounts of access tokens: programs, whose words can be anyone's. */
const TOKEN_ACCOUNT = /^(project|group)_\d+_bot/;

interface Pipeline {
  id: number;
  sha: string;
  ref: string;
  status: string;
  source?: string;
  web_url?: string;
  yaml_errors?: string | null;
}

interface MergeRequest {
  state: string;
  sha: string;
  source_branch: string;
  source_project_id: number;
  target_project_id: number;
  web_url: string;
  head_pipeline?: Pipeline | null;
}

interface Discussion {
  notes: {
    id: number;
    body: string;
    system: boolean;
    resolvable?: boolean;
    resolved?: boolean;
    author: { id: number; username: string; bot?: boolean };
    position?: {
      new_path?: string | null;
      old_path?: string | null;
      new_line?: number | null;
      old_line?: number | null;
    } | null;
  }[];
}

export class GitlabFeedbackReader extends PrFeedbackSource {
  constructor(fetch: FetchLike, now?: () => number) {
    super('gitlab', fetch, now);
  }

  protected override repoApi({ remote }: ForgeTarget): string {
    return `${remote.apiBaseUrl}/projects/${encodeURIComponent(remote.repoPath)}`;
  }

  private async mergeRequest(target: ForgeTarget, number: number): Promise<MergeRequest> {
    return readJson(await this.send(target, `${this.repoApi(target)}/merge_requests/${number}`));
  }

  async pullRequest(target: ForgeTarget, number: number): Promise<PullRequestState> {
    const mr = await this.mergeRequest(target, number);
    const open = mr.state === 'opened';
    const discussions = open
      ? ((await this.readAll<Discussion>(target, `/merge_requests/${number}/discussions`, {
          size: 100,
          max: 5,
          sizeName: 'per_page',
        })) ?? [])
      : [];
    const found = discussions.flatMap(({ notes }) =>
      notes
        // What GitLab writes itself, such as "approved this merge request", asks for nothing.
        .filter((note) => !note.system && !(note.resolvable && note.resolved))
        .map((note): FoundComment => ({
          id: note.id,
          body: note.body,
          author: note.author.username,
          mayWrite: () => this.mayWrite(target, note.author),
          path: note.position?.new_path ?? note.position?.old_path ?? null,
          line: note.position?.new_line ?? note.position?.old_line ?? null,
          url: `${mr.web_url}#note_${note.id}`,
        })),
    );
    return {
      open,
      headSha: mr.sha,
      headBranch: mr.source_project_id === mr.target_project_id ? mr.source_branch : '',
      ...(await this.ofWriters(found)),
    };
  }

  async checks(target: ForgeTarget, pr: { number: number; headSha: string }): Promise<CheckState> {
    const statuses = await this.read<
      { name: string; status: string; target_url?: string | null; allow_failure?: boolean }[]
    >(target, `/repository/commits/${pr.headSha}/statuses?per_page=100`);
    // Jobs are among them, those of other pipelines too: only the newest pipeline counts for those.
    const others = (statuses ?? []).filter(
      (s) => !s.allow_failure && !/\/-\/(jobs|pipelines)\/\d+/.test(s.target_url ?? ''),
    );
    const { head_pipeline: newest } = await this.mergeRequest(target, pr.number);
    // One of an older commit says nothing. One that runs on the merged result has a commit of its own.
    const pipeline =
      newest && (newest.sha === pr.headSha || /^refs\/merge-requests\/\d+\/(merge|train)$/.test(newest.ref))
        ? newest
        : null;
    const ofCode = pipeline !== null && CODE_SOURCES.has(pipeline.source ?? '');
    const jobs = ofCode
      ? await this.read<
          { id: number; name: string; status: string; allow_failure?: boolean; web_url?: string }[]
        >(target, `/pipelines/${pipeline.id}/jobs?per_page=100`)
      : [];

    const failed = others
      .filter((s) => s.status === 'failed')
      .map((s) => failedCheck(pr.headSha, s.name, webUrl(s.target_url)));
    const failedJobs = (jobs ?? []).filter((job) => job.status === 'failed' && !job.allow_failure);
    for (const [i, job] of failedJobs.entries()) {
      const text = i < LOGS_PER_READ ? await this.log(target, `/jobs/${job.id}/trace`) : '';
      failed.push(failedCheck(pipeline!.sha, job.name, webUrl(job.web_url), text));
    }
    const pipelineFailed = pipeline?.status === 'failed';
    // Without a job that failed: the file that describes the pipeline is wrong, or a pipeline below it failed.
    if (pipelineFailed && ofCode && jobs !== null && failedJobs.length === 0)
      failed.push(
        failedCheck(pipeline.sha, 'Pipeline', webUrl(pipeline.web_url), pipeline.yaml_errors ?? ''),
      );
    return {
      failed,
      leftOut: pipelineFailed && !ofCode ? 1 : 0,
      pending: others.some((s) => PENDING.has(s.status)) || (ofCode && PENDING.has(pipeline.status)),
      unread: statuses === null || jobs === null,
    };
  }

  private async mayWrite(
    target: ForgeTarget,
    author: Discussion['notes'][number]['author'],
  ): Promise<boolean> {
    if (author.bot || TOKEN_ACCOUNT.test(author.username)) return false;
    return this.writes(target, String(author.id), async () => {
      const member = await this.read<{ access_level?: number; state?: string }>(
        target,
        `/members/all/${author.id}`,
      );
      return member?.state === 'active' && (member.access_level ?? 0) >= DEVELOPER;
    });
  }
}
