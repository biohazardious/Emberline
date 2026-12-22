/**
 * Undo one merge: a run's work is taken out of the working branch with a new commit, and everything
 * merged after it stays (Roll back moves the whole branch instead). Bringing the merge back reverses
 * that commit the same way. The result is worked out on git's objects first, so work that conflicts
 * with later changes is named without the main workspace being touched.
 */
import {
  type MergeUndoAction,
  type RunMergeUndo,
  RunMergeUndoBody,
  type RunMergeUndoResult,
  TICKET_BODY_MAX,
} from '@emberline/protocol';
import { and, desc, eq } from 'drizzle-orm';
import { CommandFailedError } from '../command-exec.js';
import { projects, runEvents } from '../db/schema.js';
import { badRequest, conflict, notFound } from '../errors.js';
import { commitIdentityFor, gitIdentityArgs } from '../factory/commit-identity.js';
import { recordMergeCommit, withMainWorkspaceLock } from '../factory/merge.js';
import { execGitFile } from '../git-exec.js';
import { mainBranchState, realGit, unlessRunnerUnavailable } from '../repository/git.js';
import type { RunService } from '../runs/service.js';
import { ACTIVE_RUN_STATES } from '../tickets/columns.js';
import type { TicketService } from '../tickets/service.js';
import { gitMessage, refTip } from './branches.js';
import { mergeLine } from './merge-line.js';
import { type SyncDeps, workspaceDirty } from './sync.js';

export interface MergeUndoDeps extends Pick<SyncDeps, 'db' | 'heals' | 'releases'> {
  runs: Pick<RunService, 'getRun' | 'note' | 'resolve' | 'latestRunForTicket'>;
  tickets: Pick<TicketService, 'find' | 'update' | 'create' | 'madeReady'>;
}

/** The preview and the ticket name this many files; the count is of all of them. */
const FILES_NAMED = 20;

interface Plan {
  projectId: string;
  path: string;
  branch: string;
  head: string;
  action: MergeUndoAction;
  /** The commits to reverse, newest first. */
  commits: { oid: string; shortSha: string; subject: string; merge: boolean }[];
}

function projectOf(deps: MergeUndoDeps, runId: string): { id: string; path: string } {
  const run = deps.runs.getRun(runId);
  const row = deps.db.select().from(projects).where(eq(projects.id, run.projectId)).get();
  if (!row) throw notFound('no such project');
  return { id: row.id, path: row.path };
}

async function plan(deps: MergeUndoDeps, runId: string): Promise<Plan> {
  const project = projectOf(deps, runId);
  // Its next merge would be refused behind the agent's back.
  if (ACTIVE_RUN_STATES.has(deps.runs.getRun(runId).state))
    throw conflict('The agent has not finished. Wait for it, or stop it first.', 'run_unfinished');
  const { branch } = await mainBranchState(project.path);
  if (!branch) throw conflict('The main workspace has no branch checked out.', 'no_branch');
  const line = await mergeLine(deps.db, project.path, runId);
  if (!line?.action) throw conflict(`${branch} does not have a merge of this run.`, 'not_merged');
  const commits = await Promise.all(
    line.commits.map(async (oid) => {
      const out = await realGit(
        ['log', '-1', '--no-show-signature', '--format=%h%x00%P%x00%s', oid, '--'],
        project.path,
      );
      const [shortSha = '', parents = '', subject = ''] = out.stdout.trim().split('\0');
      return { oid, shortSha, subject, merge: parents.includes(' ') };
    }),
  );
  return { projectId: project.id, path: project.path, branch, head: line.head, action: line.action, commits };
}

/** The branch's files without the plan's commits, as a tree, or the files where later work is in the way. */
async function reversed(
  { path, head, commits }: Plan,
  identity: string[],
): Promise<{ tree: string; conflicts: string[] }> {
  const commitTree = async (tree: string, parent: string) =>
    (
      await realGit([...identity, 'commit-tree', tree, '-p', parent, '-m', 'Emberline undo'], path)
    ).stdout.trim();
  let ours = head;
  let tree = '';
  for (const [i, { oid }] of commits.entries()) {
    // A commit on top of `oid` that puts back what was there before it. Merged into the branch, which
    // has `oid`, it reverses exactly that commit (what `git revert` does, without a checkout).
    const before = (await realGit(['rev-parse', '--verify', `${oid}^1^{tree}`], path)).stdout.trim();
    const inverse = await commitTree(before, oid);
    const out = await realGit(
      ['merge-tree', '--write-tree', '--name-only', '--no-messages', '-z', ours, inverse],
      path,
    ).then(
      (r) => ({ stdout: r.stdout, clean: true }),
      (error: unknown) => {
        // Exit 1 is "conflicts": the tree, then each conflicted path. Anything else is a real failure.
        if (error instanceof CommandFailedError && error.code === 1)
          return { stdout: error.stdout, clean: false };
        throw error;
      },
    );
    const [written = '', ...files] = out.stdout.split('\0');
    if (!out.clean) return { tree: '', conflicts: [...new Set(files.filter(Boolean))].sort() };
    tree = written.trim();
    if (i < commits.length - 1) ours = await commitTree(tree, ours);
  }
  return { tree, conflicts: [] };
}

/** The refusal when the branch already is what this would make it (the work was changed back by hand). */
const nothingLeft = ({ action, branch }: Plan) =>
  action === 'undo'
    ? conflict(`Nothing of this work is left in ${branch}, so there is nothing to undo.`, 'nothing_left')
    : conflict(`${branch} has this work again already, so there is nothing to bring back.`, 'nothing_left');

const changedFiles = async (path: string, from: string, to: string) =>
  (await realGit(['diff', '--name-only', '--no-renames', '-z', from, to, '--'], path)).stdout
    .split('\0')
    .filter(Boolean);

/**
 * The run's ticket as it moves with this: a finished one goes back to Backlog, and one that was sent
 * there returns to Done. Only the ticket's newest run speaks for it.
 */
function ticketMove(deps: MergeUndoDeps, runId: string, action: MergeUndoAction) {
  const { ticketId } = deps.runs.getRun(runId);
  const ticket = ticketId ? deps.tickets.find(ticketId) : undefined;
  if (!ticket || deps.runs.latestRunForTicket(ticket.id)?.id !== runId) return null;
  if (action === 'undo')
    return ticket.status === 'done' || ticket.status === 'review' ? { ticket, to: 'backlog' as const } : null;
  return ticket.status === 'backlog' || ticket.status === 'ready' ? { ticket, to: 'done' as const } : null;
}

/** The ticket made earlier for these conflicts, while it is open. */
function openConflictTicket(deps: MergeUndoDeps, runId: string, action: MergeUndoAction): string | null {
  const note = deps.db
    .select({ payload: runEvents.payload })
    .from(runEvents)
    .where(and(eq(runEvents.runId, runId), eq(runEvents.type, 'merge_undo_ticket')))
    .orderBy(desc(runEvents.id))
    .limit(1)
    .get();
  const made = (note?.payload ?? {}) as { ticketId?: unknown; action?: unknown };
  if (typeof made.ticketId !== 'string' || made.action !== action) return null;
  const ticket = deps.tickets.find(made.ticketId);
  return ticket && ticket.status !== 'done' ? ticket.id : null;
}

export function previewMergeUndo(deps: MergeUndoDeps, runId: string): Promise<RunMergeUndo> {
  const project = projectOf(deps, runId);
  return withMainWorkspaceLock(project.path, async () => {
    const p = await plan(deps, runId);
    const { tree, conflicts } = await reversed(p, gitIdentityArgs(commitIdentityFor(deps.db, p.projectId)));
    const files = conflicts.length > 0 ? [] : await changedFiles(p.path, p.head, tree);
    if (conflicts.length === 0 && files.length === 0) throw nothingLeft(p);
    const later = await realGit(
      ['rev-list', '--count', '--first-parent', `${p.commits[0]!.oid}..${p.head}`, '--'],
      p.path,
    );
    const move = ticketMove(deps, runId, p.action);
    return {
      action: p.action,
      branch: p.branch,
      head: p.head,
      commits: p.commits.map(({ shortSha, subject }) => ({ shortSha, subject })),
      later: Number(later.stdout.trim()),
      files: files.slice(0, FILES_NAMED),
      fileCount: files.length,
      conflicts,
      dirty: await workspaceDirty(p.path),
      ticket: move ? { key: move.ticket.key, to: move.to } : null,
      conflictTicketId: openConflictTicket(deps, runId, p.action),
    };
  });
}

/** `Revert "…"` or `Reapply "…"` around the merge's own subject, as git names them; never nested. */
export function undoMessage(
  action: MergeUndoAction,
  commits: Pick<Plan['commits'][number], 'oid' | 'subject'>[],
) {
  const subject = commits[0]!.subject.replace(/^(?:Revert|Reapply) "(.*)"$/, '$1');
  return `${action === 'undo' ? 'Revert' : 'Reapply'} "${subject}"\n\n${commits
    .map((c) => `This reverts commit ${c.oid}.`)
    .join('\n')}`;
}

const UNDONE_NOTE = 'Merge undone on ';

/**
 * `body` with a note for the ticket's next run on where its earlier work is, after the person's text,
 * which is never cut. An earlier such note is replaced; `undoCommit` null only removes it.
 */
export function undoneNote(body: string, branch: string, undoCommit: string | null): string {
  const kept = body
    .split('\n\n')
    .filter((paragraph) => !paragraph.startsWith(UNDONE_NOTE))
    .join('\n\n')
    .trimEnd();
  if (undoCommit === null) return kept;
  const note = `${UNDONE_NOTE}${new Date().toISOString().slice(0, 10)}: this ticket's work was merged into ${branch} and taken out again by commit ${undoCommit}. To build on that work, run \`git revert ${undoCommit}\` first and fix it from there; merging its old branch again brings nothing back.`;
  const next = kept ? `${kept}\n\n${note}` : note;
  return next.length <= TICKET_BODY_MAX ? next : kept;
}

/** Makes the commit, under the merge lock and only when the branch is still where the person saw it. */
export async function undoMerge(
  deps: MergeUndoDeps,
  runId: string,
  raw: unknown,
): Promise<RunMergeUndoResult> {
  const body = RunMergeUndoBody.safeParse(raw ?? {});
  if (!body.success) throw badRequest(body.error.issues.map((i) => i.message).join('; '));
  const project = projectOf(deps, runId);
  if (deps.heals.running(project.id))
    throw conflict('A pull is checking a merge right now; try again once it has finished.', 'pull_running');
  const guard = () => deps.releases?.guard(project.id, 'nothing was changed');
  await guard();
  return withMainWorkspaceLock(project.path, async () => {
    await guard();
    const p = await plan(deps, runId);
    if (p.head !== body.data.head || p.action !== body.data.action)
      throw conflict(
        `${p.branch} has new commits since you looked. Check what would change, then try again.`,
        'moved',
      );
    if (await workspaceDirty(p.path))
      throw conflict(
        'The main workspace has uncommitted changes. Commit or discard them, then try again.',
        'workspace_dirty',
      );
    const identity = gitIdentityArgs(commitIdentityFor(deps.db, p.projectId));
    const { tree, conflicts } = await reversed(p, identity);
    if (conflicts.length > 0)
      throw conflict('Later work changed the same lines, so nothing was changed.', 'undo_conflict');
    if ((await changedFiles(p.path, p.head, tree)).length === 0) throw nothingLeft(p);
    const sha = (
      await realGit(
        [...identity, 'commit-tree', tree, '-p', p.head, '-m', undoMessage(p.action, p.commits)],
        p.path,
      )
    ).stdout.trim();
    // A fast-forward, so an edit made since the check above, or an untracked file in the way, stops it
    // instead of being lost.
    const refused = await execGitFile(['merge', '--ff-only', '--no-stat', sha], {
      cwd: p.path,
      timeout: 120_000,
    }).then(
      () => null,
      (error: unknown) => {
        unlessRunnerUnavailable(null)(error);
        return gitMessage(error);
      },
    );
    if (refused !== null)
      throw conflict(
        `${p.branch} stayed as it was, because of changes in the main workspace. (${refused})`,
        'workspace_dirty',
      );
    // Known before the lock is released, so Keep main pushed publishes it; not when an agent moved the
    // branch in the same moment.
    const verified = (await refTip(p.path, 'HEAD')) === sha;
    if (verified) recordMergeCommit(p.path, sha);
    const move = ticketMove(deps, runId, p.action);
    deps.runs.note(runId, p.action === 'undo' ? 'merge_undone' : 'merge_restored', {
      commitOid: sha,
      commits: p.commits.map((c) => c.oid),
      ...(verified ? {} : { commitUnverified: true }),
    });
    deps.runs.resolve(runId, p.action === 'undo' ? 'undone' : 'merged');
    if (move)
      deps.tickets.update(move.ticket.id, {
        status: move.to,
        body: undoneNote(move.ticket.body, p.branch, p.action === 'undo' ? sha.slice(0, 12) : null),
      });
    return { action: p.action, branch: p.branch, sha };
  });
}

/** What an agent does where later work is in the way: the same reversal, with the conflicts resolved. */
export function conflictTicketText(
  { action, branch, commits }: Pick<Plan, 'action' | 'branch' | 'commits'>,
  name: string,
  conflicts: string[],
): { title: string; body: string } {
  const undo = action === 'undo';
  const listed = conflicts.slice(0, FILES_NAMED).map((f) => `- ${f}`);
  const more = conflicts.length - FILES_NAMED;
  if (more > 0) listed.push(`- and ${more} more ${more === 1 ? 'file' : 'files'}`);
  const revert = commits.map((c) => `git revert --no-edit ${c.merge ? '-m 1 ' : ''}${c.oid}`);
  return {
    title: `${undo ? 'Undo the merge of' : 'Bring back the merge of'} ${name}`.slice(0, 200),
    body: [
      undo
        ? `Take the work of ${name} out of ${branch} again. Later work changed the same lines, so Emberline could not do it by itself.`
        : `Put the work of ${name} back into ${branch}. Later work changed the same lines, so Emberline could not do it by itself.`,
      '',
      'Conflicting files:',
      ...listed,
      '',
      'Run, in this order:',
      ...revert.map((command) => `- \`${command}\``),
      '',
      `Resolve every conflict so that ${undo ? `what ${name} added is gone` : `what ${name} added is back`} and all later work stays, run the project's checks, commit.`,
    ].join('\n'),
  };
}

export async function mergeUndoTicket(deps: MergeUndoDeps, runId: string): Promise<{ ticketId: string }> {
  const project = projectOf(deps, runId);
  return withMainWorkspaceLock(project.path, async () => {
    const p = await plan(deps, runId);
    const made = openConflictTicket(deps, runId, p.action);
    if (made) return { ticketId: made };
    const { conflicts } = await reversed(p, gitIdentityArgs(commitIdentityFor(deps.db, p.projectId)));
    if (conflicts.length === 0) throw conflict('There is no conflict to resolve.', 'no_conflict');
    const run = deps.runs.getRun(runId);
    const name = (run.ticketId && deps.tickets.find(run.ticketId)?.key) || run.branch || runId.slice(0, 8);
    const ticket = deps.tickets.create(p.projectId, {
      ...conflictTicketText(p, name, conflicts),
      status: 'ready',
    });
    deps.runs.note(runId, 'merge_undo_ticket', { ticketId: ticket.id, action: p.action });
    deps.tickets.madeReady(p.projectId);
    return { ticketId: ticket.id };
  });
}
