import { randomUUID } from 'node:crypto';
import type { NextMessage, NextMessageBody, Run } from '@emberline/protocol';
import { and, desc, eq, gt, inArray, isNotNull, isNull, max } from 'drizzle-orm';
import type { Db } from '../db/index.js';
import { runEvents, runs } from '../db/schema.js';
import { conflict, HttpError, notFound } from '../errors.js';
import type { RunService } from './service.js';

type Row = typeof runs.$inferSelect;

/** What no run event tells about (the runner came back, core restarted) is looked at this often. */
const AGAIN_MS = 10_000;

export const MESSAGE_GONE =
  'This message no longer waits: the agent got it, or it was removed on another device.';
export const MESSAGE_WAITS = 'Another message already waits for this agent. Change that one instead.';
export const AGENT_FINISHED = 'The agent has finished, so the message can be sent right away.';

export const MAYBE_SENT =
  'Emberline stopped while it was sending this message, and cannot tell whether the agent got it. Look at its last answer, then send the message again or remove it.';
export const NOT_STARTED = 'The agent did not start again, so it did not get this message.';

/** What the run's events say when a message reached its agent, or is on its way there (runs/cut-off.ts). */
const REACHED = ['prompt_sent', 'respawning', 'UserPromptSubmit', 'prompt_taken'];
const reasonOf = (error: unknown) => (error as Error).message.slice(0, 500);
const words = (text: unknown) => (typeof text === 'string' ? text.trim().replace(/\s+/g, ' ') : '');

export interface NextMessagesOptions {
  runnerConnected: () => boolean;
  /** A person goes on with the run: called before the message reaches the agent. */
  personContinues: (runId: string) => Promise<unknown>;
  /** The agent took the message and finished again before it was marked as sent: that turn counts. */
  finished: (run: Run) => void;
  log?: (message: string, error: unknown) => void;
}

/**
 * The message a person wrote for a working agent, kept with its run until the agent has finished its
 * turn; until then it can be changed or taken back from any device. While one waits, the finished turn
 * is not checked or merged (tickets/service.ts): the message asks for more work. One that could not be
 * delivered stays with the reason, for a person to send again or remove.
 */
export class NextMessages {
  /** Runs whose message is on its way to the agent; it can no longer be changed. */
  private readonly sending = new Set<string>();
  private timer?: NodeJS.Timeout;

  constructor(
    private readonly db: Db,
    private readonly runs: RunService,
    private readonly options: NextMessagesOptions,
  ) {}

  private readonly onRun = (run: Run): void => {
    if (run.nextMessage?.handedOverAfter !== undefined) queueMicrotask(() => this.settle(run.id));
    else if (run.nextMessage && run.state === 'done') this.deliverSoon(run.id);
  };

  start(): void {
    this.runs.on('run', this.onRun);
    this.settleAll();
    this.timer = setInterval(() => this.lookAtAll(), AGAIN_MS);
    this.timer.unref();
  }

  stop(): void {
    this.runs.off('run', this.onRun);
    clearInterval(this.timer);
  }

  private row(id: string): Row {
    const row = this.db.select().from(runs).where(eq(runs.id, id)).get();
    if (!row) throw notFound('no such run');
    return row;
  }

  private store(id: string, nextMessage: NextMessage | null): Run {
    this.db.update(runs).set({ nextMessage }).where(eq(runs.id, id)).run();
    this.runs.republish(id);
    return this.runs.getRun(id);
  }

  /** The stored message `messageId`, unless it is gone or on its way. */
  private waiting(id: string, messageId: string): NextMessage {
    const { nextMessage } = this.row(id);
    if (this.sending.has(id) || nextMessage?.id !== messageId) throw conflict(MESSAGE_GONE, 'message_gone');
    return nextMessage;
  }

  /** Keeps a message for the run, or changes the one that waits (`replaces`: its id). */
  set(id: string, { text, replaces }: NextMessageBody): Run {
    const row = this.row(id);
    if (replaces) {
      const before = this.waiting(id, replaces);
      return this.store(id, { ...before, text, handedOverAfter: undefined });
    }
    if (row.nextMessage) throw conflict(MESSAGE_WAITS, 'message_waits');
    if (row.endedAt || row.state === 'done' || row.state === 'failed')
      throw conflict(AGENT_FINISHED, 'agent_finished');
    return this.store(id, { id: randomUUID(), text, at: new Date().toISOString(), error: null });
  }

  remove(id: string, messageId: string): Run {
    this.waiting(id, messageId);
    const run = this.store(id, null);
    // Its last turn was not checked because the message asked for more work.
    if (run.state === 'done' && !run.cancelled && !run.handedOffTo) this.options.finished(run);
    return run;
  }

  /** Sends the waiting message now, because a person says so. A refusal leaves it waiting. */
  async sendNow(id: string, messageId: string): Promise<Run> {
    await this.send(id, this.waiting(id, messageId));
    return this.runs.getRun(id);
  }

  /** Whether the agent ended a turn after the event `after`; a run that was done keeps its state then. */
  private turnEnded(id: string, after: number): boolean {
    return Boolean(
      this.db
        .select({ id: runEvents.id })
        .from(runEvents)
        .where(and(eq(runEvents.runId, id), gt(runEvents.id, after), eq(runEvents.type, 'Stop')))
        .limit(1)
        .get(),
    );
  }

  /** Whether the run's events since `after` tell that its agent has the message. */
  private reached(id: string, text: string, after: number): boolean {
    return this.db
      .select({ payload: runEvents.payload })
      .from(runEvents)
      .where(and(eq(runEvents.runId, id), gt(runEvents.id, after), inArray(runEvents.type, REACHED)))
      .orderBy(desc(runEvents.id))
      .all()
      .some(({ payload }) => {
        const said = (payload ?? {}) as { text?: unknown; instruction?: unknown; prompt?: unknown };
        return [said.text, said.instruction, said.prompt].some((s) => words(s) === words(text));
      });
  }

  /**
   * A message whose handing over was cut off: gone once the run's events tell that the agent has it,
   * also later, when a hook that core missed arrives. Until then a person decides.
   */
  private settle(id: string): void {
    if (this.sending.has(id)) return;
    try {
      const message = this.db.select().from(runs).where(eq(runs.id, id)).get()?.nextMessage;
      const after = message?.handedOverAfter;
      if (!message || after === undefined) return;
      if (this.reached(id, message.text, after)) {
        const run = this.store(id, null);
        if (run.state === 'done' && this.turnEnded(id, after)) this.options.finished(run);
      } else if (!message.error) this.store(id, { ...message, error: MAYBE_SENT });
    } catch (error) {
      this.options.log?.(`looking after the next message of run ${id} failed`, error);
    }
  }

  /** `automatic`: a refusal stays with the message, which would otherwise be sent again at once. */
  private async send(id: string, message: NextMessage, automatic = false): Promise<void> {
    this.sending.add(id);
    try {
      await this.options.personContinues(id);
      const before = this.row(id).stateChangedAt.getTime();
      const newest = this.db
        .select({ id: max(runEvents.id) })
        .from(runEvents)
        .where(eq(runEvents.runId, id))
        .get()?.id;
      const after = newest ?? 0;
      this.store(id, { ...message, handedOverAfter: after });
      try {
        const answer = await this.runs.prompt(id, message.text);
        if (answer.state === 'failed' && !this.reached(id, message.text, after)) throw conflict(NOT_STARTED);
      } catch (error) {
        // A refusal comes before anything is typed. After any other error the agent may have it.
        if (error instanceof HttpError)
          this.store(id, automatic ? { ...message, error: reasonOf(error) } : message);
        else this.store(id, { ...message, handedOverAfter: after, error: reasonOf(error) });
        throw error;
      }
      const run = this.store(id, null);
      if (run.state === 'done' && Date.parse(run.stateChangedAt) !== before) this.options.finished(run);
    } finally {
      this.sending.delete(id);
    }
  }

  private settleAll(): void {
    const waiting = this.db.select({ id: runs.id }).from(runs).where(isNotNull(runs.nextMessage)).all();
    for (const { id } of waiting) this.settle(id);
  }

  private lookAtAll(): void {
    this.settleAll();
    const waiting = this.db
      .select({ id: runs.id })
      .from(runs)
      .where(and(isNotNull(runs.nextMessage), eq(runs.state, 'done'), isNull(runs.handedOffTo)))
      .all();
    for (const { id } of waiting) this.deliverSoon(id);
  }

  private deliverSoon(id: string): void {
    // After this event reached its other listeners, so that none hears the newer state first.
    queueMicrotask(() => {
      this.deliver(id).catch((error: unknown) =>
        this.options.log?.(`sending the next message of run ${id} failed`, error),
      );
    });
  }

  private async deliver(id: string): Promise<void> {
    if (this.sending.has(id) || !this.options.runnerConnected()) return;
    const row = this.db.select().from(runs).where(eq(runs.id, id)).get();
    const message = row?.nextMessage;
    if (
      !row ||
      !message ||
      message.error ||
      message.handedOverAfter !== undefined ||
      row.state !== 'done' ||
      row.cancelledAt ||
      row.handedOffTo
    )
      return;
    // Its CLI exits after the turn; the run's end is an event of its own, and it continues from there.
    if (!row.endedAt && this.runs.isOneShot(id)) return;
    try {
      await this.send(id, message, true);
    } catch (error) {
      const still = this.db.select().from(runs).where(eq(runs.id, id)).get();
      if (!still?.nextMessage || still.nextMessage.error) return;
      this.store(id, { ...still.nextMessage, error: reasonOf(error) });
    }
  }
}
