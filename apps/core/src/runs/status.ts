import {
  isLocalModel,
  PROJECT_COST_LIMIT,
  type Run,
  type RunCause,
  type RunStatus,
} from '@emberline/protocol';
import type { RunResolution, StoredReminder } from '../db/schema.js';

/** What the run's status needs beyond the run itself; loaded in batches by attachAttention. */
export interface StatusFacts {
  /** The run's ticket; undefined for a run without one. */
  ticket?: { status: string; latest: boolean };
  /** Its completion checks are due or running, or the agent was asked to fix what they found. */
  checking: boolean;
  /** When checks that could not run are tried again. */
  checksRetryAt?: string;
  /** When the pipeline merged it by itself since it finished; null when it did not. */
  mergedAutomatically: Date | null;
  /** Its work was merged by itself, or accepted without one: the factory then closes its session. */
  stepFinished: boolean;
  /** Its ticket was deleted after it finished. */
  ticketRemoved: boolean;
  /** Why it failed, as text for a person; null when nothing but the failure itself is known. */
  failure: string | null;
  /** What kept its agent from working, when a person can solve it. */
  cause?: RunCause | null;
  /** The open window that blocks the run's lane: a usage limit, or its model server not answering. */
  window: { resumeAt: Date; resetsAt: Date | null; message?: string | null } | null;
  /** Until when it waits for the monthly cost limit; null when it does not. */
  costsUntil: Date | null;
  /** Whether that is the project's own limit. */
  ofProjectLimit: boolean;
  /** The model server the run is for, when every place on it is taken; null for a run in the cloud. */
  serverBusy: string | null;
  /** A person let the agents finish: nothing new starts. */
  finishing: boolean;
  /** It has not begun, and waits for room on the server's disk. */
  waitsForDisk: boolean;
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
  costsUntil: null,
  ofProjectLimit: false,
  serverBusy: null,
  finishing: false,
  waitsForDisk: false,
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

/** An event that ended a run or a turn, as far as its cause is read. */
type FailureEvent = { type: string; payload?: unknown };

/** The exit code of agy's wrapper when agy is not signed in. */
const NOT_SIGNED_IN = 41;

const SIGN_IN =
  /\bnot (?:signed|logged) in\b|\brun [`'"]?\/login|log ?in (?:is )?required|unauthenticated|authentication[_ ](?:failed|error|required)|not able to authenticate|no authentication information|invalid[ _](?:x-)?api[-_ ]?key|(?:oauth|access|refresh|auth) token (?:has |is )?(?:been )?(?:expired|revoked|invalid)|(?:sign-?in|login|credentials) (?:has |have |is )?(?:been )?(?:expired|revoked)|\b401\b.{0,20}unauthori[sz]ed|unauthori[sz]ed.{0,20}\b401\b/i;
const NO_USAGE_LEFT =
  /credit balance|insufficient[_ ]quota|payment required|billing (?:hard limit|details|is not)/i;
const MODEL_GONE =
  /\bmodel\b[^\n]{0,80}(?:not found|does(?:n't| not) exist|(?:is )?not (?:available|supported|offered|recognized)|no longer (?:available|supported|offered)|has been (?:retired|deprecated))|(?:unknown|invalid|unsupported) model\b|model_not_found|issue with the selected model/i;
const SERVER_AWAY =
  /ECONNREFUSED|ETIMEDOUT|EHOSTUNREACH|ENOTFOUND|connection (?:refused|error)|fetch failed/i;

/** What a person can do something about, from how a run or a turn ended; null for any other failure. */
export function failureCause(event: FailureEvent | null | undefined, local: boolean): RunCause | null {
  if (!event) return null;
  if (event.type === 'agent_not_signed_in') return 'sign_in';
  if (event.type === 'local_model_refused') return 'model_server';
  if (event.type !== 'process_exited' && event.type !== 'StopFailure') return null;
  const payload = (event.payload ?? {}) as Record<string, unknown>;
  if (payload.exitCode === COMMAND_NOT_FOUND) return 'not_installed';
  const text = ['message', 'reason', 'error', 'error_details', 'last_assistant_message']
    .map((key) => payload[key])
    .filter((value) => typeof value === 'string')
    .join('\n');
  // A key or a limit of a model server of one's own is set where the server is.
  if (local)
    return SIGN_IN.test(text) || MODEL_GONE.test(text) || SERVER_AWAY.test(text) ? 'model_server' : null;
  if (payload.exitCode === NOT_SIGNED_IN || SIGN_IN.test(text)) return 'sign_in';
  if (NO_USAGE_LEFT.test(text)) return 'no_usage_left';
  return MODEL_GONE.test(text) ? 'model_gone' : null;
}

/** What happened and what helps, for a person who never opens a terminal. */
export function causeText(agentName: string, cause: RunCause): string {
  switch (cause) {
    case 'sign_in':
      return `${agentName} is not signed in, or its sign-in has expired. Sign in again, and this task goes on by itself.`;
    case 'not_installed':
      return `${agentName} is not installed on the runner. Install it in Settings, or continue with another agent.`;
    case 'no_usage_left':
      return `${agentName}'s account has no usage left. Continue with another agent, or add credit to the account and try again.`;
    case 'model_gone':
      return `${agentName} does not offer the chosen model any more. Continue with another agent or model.`;
    case 'model_server':
      return 'Your model server could not be used. Check that it is on and has the model, then try again.';
  }
}

/** What ended a failed run, in words: from its final event (attention's `failure` fact). */
export function failureText(agentName: string, event: FailureEvent | null | undefined): string | null {
  if (!event) return null;
  const { exitCode, message } = (event.payload ?? {}) as { exitCode?: unknown; message?: unknown };
  const said = typeof message === 'string' && message.trim() ? message.trim() : null;
  switch (event.type) {
    case 'process_exited':
      if (exitCode === COMMAND_NOT_FOUND) return causeText(agentName, 'not_installed');
      return said ?? `${agentName} stopped with exit code ${String(exitCode ?? 'unknown')}.`;
    case 'waiting_input_timeout':
      return 'Nobody answered in time, so it was stopped.';
    case 'session_lost':
      return said ?? 'Its session ended when the runner restarted.';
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
    extra: Partial<Pick<RunStatus, 'detail' | 'since' | 'until' | 'cause'>> = {},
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
      ...(facts.cause ? { cause: facts.cause } : {}),
    });

  if (facts.finishing && (run.state === 'queued' || run.state === 'rate_limited'))
    return make('waiting', 'finishing');
  if (facts.waitsForDisk) return make('waiting', 'disk');
  if (facts.costsUntil && (run.state === 'queued' || run.state === 'rate_limited'))
    return make('waiting', 'cost_limit', {
      until: facts.costsUntil.toISOString(),
      detail: facts.ofProjectLimit ? PROJECT_COST_LIMIT : null,
    });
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
      return run.autoRetry
        ? make('waiting', run.autoRetry.attempt === 0 ? 'goes_on' : 'retry', { until: run.autoRetry.at })
        : limited();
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
      if (facts.checking)
        return facts.checksRetryAt
          ? make('waiting', 'checks_retry', { until: facts.checksRetryAt })
          : make('working', 'checks');
      // A prompt was typed into its session; the agent's own report of it is still on the way.
      if (facts.ticket?.status === 'in_progress') return make('working', 'running');
      return make('ready', 'finished');
    }
  }
}
