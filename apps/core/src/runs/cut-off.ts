/**
 * Runs that stopped for a reason of Emberline's own surroundings, not of their work: the session went
 * with a restart of the runner or of core, or the agent was signed out. They go on by themselves (as
 * `rate_limited` or `queued` runs, so the scheduler starts them within its slots and pauses), a few
 * times per turn. Never one a person stopped, nor one whose worktree is gone.
 */
import { existsSync } from 'node:fs';
import { and, desc, eq, gt, inArray, isNotNull, notInArray } from 'drizzle-orm';
import { type AgentId, isLocalModel, PROVIDER_RUNTIME } from '@emberline/protocol';
import { CONTINUE_PROMPT } from '@emberline/adapter-claude';
import type { Db } from '../db/index.js';
import { runEvents, type runs } from '../db/schema.js';
import { BRANCHED } from './branching.js';
import { latestDoneEventId } from './hold-outcome.js';
import { failureCause } from './status.js';
import { runModel } from './route.js';

type RunRow = typeof runs.$inferSelect;

/** How a run is cut off by a restart. `spawn_failed` counts only when the runner went away meanwhile. */
export const CUT_OFF_EVENTS = ['session_lost', 'spawn_lost', 'spawn_failed'] as const;
export type CutOffEvent = (typeof CUT_OFF_EVENTS)[number];
/** The agent's sign-in works again, so the run it stopped goes on. */
export const SIGNED_IN_EVENT = 'sign_in_restored';
/** The agent got nowhere, so Emberline started it again. */
export const STUCK_EVENT = 'stuck_restarted';
export const STUCK_TRIES = 2;
/** A program the agent left open was ended, so that the agent goes on. */
export const PROGRAM_ENDED_EVENT = 'program_ended';
export const PROGRAMS_ENDED_MAX = 3;
/** The agent got stuck again after every new start. */
export const GAVE_UP_STUCK_EVENT = 'agent_stuck';
/** A person closed the run's terminal: its lost session is their doing. */
export const TERMINAL_CLOSED_EVENT = 'terminal_closed';

/** The wait before each automatic start; its length is how often a turn goes on by itself. */
export const CUT_OFF_DELAYS_MS: readonly number[] = [5_000, 60_000, 5 * 60_000];
export const SIGN_IN_TRIES = 3;

/**
 * What the agent hears instead of a bare "continue": the restart may have come between a step and its
 * answer, so what the agent did outside its files must be looked up, not done again.
 */
export const CUT_OFF_PROMPT =
  'You were cut off in the middle of this task because Emberline restarted or your sign-in had ended. ' +
  'Your files are as you left them, but a command that was running was stopped. ' +
  'Before you go on, check what is already done: git status, git log, and anything you sent somewhere else. ' +
  'Do not repeat a step that already took effect, such as a commit, a push, a merge, a deploy or a message. ' +
  'If you were waiting for an answer or a permission, ask again. Then finish the task.';

/** What an agent hears that got stuck. */
export const STUCK_PROMPT =
  'You got stuck in the middle of this task, so Emberline stopped you and started you again. ' +
  'Your files are as you left them, but every program you had started was ended. ' +
  'Look at what is already done (git status, git log) and do only what is missing. ' +
  'Do not start a program that keeps running, such as a server, without ending it yourself in the same command, ' +
  'for example with `timeout 30`. Do not repeat a step that gave the same result before. ' +
  'When the task is done, say so and stop.';

export const goesOnPayload = (attempt: number, max: number, message: string) => ({
  goesOn: true,
  attempt,
  max,
  message,
});

const goesOn = (payload: unknown): boolean =>
  Boolean(payload && typeof payload === 'object' && (payload as { goesOn?: unknown }).goesOn === true);

/** How often the current turn went on by itself after one of `types`. */
export function timesGoneOn(db: Db, runId: string, types: readonly string[]): number {
  return db
    .select({ payload: runEvents.payload })
    .from(runEvents)
    .where(
      and(
        eq(runEvents.runId, runId),
        inArray(runEvents.type, [...types]),
        gt(runEvents.id, latestDoneEventId(db, runId) ?? 0),
      ),
    )
    .all()
    .filter((e) => goesOn(e.payload)).length;
}

function latest(db: Db, runId: string, types: readonly string[]) {
  return db
    .select({ id: runEvents.id, type: runEvents.type, payload: runEvents.payload })
    .from(runEvents)
    .where(and(eq(runEvents.runId, runId), inArray(runEvents.type, [...types])))
    .orderBy(desc(runEvents.id))
    .limit(1)
    .get();
}

/** The event that put the run into its current state. */
function stateEvent(db: Db, runId: string) {
  return db
    .select({ type: runEvents.type, payload: runEvents.payload })
    .from(runEvents)
    .where(and(eq(runEvents.runId, runId), isNotNull(runEvents.state)))
    .orderBy(desc(runEvents.id))
    .limit(1)
    .get();
}

/** Whether the run's current state is a wait to go on after it was cut off. */
export const waitsAfterCutOff = (db: Db, runId: string): boolean => goesOn(stateEvent(db, runId)?.payload);

/** How the run got stuck, when that is why it waits to go on. */
export function stuckHow(db: Db, runId: string): 'hangs' | 'repeats' | null {
  const event = stateEvent(db, runId);
  if (event?.type !== STUCK_EVENT) return null;
  return (event.payload as { how?: unknown } | null)?.how === 'repeats' ? 'repeats' : 'hangs';
}

/** Whether the run waits because its turn died on an error, which a new start would meet again. */
export const endedOnError = (db: Db, runId: string): boolean => stateEvent(db, runId)?.type === 'StopFailure';

/** Whether the agent took a request since it was last started. */
export const startedOnRequest = (db: Db, runId: string): boolean =>
  latest(db, runId, ['spawned', 'resumed', 'UserPromptSubmit'])?.type === 'UserPromptSubmit';

/** Whether a person closed the terminal the run was last started in. */
export function terminalClosed(db: Db, runId: string): boolean {
  return latest(db, runId, ['spawned', 'resumed', TERMINAL_CLOSED_EVENT])?.type === TERMINAL_CLOSED_EVENT;
}

/** What a person or the pipeline asked last, when the agent had not started on it yet. */
export function unreadRequest(db: Db, runId: string): string | undefined {
  const asked = latest(db, runId, ['respawning', 'resumed', 'prompt_sent', 'UserPromptSubmit']);
  // After a respawn, `respawning` tells the prompt and `resumed` only that its terminal is there.
  const event =
    asked?.type === 'resumed' && !(asked.payload as { text?: unknown } | null)?.text
      ? latest(db, runId, ['respawning', 'UserPromptSubmit'])
      : asked;
  if (!event || event.type === 'UserPromptSubmit') return undefined;
  const { instruction, text } = (event.payload ?? {}) as { instruction?: unknown; text?: unknown };
  if (typeof instruction === 'string') return instruction;
  if (event.type === 'respawning' || typeof text !== 'string' || !text || text === CONTINUE_PROMPT)
    return undefined;
  return text;
}

/**
 * The state and columns with which the run waits to go on; null when it cannot. An agent that never
 * got to work starts anew (`queued`), any other continues its conversation or gets the handoff context.
 */
export function goOnAs(
  db: Db,
  row: RunRow,
  at: Date,
): { state: 'queued' | 'rate_limited'; patch: Partial<RunRow> } | null {
  if (row.cancelledAt || row.handedOffTo || !existsSync(row.worktreePath)) return null;
  const runtime = PROVIDER_RUNTIME[row.agent as AgentId];
  if (!runtime) return null;
  const worked = db
    .select({ id: runEvents.id })
    .from(runEvents)
    .where(and(eq(runEvents.runId, row.id), inArray(runEvents.state, ['working', 'done'])))
    .limit(1)
    .get();
  const common = { ptydSessionId: null, autoRetryAt: at, autoRetryCount: 0 };
  if (worked && (row.agentSessionId || runtime.resumeMode !== 'session'))
    return { state: 'rate_limited', patch: { ...common, endedAt: new Date() } };
  if (worked || !row.prompt.trim()) return null;
  // The conversation it opened holds nothing yet; only a branch has one to start from.
  const branched = latest(db, row.id, [BRANCHED]) !== undefined;
  return {
    state: 'queued',
    patch: { ...common, endedAt: null, ...(branched ? {} : { agentSessionId: null }) },
  };
}

/** Whether the run stopped because its agent had no sign-in that works, also when a restart came after. */
export function stoppedWithoutSignIn(db: Db, row: RunRow): boolean {
  const event = db
    .select({ type: runEvents.type, payload: runEvents.payload })
    .from(runEvents)
    .where(
      and(
        eq(runEvents.runId, row.id),
        isNotNull(runEvents.state),
        notInArray(runEvents.type, ['session_lost']),
      ),
    )
    .orderBy(desc(runEvents.id))
    .limit(1)
    .get();
  return failureCause(event, isLocalModel(runModel(row))) === 'sign_in';
}
