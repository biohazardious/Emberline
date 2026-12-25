import { randomUUID } from 'node:crypto';
import type { NextMessage, NextMessageBody, Run } from '@emberline/protocol';
import { and, eq, isNotNull, isNull } from 'drizzle-orm';
import type { Db } from '../db/index.js';
import { runs } from '../db/schema.js';
import { conflict, notFound } from '../errors.js';
import type { RunService } from './service.js';

type Row = typeof runs.$inferSelect;

/** What no run event tells about (the runner came back, core restarted) is looked at this often. */
const AGAIN_MS = 10_000;

export const MESSAGE_GONE =
  'This message no longer waits: the agent got it, or it was removed on another device.';
export const MESSAGE_WAITS = 'Another message already waits for this agent. Change that one instead.';
export const AGENT_FINISHED = 'The agent has finished, so the message can be sent right away.';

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
    if (run.nextMessage && run.state === 'done') this.deliverSoon(run.id);
  };

  start(): void {
    this.runs.on('run', this.onRun);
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
      return this.store(id, { ...before, text });
    }
    if (row.nextMessage) throw conflict(MESSAGE_WAITS, 'message_waits');
    if (row.endedAt || row.state === 'done' || row.state === 'failed')
      throw conflict(AGENT_FINISHED, 'agent_finished');
    return this.store(id, { id: randomUUID(), text, at: new Date().toISOString(), error: null });
  }

  remove(id: string, messageId: string): Run {
    this.waiting(id, messageId);
    return this.store(id, null);
  }

  /** Sends the waiting message now, because a person says so. A refusal leaves it waiting. */
  async sendNow(id: string, messageId: string): Promise<Run> {
    const { text } = this.waiting(id, messageId);
    await this.send(id, text);
    return this.runs.getRun(id);
  }

  private async send(id: string, text: string): Promise<void> {
    this.sending.add(id);
    try {
      await this.options.personContinues(id);
      const before = this.row(id).stateChangedAt.getTime();
      await this.runs.prompt(id, text);
      const run = this.store(id, null);
      if (run.state === 'done' && Date.parse(run.stateChangedAt) !== before) this.options.finished(run);
    } finally {
      this.sending.delete(id);
    }
  }

  private lookAtAll(): void {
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
    if (!row || !message || message.error || row.state !== 'done' || row.cancelledAt || row.handedOffTo)
      return;
    // Its CLI exits after the turn; the run's end is an event of its own, and it continues from there.
    if (!row.endedAt && this.runs.isOneShot(id)) return;
    try {
      await this.send(id, message.text);
    } catch (error) {
      const still = this.db.select().from(runs).where(eq(runs.id, id)).get();
      if (!still?.nextMessage) return;
      this.store(id, { ...still.nextMessage, error: (error as Error).message.slice(0, 500) });
    }
  }
}
