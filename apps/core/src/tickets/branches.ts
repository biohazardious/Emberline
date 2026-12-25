/**
 * Branches of a run: a copy of its agent goes on from one of its answers with another message. The two
 * then stand side by side on the task like any two agents (contenders.ts), until a person keeps one.
 */
import {
  type AgentId,
  BranchRunBody,
  isEmberlineRequest,
  type Run,
  successorExtra,
  withoutProjectSummary,
} from '@emberline/protocol';
import { eq } from 'drizzle-orm';
import type { Db } from '../db/index.js';
import { projects, runs, tickets } from '../db/schema.js';
import { conflict, notFound } from '../errors.js';
import { git } from '../runs/git.js';
import { BRANCHED, type BranchedNote, branchKind, branchPrompt, canBranch } from '../runs/branching.js';
import type { RunPoint } from '../runs/points.js';
import { ROUTE_TAG, runModel } from '../runs/route.js';
import type { RunService } from '../runs/service.js';
import { mergeTarget } from '../runs/worktree.js';
import type { TimelineService } from '../runs/timeline-service.js';
import type { TicketService } from './service.js';

/** What the person wrote next, without what Emberline sent or added by itself. */
function nextMessage(turns: readonly { prompt: string | null }[]): string | null {
  for (const { prompt } of turns) {
    const words = successorExtra(withoutProjectSummary(prompt ?? '').trim());
    if (words && !isEmberlineRequest(words)) return words;
  }
  return null;
}

export class RunBranches {
  constructor(
    private readonly db: Db,
    private readonly runService: RunService,
    private readonly tasks: TicketService,
    private readonly timelines: TimelineService,
  ) {}

  /** Starts the branch and returns its run. */
  async start(runId: string, input: BranchRunBody): Promise<Run> {
    const body = BranchRunBody.parse(input);
    const row = this.row(runId);
    if (row.ticketId) this.tasks.contenders.refuseWhileOpen(row.ticketId);
    if (!canBranch(this.db, row))
      throw conflict(
        'This run cannot be branched any more. Only the agent now at an open task can be, before its work is merged.',
        'branch_unsuited',
      );
    if (this.runService.isPipelineBusy(runId))
      throw conflict('The checks of this run are going. Branch it once they are through.', 'checks_running');
    const { turns } = await this.timelines.get(runId);
    const index = turns.findIndex((turn) => turn.point === body.point);
    const turn = turns[index];
    if (!turn) throw conflict('This point is no longer there. Look at the run again.', 'branch_unsuited');
    const point = await this.pointOf(runId, body.point);
    const conversation = branchKind(row.agent) === 'conversation';
    const note: BranchedNote = {
      fromRunId: runId,
      at: point.at.toISOString(),
      prompt: body.prompt,
      other: nextMessage(turns.slice(index + 1)),
    };
    return this.tasks.startBranch(
      this.runService.getRun(runId),
      {
        prompt: conversation
          ? body.prompt
          : branchPrompt({
              message: body.prompt,
              task: this.taskOf(row),
              turns: turns.slice(0, index + 1),
              changes: await this.changesAt(row, point),
            }),
        routes: [
          {
            agent: row.agent as AgentId,
            model: runModel(row) ?? 'auto',
            credential: row.credential as Run['credential'],
          },
        ],
        point,
        ...(conversation ? { conversationOf: row } : {}),
      },
      (run) => this.runService.note(run.id, BRANCHED, { ...note }),
    );
  }

  private row(runId: string) {
    const row = this.db.select().from(runs).where(eq(runs.id, runId)).get();
    if (!row) throw notFound('no such run');
    return row;
  }

  private async pointOf(runId: string, id: BranchRunBody['point']): Promise<RunPoint> {
    if (id === 'latest') await this.runService.points.save(runId);
    const points = this.runService.points.of(runId);
    const point = id === 'latest' ? points.at(-1) : points.find((p) => p.id === id);
    if (!point) throw conflict('The files of this point could not be saved.', 'branch_failed');
    return point;
  }

  private taskOf(row: typeof runs.$inferSelect): string {
    const task = this.db.select().from(tickets).where(eq(tickets.id, row.ticketId!)).get()!;
    const about = task.body.replace(new RegExp(ROUTE_TAG.source, 'gi'), '').trim();
    return `${task.key}: ${task.title}${about ? `\n\n${about}` : ''}`;
  }

  /** Everything the task had changed at the point, committed or not. */
  private async changesAt(row: typeof runs.$inferSelect, point: RunPoint): Promise<string> {
    const project = this.db.select().from(projects).where(eq(projects.id, row.projectId)).get()!;
    try {
      const base = await git(row.worktreePath, ['merge-base', await mergeTarget(project), point.commit]);
      return await git(row.worktreePath, ['diff', '--stat', base, point.commit]);
    } catch {
      return '';
    }
  }
}
