import { isLocalModel, type Run, type RunStatus } from '@emberline/protocol';
import type { RunResolution, StoredReminder } from '../db/schema.js';

/** What the run's status needs beyond the run itself; loaded in batches by attachAttention. */
export interface StatusFacts {
  /** The run's ticket; undefined for a run without one. */
  ticket?: { status: string; latest: boolean };
  /** Its completion checks are due or running, or the agent was asked to fix what they found. */
  checking: boolean;
  /** When the pipeline merged it by itself since it finished; null when it did not. */
  mergedAutomatically: Date | null;
  /** Its work was merged by itself, or accepted without one: the factory then closes its session. */
  stepFinished: boolean;
  /** Its ticket was deleted after it finished. */
  ticketRemoved: boolean;
  /** Why it failed, as text for a person; null when nothing but the failure itself is known. */
  failure: string | null;
  /** The open window that blocks the run's lane: a usage limit, or its model server not answering. */
  window: { resumeAt: Date; resetsAt: Date | null; message?: string | null } | null;
  /** The model server the run is for, when every place on it is taken; null for a run in the cloud. */
  serverBusy: string | null;
  /** A person let the agents finish: nothing new starts. */
  finishing: boolean;
  /** A person let its question rest; null once that time has come. */
  reminder: StoredReminder | null;
  seenAt: Date | null;
  resolvedAt: Date | null;
  resolution: RunResolution | null;
}

export const NO_STATUS_FACTS: StatusFacts = {
  checking: false,
  mergedAutomatically: null,
  stepFinished: false,
  ticketRemoved: false,
  failure: null,
  window: null,
  serverBusy: null,
  finishing: false,
  reminder: null,
  seenAt: null,
  resolvedAt: null,
  resolution: null,
};

/** A CLI that `sh` could not find ends with this exit code. */
const COMMAND_NOT_FOUND = 127;

/**
 * The last lines of a session that exited, for its message. What the CLI said ends where the wrapper's
 * own closing line begins (it repeats that end), and an `error:` line among the last ones comes first.
 */
export function closingLines(output: string): string[] {
  const lines = output
    .replace(/\r/g, '\n')
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean);
  const closing = lines.findLastIndex((l) => /^=== ❌ .* exited with code \d+ ===$/.test(l));
  const last = (closing > 0 ? lines.slice(0, closing) : lines).slice(-6);
  return last.slice(
    Math.max(
      0,
      last.findLastIndex((l) => /^error:/i.test(l)),
    ),
  );
}

/** What ended a failed run, in words: from its final event (attention's `failure` fact). */
export function failureText(
  agentName: string,
  event: { type: string; payload?: unknown } | null | undefined,
): string | null {
  if (!event) return null;
  const { exitCode, message } = (event.payload ?? {}) as { exitCode?: unknown; message?: unknown };
  const said = typeof message === 'string' && message.trim() ? message.trim() : null;
  switch (event.type) {
    case 'process_exited':
      if (exitCode === COMMAND_NOT_FOUND)
        return `${agentName} is not installed on the runner. Install it in Settings, or continue with another agent.`;
      return said ?? `${agentName} stopped with exit code ${String(exitCode ?? 'unknown')}.`;
    case 'waiting_input_timeout':
      return 'Nobody answered in time, so it was stopped.';
    case 'session_lost':
      return 'Its session ended when the runner restarted.';
    default:
      return said;
  }
}

type StatusRun = Pick<
  Run,
  'state' | 'stateChangedAt' | 'attention' | 'autoRetry' | 'cancelled' | 'handedOffTo' | 'ticketId'
> & { model?: Run['model']; contender?: Run['contender']; nextMessage?: Run['nextMessage'] };

/**
 * The one status people see (docs/DESIGN.md §3.4). Pure. `attention` is computed first and stays the
 * only judge of what needs a person, with one exception: a usage limit ends by itself, so it waits.
 */
export function computeStatus(run: StatusRun, facts: StatusFacts = NO_STATUS_FACTS): RunStatus {
  const changed = Date.parse(run.stateChangedAt);
  // What a person did counts for the finished turn they saw, not for a later one.
  const current = (at: Date | null) => at !== null && at.getTime() >= changed;
  const seen = current(facts.seenAt);
  const make = (
    kind: RunStatus['kind'],
    reason: RunStatus['reason'],
    extra: Partial<Pick<RunStatus, 'detail' | 'since' | 'until'>> = {},
  ): RunStatus => ({ kind, reason, detail: null, since: run.stateChangedAt, until: null, seen, ...extra });

  if (run.handedOffTo) return make('done', 'handed_off');
  // Of two agents on one task, the other result was kept; this one was stopped and removed.
  if (facts.resolution === 'not_kept') return make('done', 'not_kept');
  if (run.cancelled && !(run.state === 'done' && facts.stepFinished)) return make('done', 'stopped');
  const finished = run.state === 'done' || run.state === 'failed';
  if (finished && current(facts.resolvedAt) && facts.resolution)
    return make('done', facts.resolution, { since: facts.resolvedAt!.toISOString() });

  const attention = run.attention;
  if (attention && facts.reminder?.occurrence === attention.occurrence)
    return make('waiting', 'reminder', { detail: attention.detail, until: facts.reminder.at });
  if (attention && attention.reason !== 'rate_limited')
    return make('needs_you', attention.reason, {
      detail: attention.reason === 'failed' ? facts.failure : attention.detail,
      since: attention.since,
    });

  if (facts.finishing && (run.state === 'queued' || run.state === 'rate_limited'))
    return make('waiting', 'finishing');
  const until = facts.window ? facts.window.resumeAt.toISOString() : null;
  const limited = () =>
    isLocalModel(run.model)
      ? make('waiting', 'server_away', { detail: facts.window?.message ?? null, until })
      : make('waiting', 'usage_limit', { until });
  switch (run.state) {
    case 'queued':
      if (facts.window) return limited();
      return facts.serverBusy
        ? make('waiting', 'server_busy', { detail: facts.serverBusy })
        : make('waiting', 'slot');
    case 'rate_limited':
      return run.autoRetry ? make('waiting', 'retry', { until: run.autoRetry.at }) : limited();
    case 'starting':
      return make('working', 'starting');
    case 'working':
      return make('working', 'running');
    case 'waiting_input':
      // The session is open and was never told what to do (core sees no attention in it).
      return make('waiting', 'first_message');
    case 'failed':
      return make('done', 'failed_earlier');
    case 'done': {
      if (facts.mergedAutomatically)
        return make('done', 'merged_automatically', { since: facts.mergedAutomatically.toISOString() });
      if (facts.ticketRemoved) return make('done', 'closed');
      if (run.ticketId) {
        // The ticket decides whether its run is still open: Done, sent back or worked on by a newer run.
        if (facts.ticket && !facts.ticket.latest) return make('done', 'superseded');
        if (facts.ticket?.status !== 'review' && facts.ticket?.status !== 'in_progress')
          return make('done', 'closed');
      }
      // What a person wrote meanwhile is about to reach the agent.
      if (run.nextMessage && !run.nextMessage.error) return make('working', 'running');
      if (run.contender && run.ticketId)
        return facts.ticket?.status === 'review' ? make('ready', 'compare') : make('waiting', 'other_agent');
      if (facts.checking) return make('working', 'checks');
      // A prompt was typed into its session; the agent's own report of it is still on the way.
      if (facts.ticket?.status === 'in_progress') return make('working', 'running');
      return make('ready', 'finished');
    }
  }
}
