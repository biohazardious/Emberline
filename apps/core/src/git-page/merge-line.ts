/**
 * What is left of a run's merges in the branch the main workspace has checked out. The notes on the
 * run name the commits of its merges, of their undoing and of bringing them back; a commit counts only
 * while the branch still has it, so a roll back or Match origin in between is told right.
 */
import type { MergeUndoAction } from '@emberline/protocol';
import { and, desc, eq, inArray } from 'drizzle-orm';
import type { Db } from '../db/index.js';
import { runEvents, runs } from '../db/schema.js';
import { MERGE_NOTES, MERGE_UNDO_NOTES } from '../factory/post-merge.js';
import { isAncestorCommit } from '../repository/git.js';
import { handoffChain } from '../runs/hold-outcome.js';
import { refTip } from './branches.js';

const LINE_NOTES = [...MERGE_NOTES, ...MERGE_UNDO_NOTES];

export interface MergeLine {
  head: string;
  /** What can be done now; null when the branch never had the run's work. */
  action: MergeUndoAction | null;
  /** The commits whose changes that reverses, newest first. */
  commits: string[];
}

interface LinePayload {
  commitOid?: unknown;
  commitSha?: unknown;
  commits?: unknown;
}

const FULL_ID = /^[0-9a-f]{40}(?:[0-9a-f]{24})?$/;
const SHORT_ID = /^[0-9a-f]{7,64}$/;

/** The run and those it took over from on the same branch: they share one line of work. */
function runsOnBranch(db: Db, runId: string): string[] {
  const chain = db
    .select({ id: runs.id, branch: runs.branch })
    .from(runs)
    .where(inArray(runs.id, handoffChain(db, runId)))
    .all();
  const branch = chain.find((r) => r.id === runId)?.branch ?? null;
  return chain.filter((r) => r.id === runId || (branch !== null && r.branch === branch)).map((r) => r.id);
}

/**
 * The merge commit a note names: its full id, or for a note from before 0.5 its short one, which counts
 * only when it is a merge.
 */
async function mergeCommitOf(mainPath: string, payload: LinePayload): Promise<string | null> {
  if (typeof payload.commitOid === 'string' && FULL_ID.test(payload.commitOid)) return payload.commitOid;
  if (typeof payload.commitSha !== 'string' || !SHORT_ID.test(payload.commitSha)) return null;
  const full = await refTip(mainPath, payload.commitSha);
  const second = full && (await refTip(mainPath, `${full}^2`));
  return second ? full : null;
}

export async function mergeLine(db: Db, mainPath: string, runId: string): Promise<MergeLine | null> {
  const notes = db
    .select({ type: runEvents.type, payload: runEvents.payload })
    .from(runEvents)
    .where(and(inArray(runEvents.runId, runsOnBranch(db, runId)), inArray(runEvents.type, LINE_NOTES)))
    .orderBy(runEvents.id)
    .all();
  if (notes.length === 0) return null;
  const head = await refTip(mainPath, 'HEAD');
  if (!head) return null;
  let live: string[] = [];
  let undone: string | null = null;
  for (const note of notes) {
    const payload = (note.payload ?? {}) as LinePayload;
    const oid = await mergeCommitOf(mainPath, payload);
    if (!oid || live.includes(oid) || !(await isAncestorCommit(mainPath, oid, head))) continue;
    if (note.type === 'merge_undone') {
      const reversed = Array.isArray(payload.commits) ? payload.commits : [];
      live = live.filter((commit) => !reversed.includes(commit));
      undone = oid;
    } else {
      // Bringing a merge back is a commit of its own, and undoing it again reverses that one.
      live = [oid, ...live];
      undone = null;
    }
  }
  if (live.length > 0) return { head, action: 'undo', commits: live };
  return undone ? { head, action: 'restore', commits: [undone] } : { head, action: null, commits: [] };
}

/** Whether the run's work was merged and then taken out of the branch again. */
export async function mergeUndone(db: Db, mainPath: string, runId: string): Promise<boolean> {
  return (await mergeLine(db, mainPath, runId))?.action === 'restore';
}

/** Whether the newest thing that happened to the ticket's work in main is that a person undid it. */
export function ticketMergeUndone(db: Db, ticketId: string): boolean {
  const newest = db
    .select({ type: runEvents.type })
    .from(runEvents)
    .innerJoin(runs, eq(runs.id, runEvents.runId))
    .where(and(eq(runs.ticketId, ticketId), inArray(runEvents.type, LINE_NOTES)))
    .orderBy(desc(runEvents.id))
    .limit(1)
    .get();
  return newest?.type === 'merge_undone';
}
