/** Branches of a run: which runs can have one, and what the branch's agent is told. */
import { existsSync } from 'node:fs';
import {
  BRANCH_HEADING,
  isBrowserCheck,
  isEmberlineRequest,
  isKnownAgent,
  RUN_PROMPT_MAX,
  type RunTimeline,
  successorExtra,
  withoutProjectSummary,
} from '@emberline/protocol';
import { and, eq, inArray } from 'drizzle-orm';
import type { Db } from '../db/index.js';
import { projects, runEvents, type runs, tickets } from '../db/schema.js';
import { clipText } from '../text/control-chars.js';

/** Noted on a branch's run when it starts; its payload is {@link BranchedNote}. */
export const BRANCHED = 'branched';

export interface BranchedNote {
  fromRunId: string;
  /** When the answer it starts from ended. */
  at: string;
  /** The message the branch got. */
  prompt: string;
  /** The message the original got at that point; null when none followed. */
  other: string | null;
}

/** Follows the person's message in a branch that goes on in the conversation itself. */
export const BRANCH_NOTE =
  'This conversation goes on from here in a copy of the project: a folder and a git branch of its own, with the files as they were at this point. Read a file again before you change it. The original goes on without you, so leave its folder and its branch alone.';

/** Whether its result is changed files, of which a person can compare two versions: not a plan, nor a check's report. */
export function hasTwoVersions(task: { persona: string; title: string | null; prompt: string }): boolean {
  return task.persona !== 'product_owner' && !task.title?.includes('[Factory]') && !isBrowserCheck(task);
}

/** Whether the agent can go back to the point itself; any other gets a summary of the conversation. */
export const branchKind = (agent: string): RunTimeline['branch'] =>
  agent === 'claude' ? 'conversation' : 'summary';

const MERGED = ['merged_to_main', 'merged_by_person'];

/** Whether a branch of this run could ever be compared with it: its task is open and nothing is merged. */
export function canBranch(db: Db, run: typeof runs.$inferSelect): boolean {
  if (!run.ticketId || !run.branch || run.handedOffTo || run.contender || run.resolution) return false;
  if (!isKnownAgent(run.agent) || !hasTwoVersions(run) || !existsSync(run.worktreePath)) return false;
  const task = db
    .select({ status: tickets.status, path: projects.path })
    .from(tickets)
    .innerJoin(projects, eq(projects.id, tickets.projectId))
    .where(eq(tickets.id, run.ticketId))
    .get();
  if (!task || task.status === 'done' || task.path === run.worktreePath) return false;
  return !db
    .select({ id: runEvents.id })
    .from(runEvents)
    .where(and(eq(runEvents.runId, run.id), inArray(runEvents.type, MERGED)))
    .limit(1)
    .get();
}

const TURN_MAX = 2_000;

/**
 * What an agent that cannot go back to the point is told: the message first, then the task, the
 * conversation up to there (its newest part when there is no room for all) and what had changed.
 */
export function branchPrompt(input: {
  message: string;
  task: string;
  turns: readonly { prompt: string | null; answer: string | null }[];
  changes: string;
}): string {
  const opening = [
    BRANCH_HEADING,
    'You take up a task at an earlier point of the work on it, in a copy of the project: a folder and a git branch of its own. The files are as they were at that point. The message above says how to go on from there.',
  ].join('\n\n');
  const changes = `### Changed so far\n\n${clipText(input.changes.trim(), 2_000) || 'Nothing yet.'}`;
  const room = RUN_PROMPT_MAX - input.message.length - opening.length - changes.length - 200;
  const task = `### The task\n\n${clipText(input.task, Math.max(0, Math.min(6_000, Math.floor(room / 2))))}`;
  let left = room - task.length;
  const said: string[] = [];
  for (const [back, turn] of [...input.turns].reverse().entries()) {
    const first = back === input.turns.length - 1;
    // The first message is the task.
    const words = first ? '' : successorExtra(withoutProjectSummary(turn.prompt ?? '').trim());
    const person = isEmberlineRequest(words) ? '' : words;
    const text = [
      person ? `The person: ${clipText(person, TURN_MAX)}` : '',
      turn.answer ? `The agent: ${clipText(turn.answer.trim(), TURN_MAX)}` : '',
    ]
      .filter(Boolean)
      .join('\n\n');
    if (text.length + 2 > left) break;
    if (text) said.unshift(text);
    left -= text.length + 2;
  }
  const conversation = said.length > 0 ? `### What was said so far\n\n${said.join('\n\n')}` : '';
  return clipText(
    [input.message, opening, task, conversation, changes].filter(Boolean).join('\n\n'),
    RUN_PROMPT_MAX,
  );
}
