/**
 * Points a run can be branched from: the files as they were each time its agent ended a turn. Each is
 * a snapshot commit (nothing in the worktree changes), kept from git's clean-up by one ref per run.
 */
import { existsSync } from 'node:fs';
import path from 'node:path';
import { asc, eq } from 'drizzle-orm';
import type { Db } from '../db/index.js';
import { projects, runPoints, runs } from '../db/schema.js';
import { SNAPSHOT_ENV, snapshotRunOutput } from '../factory/merge.js';
import { execGitFile } from '../git-exec.js';
import { KeyedMutex } from '../keyed-mutex.js';

export type RunPoint = typeof runPoints.$inferSelect;

const POINTS_REF_PREFIX = 'refs/emberline/points/';
/** A prompt waits this long at most for the files to be saved. */
const SETTLE_MS = 10_000;
const git = async (cwd: string, args: string[], env?: Record<string, string>) =>
  (await execGitFile(args, { cwd, ...(env ? { env } : {}) })).stdout.trim();

export class RunPoints {
  private readonly saving = new KeyedMutex();

  constructor(private readonly db: Db) {}

  /** Saves the files as they are now. Best effort: without a point the answer just cannot be branched. */
  async save(runId: string, at = new Date()): Promise<void> {
    await this.saving.run(runId, () => this.saveNow(runId, at)).catch(() => undefined);
  }

  private async saveNow(runId: string, at: Date): Promise<void> {
    const run = this.db
      .select({ worktree: runs.worktreePath, ticketId: runs.ticketId, project: projects.path })
      .from(runs)
      .innerJoin(projects, eq(projects.id, runs.projectId))
      .where(eq(runs.id, runId))
      .get();
    // Without a worktree of its own there is no second copy of the files to go on in.
    if (
      !run?.ticketId ||
      path.resolve(run.worktree) === path.resolve(run.project) ||
      !existsSync(run.worktree)
    )
      return;
    const head = await git(run.worktree, ['rev-parse', 'HEAD']);
    const commit = await snapshotRunOutput(run.worktree);
    const ref = `${POINTS_REF_PREFIX}${runId}`;
    const before = await git(run.worktree, ['rev-parse', '--verify', '--quiet', ref]).catch(() => '');
    const parents = ['-p', commit, ...(before ? ['-p', before] : [])];
    const keeper = await git(
      run.worktree,
      ['commit-tree', `${commit}^{tree}`, ...parents, '-m', 'Emberline points'],
      SNAPSHOT_ENV,
    );
    await git(run.worktree, ['update-ref', ref, keeper]);
    this.db.insert(runPoints).values({ runId, at, head, commit }).run();
  }

  /** Waits until what the agent left is saved, so that nothing new gets into it. */
  async settled(runId: string, limitMs = SETTLE_MS): Promise<void> {
    if (!this.saving.isLocked(runId)) return;
    let timer: NodeJS.Timeout | undefined;
    const limit = new Promise<void>((resolve) => {
      timer = setTimeout(resolve, limitMs);
    });
    await Promise.race([this.saving.run(runId, async () => undefined), limit]);
    clearTimeout(timer);
  }

  /** Oldest first. */
  of(runId: string): RunPoint[] {
    return this.db
      .select()
      .from(runPoints)
      .where(eq(runPoints.runId, runId))
      .orderBy(asc(runPoints.id))
      .all();
  }

  /** With the run: its rows go with the run's own. */
  async forget(runId: string, projectPath: string): Promise<void> {
    // After a point that is being saved: it would bring the ref back.
    await this.saving.run(runId, async () => {
      if (this.of(runId).length === 0) return;
      await git(projectPath, ['update-ref', '-d', `${POINTS_REF_PREFIX}${runId}`]).catch(() => undefined);
    });
  }
}

/** Puts a point's files into a fresh worktree at the point's HEAD, uncommitted as they were. */
export async function restorePoint(
  worktree: string,
  point: Pick<RunPoint, 'head' | 'commit'>,
): Promise<void> {
  if (point.commit === point.head) return;
  await git(worktree, ['read-tree', '-u', '--reset', point.commit]);
  await git(worktree, ['reset', '-q', '--mixed', point.head]);
}
