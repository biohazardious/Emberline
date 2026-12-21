/**
 * Roll back: the working branch, checked out in the main workspace, goes back to one of its earlier
 * commits. What that takes off the branch is shown first and kept under `refs/emberline/backup/`.
 */
import { type GitRollbackPreview, type GitRollbackResult, RollbackBody } from '@emberline/protocol';
import { eq } from 'drizzle-orm';
import type { Db } from '../db/index.js';
import { projects } from '../db/schema.js';
import { readRepositorySettings } from '../db/project-settings.js';
import { badRequest, conflict, notFound } from '../errors.js';
import { withMainWorkspaceLock } from '../factory/merge.js';
import {
  isAncestorCommit,
  mainBranchState,
  realGit,
  resetKeep,
  unlessRunnerUnavailable,
} from '../repository/git.js';
import { blockingRuns, gitMessage, liveRunsOf, refTip } from './branches.js';
import { keepBackup, type SyncDeps, workspaceDirty } from './sync.js';

/** The preview names this many of the commits that go; the count is of all of them. */
const NAMED = 20;

interface Plan {
  path: string;
  branch: string;
  head: string;
  target: string;
}

function projectPath(db: Db, projectId: string): string {
  const row = db.select().from(projects).where(eq(projects.id, projectId)).get();
  if (!row) throw notFound('no such project');
  return row.path;
}

/** The branch and the commit it would go back to: only one the branch itself has, and not its newest. */
async function plan(db: Db, projectId: string, raw: unknown): Promise<Plan> {
  const body = RollbackBody.safeParse(raw ?? {});
  if (!body.success) throw badRequest('Name the commit to roll back to by its full id.');
  const path = projectPath(db, projectId);
  const { branch } = await mainBranchState(path);
  const head = branch && (await refTip(path, `refs/heads/${branch}`));
  if (!branch || !head)
    throw conflict(
      'The main workspace has no branch checked out, so there is nothing to roll back.',
      'no_branch',
    );
  const target = await refTip(path, body.data.sha);
  if (!target || !(await isAncestorCommit(path, target, head)))
    throw conflict(`${body.data.sha.slice(0, 8)} is not a commit of ${branch}.`, 'not_on_branch');
  if (target === head) throw conflict(`${branch} is at this commit already.`, 'already_there');
  return { path, branch, head, target };
}

/** What a roll back takes off the branch, and what would bring it back. */
export function previewRollback(db: Db, projectId: string, raw: unknown): Promise<GitRollbackPreview> {
  return withMainWorkspaceLock(projectPath(db, projectId), () => describe(db, projectId, raw));
}

async function describe(db: Db, projectId: string, raw: unknown): Promise<GitRollbackPreview> {
  const { path, branch, head, target } = await plan(db, projectId, raw);
  const range = [`${target}..${head}`, '--'];
  const count = Number((await realGit(['rev-list', '--count', ...range], path)).stdout.trim());
  const log = await realGit(
    ['log', '-n', String(NAMED), '--no-show-signature', '--format=%h%x00%s', ...range],
    path,
  );
  const origin = await refTip(path, `refs/remotes/origin/${branch}`);
  return {
    branch,
    head,
    count,
    commits: log.stdout
      .split('\n')
      .filter(Boolean)
      .map((line) => {
        const [shortSha = '', subject = ''] = line.split('\0');
        return { shortSha, subject };
      }),
    dirty: await workspaceDirty(path),
    onOrigin: origin !== null && !(await isAncestorCommit(path, origin, target)),
    autoPull: readRepositorySettings(db, projectId).autoPull,
    runs: blockingRuns(await liveRunsOf(db, projectId)),
  };
}

/** Rolls back, under the merge lock and only when the branch is still where the person saw it. */
export async function rollback(
  deps: Pick<SyncDeps, 'db' | 'heals' | 'releases'>,
  projectId: string,
  raw: unknown,
): Promise<GitRollbackResult> {
  const seen = RollbackBody.safeParse(raw ?? {}).data?.head;
  if (deps.heals.running(projectId))
    throw conflict('A pull is checking a merge right now; roll back once it has finished.', 'pull_running');
  const guard = () => deps.releases?.guard(projectId, 'nothing was rolled back');
  await guard();
  return withMainWorkspaceLock(projectPath(deps.db, projectId), async () => {
    await guard();
    const { path, branch, head, target } = await plan(deps.db, projectId, raw);
    if (seen !== undefined && seen !== head)
      throw conflict(
        `${branch} has new commits since you looked. Check what would go, then try again.`,
        'moved',
      );
    if (await workspaceDirty(path))
      throw conflict(
        'The main workspace has uncommitted changes. Commit or discard them, then roll back.',
        'workspace_dirty',
      );
    const backup = await keepBackup(path, branch, head, 'roll back');
    // `--keep`, not `--hard`: an edit made since the check above, or an untracked file in the way,
    // stops it instead of being lost.
    const refused = await resetKeep(path, target).then(
      () => null,
      (error: unknown) => {
        unlessRunnerUnavailable(null)(error);
        return gitMessage(error);
      },
    );
    if (refused !== null)
      throw conflict(
        `${branch} stayed as it was, because of changes in the main workspace. (${refused})`,
        'workspace_dirty',
      );
    return { branch, sha: target, backup: backup.replace('refs/emberline/backup/', '') };
  });
}
