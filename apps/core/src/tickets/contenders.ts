/**
 * Two agents on one task. Each does the whole task in a worktree and branch of its own, marked as a
 * `contender` on its run (a hand-off's successor takes the mark over). A marked run never merges, moves
 * its task to Done or hands anything over. A person keeps one result: that run loses its mark and goes
 * on like any other. The other one keeps the mark for good, leaves the task, and its worktree and branch
 * are removed. A run and its branch from an earlier point (branches.ts) stand side by side the same way.
 */
import { existsSync } from 'node:fs';
import type { Contender, Run, TicketStatus, TwoAgentsResult } from '@emberline/protocol';
import { and, asc, eq, inArray, isNotNull } from 'drizzle-orm';
import type { Db } from '../db/index.js';
import { projects, runs, tickets } from '../db/schema.js';
import { conflict } from '../errors.js';
import { withMainWorkspaceLock } from '../factory/merge.js';
import { execGitFile } from '../git-exec.js';
import { BRANCHED, type BranchedNote } from '../runs/branching.js';
import { predecessorChain } from '../runs/handoff-chain.js';
import { newestEvent } from '../runs/newest-event.js';
import type { RunService } from '../runs/service.js';
import { occupiesTicketSlot } from './columns.js';

type RunRow = typeof runs.$inferSelect;

const BRANCH_PREFIX = 'emberline/';

export class TaskContenders {
  /** Runs whose worktree this process tried to remove: a removal that failed is not tried in a loop. */
  private readonly tried = new Set<string>();
  private readonly removing = new Set<string>();

  constructor(
    private readonly db: Db,
    private readonly runService: RunService,
  ) {
    // Its session ended, or a removal in the background got further.
    runService.on('run', (run) => {
      if (run.contender && !run.ticketId) this.goOnRemoving(run.id);
    });
  }

  /** The task's two agents while no result is kept, hand-offs of each included, oldest first. */
  private rows(ticketId: string): RunRow[] {
    return this.db
      .select()
      .from(runs)
      .where(and(eq(runs.ticketId, ticketId), isNotNull(runs.contender)))
      .orderBy(asc(runs.createdAt))
      .all();
  }

  isOpen(ticketId: string): boolean {
    return this.rows(ticketId).length > 0;
  }

  /** What stands for each side now. */
  current(ticketId: string): Run[] {
    return this.rows(ticketId)
      .filter((row) => row.handedOffTo === null)
      .sort((x, y) => (x.contender! < y.contender! ? -1 : 1))
      .map((row) => this.runService.getRun(row.id));
  }

  /** Refuses (409) what would go past the choice. */
  refuseWhileOpen(ticketId: string): void {
    if (this.isOpen(ticketId))
      throw conflict('Two agents work on this task. Keep one of the two results first.', 'compare_open');
  }

  /** In progress until both are through; then in review when at least one has a result. */
  columnFor(ticketId: string, isTakenOver: (runId: string) => boolean): TicketStatus | null {
    const sides = this.current(ticketId);
    if (sides.some((run) => occupiesTicketSlot(run.state) || isTakenOver(run.id))) return 'in_progress';
    return sides.some((run) => run.state === 'done') ? 'review' : null;
  }

  /** Each one's status depends on the other's. */
  republish(ticketId: string): void {
    for (const run of this.current(ticketId)) this.runService.republish(run.id);
  }

  async results(ticketId: string): Promise<TwoAgentsResult[]> {
    const branch = this.branchOf(ticketId);
    return Promise.all(
      this.current(ticketId).map(async (run) => {
        const diff =
          run.state === 'queued' ? null : await this.runService.diff(run.id, 'branch').catch(() => null);
        const said = this.runService.latestCompletion(run.id);
        return {
          run,
          changes: diff?.isGitRepo
            ? { files: diff.files.length, additions: diff.totalAdditions, deletions: diff.totalDeletions }
            : null,
          summary: said?.summary || null,
          blockers: said?.blockers ?? [],
          branch: branch && run.contender ? { prompt: branch[run.contender] } : null,
        };
      }),
    );
  }

  /**
   * Keeps `runId`'s side (null: neither) and drops the rest. In one step, so a restart in between never
   * leaves a dropped result that could still merge; what is left to remove is found again by
   * {@link resume}. Returns the kept run.
   */
  keep(ticketId: string, runId: string | null): Run | null {
    const rows = this.rows(ticketId);
    if (rows.length === 0) throw conflict('There are no two results to choose from.', 'compare_closed');
    const kept = rows.find((row) => row.id === runId);
    if (runId !== null && (!kept || kept.handedOffTo))
      throw conflict('Another agent took over this result. Look at both again.', 'compare_changed');
    const dropped = rows.filter((row) => row.contender !== kept?.contender);
    const completion = kept && kept.state === 'done' ? this.runService.latestCompletion(kept.id) : null;
    const now = new Date();
    this.db.transaction((tx) => {
      for (const row of rows.filter((r) => !dropped.includes(r)))
        tx.update(runs).set({ contender: null }).where(eq(runs.id, row.id)).run();
      for (const row of dropped) tx.update(runs).set(notKept(row, now)).where(eq(runs.id, row.id)).run();
      if (kept && completion)
        tx.update(tickets)
          .set({ completion: { runId: kept.id, ...completion, at: now.toISOString() }, updatedAt: now })
          .where(eq(tickets.id, ticketId))
          .run();
    });
    for (const row of dropped) this.runService.republish(row.id);
    this.discard(dropped);
    if (!kept) return null;
    this.runService.republish(kept.id);
    return this.runService.getRun(kept.id);
  }

  /** Results whose other side was deleted with its run: there is nothing left to choose from. */
  leftAlone(): { ticketId: string; run: Run }[] {
    const open = this.db
      .selectDistinct({ ticketId: runs.ticketId })
      .from(runs)
      .where(and(isNotNull(runs.ticketId), isNotNull(runs.contender)))
      .all();
    return open.flatMap(({ ticketId }) => {
      const [run, other] = this.current(ticketId!);
      return run && !other ? [{ ticketId: ticketId!, run }] : [];
    });
  }

  /** The run becomes the first of two agents, with the ones it took over from: a branch of it starts. */
  pair(runId: string): void {
    this.mark(runId, 'a');
  }

  /** The branch did not start: the run is alone again. */
  unpair(runId: string): void {
    this.mark(runId, null);
    this.runService.republish(runId);
  }

  private mark(runId: string, contender: Contender | null): void {
    this.db
      .update(runs)
      .set({ contender })
      .where(inArray(runs.id, predecessorChain(this.db, runId)))
      .run();
  }

  /** The message that set each side on its own way, when one is a branch of the other. */
  private branchOf(ticketId: string): Record<Contender, string | null> | null {
    const branched = this.rows(ticketId)
      .filter((row) => row.contender === 'b')
      .map((row) => newestEvent(this.db, row.id, [BRANCHED]))
      .find(Boolean);
    const note = branched?.payload as BranchedNote | undefined;
    return note ? { a: note.other, b: note.prompt } : null;
  }

  /** The second agent could not start, so the first one's run goes too. */
  drop(runId: string): void {
    const row = this.db.select().from(runs).where(eq(runs.id, runId)).get();
    if (!row) return;
    this.db.update(runs).set(notKept(row, new Date())).where(eq(runs.id, runId)).run();
    this.discard([row]);
  }

  /** At start: removes what a restart left of results that were not kept. */
  resume(): void {
    this.discard(this.db.select().from(runs).where(eq(runs.resolution, 'not_kept')).all());
  }

  private discard(rows: RunRow[]): void {
    for (const row of rows) {
      // One that was handed off shares its successor's worktree.
      if (row.handedOffTo) continue;
      // One that waits for its limit has no session, but would start again by itself.
      const stopped =
        row.endedAt && row.state !== 'rate_limited'
          ? Promise.resolve()
          : this.runService.stop(row.id, { source: 'system', reason: 'not_kept' });
      void stopped.catch(() => undefined).then(() => this.goOnRemoving(row.id));
    }
  }

  private goOnRemoving(runId: string): void {
    // Core stops while it is removed: the next start goes on with it.
    this.removeWork(runId).catch(() => undefined);
  }

  /** Removes the worktree, then the branch, of a result that was not kept and whose agent has ended. */
  private async removeWork(runId: string): Promise<void> {
    const row = this.db.select().from(runs).where(eq(runs.id, runId)).get();
    if (!row || row.resolution !== 'not_kept' || !row.endedAt || !row.branch || this.removing.has(runId))
      return;
    const project = this.db.select().from(projects).where(eq(projects.id, row.projectId)).get();
    if (!project || row.worktreePath === project.path || !row.branch.startsWith(BRANCH_PREFIX)) return;
    this.removing.add(runId);
    try {
      if (existsSync(row.worktreePath)) {
        if (this.tried.has(runId)) return;
        this.tried.add(runId);
        await this.runService.pruneWorktree(runId, { force: true });
        // A teardown goes on in the background; its end comes back here.
        if (existsSync(row.worktreePath)) return;
      }
      const ref = `refs/heads/${row.branch}`;
      const git = (args: string[]) => execGitFile(args, { cwd: project.path });
      await withMainWorkspaceLock(project.path, async () => {
        const there = await git(['rev-parse', '--verify', '--quiet', ref]).then(
          () => true,
          () => false,
        );
        if (there) await git(['update-ref', '-m', 'emberline: result not kept', '-d', ref]);
      });
    } catch (error) {
      this.runService.note(runId, 'worktree_prune_failed', {
        worktreePath: row.worktreePath,
        message: (error as Error).message.slice(0, 500),
      });
    } finally {
      this.removing.delete(runId);
    }
  }
}

const notKept = (row: RunRow, now: Date): Partial<RunRow> => ({
  ticketId: null,
  // Set for good, also on a run that lost it meanwhile: it can never merge.
  contender: row.contender ?? ('a' satisfies Contender),
  cancelledAt: row.cancelledAt ?? now,
  seenAt: now,
  resolvedAt: now,
  resolution: 'not_kept',
});
