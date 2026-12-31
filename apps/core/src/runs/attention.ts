import { isPermissionNotification } from '@emberline/adapter-sdk';
import {
  HOLD_LABELS,
  holdLabelOf,
  isLocalModel,
  type Lane,
  laneCovers,
  laneOf,
  parseLocalModel,
  type Run,
  type RunAttention,
  tokenLimitDetail,
} from '@emberline/protocol';
import { inArray, isNull, sql } from 'drizzle-orm';
import { type Db, getSetting } from '../db/index.js';
import { quotaWindows, runs, tickets } from '../db/schema.js';
import { listEndpoints } from '../endpoints/store.js';
import { openBlockingCounts } from '../review/blocking.js';
import { clipText } from '../text/control-chars.js';
import { currentHold, decidePipelineOutcome, PIPELINE_OUTCOME_EVENTS } from './hold-outcome.js';
import { providerAdapter } from './providers.js';
import { causeText, computeStatus, failureCause, failureText } from './status.js';
import { waitsForDisk } from '../scheduler/disk-hold.js';
import { costHold, waitsForCosts } from '../usage/cost-hold.js';
import { readFinishing } from '../scheduler/finishing.js';
import { waitingBehind } from '../tickets/dependencies.js';

/** A failure stays in front of a person this long after the run ended. */
export const FAILURE_WINDOW_MS = 24 * 60 * 60_000;
/** A hold of a run without a ticket (no Review column to leave) stays this long after it was noted. */
export const HOLD_WINDOW_MS = 24 * 60 * 60_000;

/** One stored run event, as far as attention reads it. */
export interface AttentionEvent {
  id: number;
  ts: Date;
  type: string;
  payload: Record<string, unknown> | null;
}

/** The few latest events of one run that decide its attention. */
export interface AttentionFacts {
  /** Id of the event that moved the run into its current state (the newest one carrying a state). */
  enteredId: number | null;
  /** Notification / stall_detected / token_limit_reached / Stop / StopFailure events from that moment on, ascending. */
  waiting: AttentionEvent[];
  /** Pipeline notes (holds, merged_to_main) after the run's latest switch to `done`, ascending. */
  pipeline: AttentionEvent[];
  /** The event of the run's latest switch to `failed`. */
  failure: AttentionEvent | null;
}

type AttentionRun = Pick<
  Run,
  'id' | 'state' | 'lastEvent' | 'autoRetry' | 'cancelled' | 'handedOffTo' | 'endedAt' | 'stateChangedAt'
> & {
  ticketId?: string | null;
  permissionMode?: Run['permissionMode'];
};

/** A hold's payload; that of a run without changes says whether it could make any, also from before 0.19. */
export const holdPayload = (
  mode: Run['permissionMode'] | undefined,
  hold: { type: string; payload: Record<string, unknown> | null },
): Record<string, unknown> | null =>
  hold.type === 'no_changes' && mode === 'plan' ? { ...hold.payload, planOnly: true } : hold.payload;

/** Where a ticket run's ticket stands: a hold is attention only for its latest run while it is in Review. */
export interface AttentionTicket {
  inReview: boolean;
  /** Whether this run is the ticket's latest. */
  latest: boolean;
}

const WAITING_TYPES = ['Notification', 'stall_detected', 'token_limit_reached', 'Stop', 'StopFailure'];
/** States whose attention needs the run's events. */
const FACT_STATES: ReadonlySet<string> = new Set(['waiting_input', 'rate_limited', 'failed', 'done']);
/**
 * Settings key of the runs whose completion pipeline is due or going (JSON object: run id -> the
 * mode of its latest pass): set when a finished turn's settle wait or a pass starts, cleared when its
 * pass ends or the wait is dropped. What is left at start-up was cut off by the restart.
 */
export const PENDING_PIPELINES_KEY = 'factory.pendingPipelines';
/** Ids per statement; far below SQLite's variable limit. */
const CHUNK = 500;

/** The agent's message travels in every attention payload, so only its start does; the dialog has the rest. */
const DETAIL_MAX = 2000;

const message = (event: AttentionEvent | undefined): string | null => {
  const value = event?.payload?.message;
  return typeof value === 'string' && value.length > 0 ? value : null;
};

/**
 * The occurrence names the triggering event; without one (a run that never logged its state change)
 * it falls back to the state's time, which is just as stable across reads.
 */
const make = (
  run: AttentionRun,
  reason: RunAttention['reason'],
  detail: string | null,
  since: string,
  eventId: number | null,
) => ({
  reason,
  detail,
  since,
  occurrence: `${run.id}:${reason}:${eventId === null ? `t${Date.parse(run.stateChangedAt)}` : eventId}`,
});

/** The error that ended the turn after which the run waits; null when the agent itself stopped to ask. */
function turnError(facts: AttentionFacts | undefined): AttentionEvent | null {
  const entered = facts?.waiting.find((e) => e.id === facts.enteredId);
  if (entered?.type !== 'StopFailure') return null;
  return facts!.waiting.some((e) => e.type === 'Stop' && e.id > entered.id) ? null : entered;
}

const clipDetail = (text: string) => clipText(text, DETAIL_MAX);

/** The questions of the open picker a permission Notification was raised for, one per line; else null. */
function pickerQuestions(event: AttentionEvent): string | null {
  const ask = event.payload?.ask_user_question as { questions?: unknown } | undefined;
  const questions = Array.isArray(ask?.questions)
    ? ask.questions
        .map((q) => (q && typeof q === 'object' ? (q as { question?: unknown }).question : undefined))
        .filter((q): q is string => typeof q === 'string' && q.length > 0)
    : [];
  return questions.length > 0 ? questions.join('\n') : null;
}

/** Blockers of a `completion_blocked` note, joined into one text. */
function blockersOf(event: AttentionEvent): string | null {
  const raw = event.payload?.blockers;
  const list = Array.isArray(raw)
    ? raw.filter((b): b is string => typeof b === 'string' && b.length > 0)
    : [];
  return list.length > 0 ? list.join('\n') : null;
}

/**
 * What the run needs from a person, in the spec's rule order; null when nothing. Pure. `ticket` is
 * the run's ticket (unknown: the hold does not count) and only matters for a run with one.
 */
export function computeAttention(
  run: AttentionRun,
  facts: AttentionFacts | undefined,
  now = Date.now(),
  ticket?: AttentionTicket,
): RunAttention | null {
  switch (run.state) {
    case 'waiting_input': {
      if (run.lastEvent === 'SessionStart') return null;
      // One wait is one occurrence, anchored at the event that entered it (a Notification, a stall, a
      // StopFailure…): whatever arrives later in the same wait only decides the reason and the detail.
      const enteredId = facts?.enteredId ?? null;
      const waiting = facts?.waiting ?? [];
      const entered = waiting.find((e) => e.id === enteredId);
      // stateChangedAt is written with the entering event, so it is that event's time.
      const since = entered?.ts.toISOString() ?? run.stateChangedAt;
      const at = (reason: RunAttention['reason'], detail: string | null) =>
        make(run, reason, detail, since, enteredId);
      const stops = waiting.filter((e) => e.type === 'Stop');
      const latest = waiting.filter((e) => e.type !== 'Stop').at(-1);
      // A stall enters its own wait (from working); a later Notification of that wait takes over.
      if (latest?.type === 'token_limit_reached') {
        const { usedTokens, limitTokens } = latest.payload ?? {};
        return at(
          'token_limit',
          typeof usedTokens === 'number' && typeof limitTokens === 'number'
            ? tokenLimitDetail({ usedTokens, limitTokens })
            : null,
        );
      }
      if (latest?.type === 'stall_detected') return at('stalled', message(latest));
      const notifications = waiting.filter((e) => e.type === 'Notification');
      // A permission prompt anywhere in the wait makes it a permission; Claude's open question picker
      // raises one too, and its Notification carries the picker's questions (see RunService).
      const permission = notifications.find(
        (e) => isPermissionNotification(e.payload ?? {}) && !pickerQuestions(e),
      );
      if (permission) return at('permission', message(permission));
      // The picker is the agent's question until the turn ends (a Stop after it: its last message counts).
      const picker = notifications.findLast((e) => pickerQuestions(e) !== null);
      if (picker && !stops.some((s) => s.id > picker.id))
        return at('question', clipDetail(pickerQuestions(picker)!));
      // Claude's idle reminders say nothing new: the detail is the agent's own question, or the text
      // of the Notification that entered the wait.
      const asked = notifications.find((e) => e.payload?.notification_type !== 'idle_prompt' && message(e));
      // The agent's own words come first: its last message of this wait, else a Notification's text.
      const said = stops.at(-1)?.payload?.last_assistant_message;
      const trimmed = typeof said === 'string' ? said.trim() : '';
      const lastMessage = trimmed ? clipDetail(trimmed) : null;
      const error = turnError(facts)?.payload;
      const failed = [error?.last_assistant_message, error?.message, error?.error_details].find(
        (text): text is string => typeof text === 'string' && text.trim().length > 0,
      );
      return at(
        'question',
        lastMessage ??
          (failed ? clipDetail(failed.trim()) : null) ??
          message(asked ?? (entered?.type === 'Notification' ? entered : undefined)),
      );
    }
    case 'rate_limited':
      return run.autoRetry
        ? null
        : make(run, 'rate_limited', null, run.stateChangedAt, facts?.enteredId ?? null);
    case 'failed': {
      if (run.cancelled || run.handedOffTo) return null;
      const failure = facts?.failure ?? null;
      const endedAt = Date.parse(run.endedAt ?? failure?.ts.toISOString() ?? run.stateChangedAt);
      if (now - endedAt > FAILURE_WINDOW_MS) return null;
      return make(
        run,
        'failed',
        failure?.type ?? null,
        failure?.ts.toISOString() ?? run.endedAt ?? run.stateChangedAt,
        failure?.id ?? facts?.enteredId ?? null,
      );
    }
    case 'done': {
      const hold = currentHold(facts?.pipeline ?? []);
      if (!hold) return null;
      // A hold waits in Review: once the ticket moved on, or a newer run took it over, nobody is
      // asked any more. Without a ticket, it fades like a failure.
      if (run.ticketId ? !(ticket?.inReview && ticket.latest) : now - hold.ts.getTime() > HOLD_WINDOW_MS)
        return null;
      const since = hold.ts.toISOString();
      if (hold.type === 'completion_blocked') return make(run, 'blocked', blockersOf(hold), since, hold.id);
      return make(
        run,
        'held',
        Object.hasOwn(HOLD_LABELS, hold.type)
          ? holdLabelOf(hold.type, holdPayload(run.permissionMode, hold))
          : hold.type,
        since,
        hold.id,
      );
    }
    default:
      return null;
  }
}

/** Whether a done run's pipeline left it with no hold (a nudge in flight counts as held). */
const pipelineClear = (facts: AttentionFacts | undefined): boolean =>
  decidePipelineOutcome((facts?.pipeline ?? []).map((e) => e.type)) !== 'held';

interface Bounds {
  run_id: string;
  entered: number | null;
  last_done: number | null;
  last_failed: number | null;
}

/**
 * Per run: the newest state-changing event, the newest switch to `done` and to `failed`. Reads only
 * `state IS NOT NULL` events, through the partial index `run_events_state_idx`. The ids travel as
 * one JSON parameter: short SQL that builds and prepares in constant time however many runs.
 */
export const attentionBoundsQuery = (runIds: string[]) => sql`SELECT run_id,
    MAX(id) AS entered,
    MAX(CASE WHEN state = 'done' THEN id END) AS last_done,
    MAX(CASE WHEN state = 'failed' THEN id END) AS last_failed
  FROM run_events
  WHERE state IS NOT NULL AND run_id IN (SELECT value FROM json_each(${JSON.stringify(runIds)}))
  GROUP BY run_id`;

interface EventRow {
  id: number;
  run_id: string;
  ts: number;
  type: string;
  payload: string | null;
}

const parse = (raw: string | null): Record<string, unknown> | null => {
  if (!raw) return null;
  try {
    const value = JSON.parse(raw) as unknown;
    return value && typeof value === 'object' && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
};

/**
 * The events behind the attention of every given run, in a fixed number of statements however many
 * runs there are (two per chunk of 500): the state bounds per run, then the relevant events after them.
 */
export function loadAttentionFacts(db: Db, runIds: string[]): Map<string, AttentionFacts> {
  const facts = new Map<string, AttentionFacts>();
  const blank = (): AttentionFacts => ({ enteredId: null, waiting: [], pipeline: [], failure: null });
  for (let i = 0; i < runIds.length; i += CHUNK) {
    const ids = runIds.slice(i, i + CHUNK);
    const boundRows = db.all<Bounds>(attentionBoundsQuery(ids));
    if (boundRows.length === 0) continue;
    for (const b of boundRows) facts.set(b.run_id, { ...blank(), enteredId: b.entered });
    // The bounds travel back as one JSON parameter, so they are computed once.
    const bounds = JSON.stringify(boundRows.map((b) => [b.run_id, b.entered, b.last_done, b.last_failed]));
    const outcomeTypes = sql.join(
      PIPELINE_OUTCOME_EVENTS.map((t) => sql`${t}`),
      sql`, `,
    );
    const waitingTypes = sql.join(
      WAITING_TYPES.map((t) => sql`${t}`),
      sql`, `,
    );
    // One branch per condition with a fixed join order (CROSS JOIN), so the plan holds without table
    // statistics. After a bound, `run_events_run_idx` (run_id, id) reads only the few events since the
    // run's last state change (`+type` keeps the planner off one seek per type and run); a run never
    // `done` seeks its outcome notes by `run_events_type_run_idx`. UNION drops a doubly matched event.
    const columns = sql`e.id, e.run_id, e.ts, e.type, e.payload, b.entered, b.last_done, b.last_failed`;
    const rows = db.all<
      EventRow & { entered: number | null; last_done: number | null; last_failed: number | null }
    >(sql`
      WITH b(run_id, entered, last_done, last_failed) AS (
        SELECT value ->> 0, value ->> 1, value ->> 2, value ->> 3 FROM json_each(${bounds})
      )
      SELECT ${columns} FROM b CROSS JOIN run_events e
        WHERE e.run_id = b.run_id AND e.id >= COALESCE(b.entered, 0) AND +e.type IN (${waitingTypes})
      UNION
      SELECT ${columns} FROM b CROSS JOIN run_events e
        WHERE b.last_done IS NOT NULL AND e.run_id = b.run_id AND e.id > b.last_done
          AND +e.type IN (${outcomeTypes})
      UNION
      SELECT ${columns} FROM b CROSS JOIN run_events e
        WHERE b.last_done IS NULL AND e.run_id = b.run_id AND e.type IN (${outcomeTypes})
      UNION
      SELECT ${columns} FROM b CROSS JOIN run_events e WHERE e.id = b.last_failed
      ORDER BY 1`);
    for (const r of rows) {
      const f = facts.get(r.run_id);
      if (!f) continue;
      const event: AttentionEvent = { id: r.id, ts: new Date(r.ts), type: r.type, payload: parse(r.payload) };
      if (r.id === r.last_failed) f.failure = event;
      if (WAITING_TYPES.includes(r.type) && r.id >= (r.entered ?? 0)) f.waiting.push(event);
      if (PIPELINE_OUTCOME_EVENTS.includes(r.type) && r.id > (r.last_done ?? 0)) f.pipeline.push(event);
    }
  }
  return facts;
}

/**
 * Adds `attention`, `reviewReady` and `status` to the given runs with batched reads: one facts load
 * for all of them, one ticket lookup, one lookup of each ticket's latest run, one of what people did.
 */
export function attachAttention(
  db: Db,
  list: Run[],
  load: (ids: string[]) => Map<string, AttentionFacts> = (ids) => loadAttentionFacts(db, ids),
  now = Date.now(),
): Run[] {
  const needing = list.filter((r) => FACT_STATES.has(r.state)).map((r) => r.id);
  const facts = needing.length > 0 ? load(needing) : new Map<string, AttentionFacts>();

  const ticketIds = [
    ...new Set(list.filter((r) => r.state === 'done' && r.ticketId).map((r) => r.ticketId as string)),
  ];
  const status = new Map<string, string>();
  const latestRun = new Map<string, string>();
  for (let i = 0; i < ticketIds.length; i += CHUNK) {
    const ids = ticketIds.slice(i, i + CHUNK);
    for (const t of db
      .select({ id: tickets.id, status: tickets.status })
      .from(tickets)
      .where(inArray(tickets.id, ids))
      .all()) {
      status.set(t.id, t.status);
    }
    const rows = db
      .select({ id: runs.id, ticketId: runs.ticketId, createdAt: runs.createdAt })
      .from(runs)
      .where(inArray(runs.ticketId, ids))
      .all();
    const best = new Map<string, { id: string; at: number }>();
    for (const r of rows) {
      const cur = best.get(r.ticketId as string);
      if (!cur || r.createdAt.getTime() > cur.at || (r.createdAt.getTime() === cur.at && r.id > cur.id)) {
        best.set(r.ticketId as string, { id: r.id, at: r.createdAt.getTime() });
      }
    }
    for (const [ticketId, v] of best) latestRun.set(ticketId, v.id);
  }

  // Blocking review feedback keeps a run from being review-ready: one grouped query for all candidates.
  const candidates = list.filter((r) => r.state === 'done' && r.ticketId).map((r) => r.id);
  const blocking = candidates.length > 0 ? openBlockingCounts(db, candidates) : new Map<string, number>();

  // The rest of what `status` needs: people's marks on finished runs, open usage windows, due checks.
  const marks = new Map<
    string,
    Pick<typeof runs.$inferSelect, 'seenAt' | 'resolvedAt' | 'resolution' | 'reminder'>
  >();
  const marked = list.filter((r) => FACT_STATES.has(r.state) || r.state === 'failed').map((r) => r.id);
  for (let i = 0; i < marked.length; i += CHUNK) {
    for (const row of db
      .select({
        id: runs.id,
        seenAt: runs.seenAt,
        resolvedAt: runs.resolvedAt,
        resolution: runs.resolution,
        reminder: runs.reminder,
      })
      .from(runs)
      .where(inArray(runs.id, marked.slice(i, i + CHUNK)))
      .all())
      marks.set(row.id, row);
  }
  const limited = list.some((r) => r.state === 'queued' || r.state === 'rate_limited');
  const windows = limited
    ? db
        .select()
        .from(quotaWindows)
        .where(isNull(quotaWindows.resumedAt))
        .all()
        .filter((w) => w.resumeAt.getTime() > now)
    : [];
  const windowOf = (run: Run) => {
    const lane: Lane = laneOf(run);
    return (
      windows
        .filter((w) => laneCovers(w, lane))
        .sort((a, b) => b.resumeAt.getTime() - a.resumeAt.getTime())[0] ?? null
    );
  };
  const servers = list.some((r) => r.state === 'queued' && isLocalModel(r.model)) ? listEndpoints(db) : [];
  const finishing = readFinishing(db) !== null;
  const serverBusy = (run: Run) => {
    const id = run.state === 'queued' ? parseLocalModel(run.model)?.endpointId : undefined;
    const server = servers.find((s) => s.id === id);
    return server && server.busy >= server.maxParallel ? server.name : null;
  };
  const due = list.some((r) => r.state === 'done')
    ? getSetting<Record<string, { retryAt?: string } | null>>(db, PENDING_PIPELINES_KEY)
    : null;

  // Two agents on one task stand side by side: neither replaces the other.
  const isLatest = (run: Run) =>
    run.contender ? !run.handedOffTo : latestRun.get(run.ticketId as string) === run.id;

  const read = list.map((plain): Run => {
    const run = withReview(plain);
    const f = facts.get(run.id);
    const types = (f?.pipeline ?? []).map((e) => e.type);
    const outcome = decidePipelineOutcome(types);
    const mark = marks.get(run.id);
    const agentName = providerAdapter(run.agent).displayName;
    const cause = causeOf(run, f);
    return {
      ...run,
      status: computeStatus(run, {
        ...(run.ticketId && status.has(run.ticketId)
          ? {
              ticket: {
                status: status.get(run.ticketId) as string,
                latest: isLatest(run),
              },
            }
          : {}),
        // A hold that is nobody's to answer: the agent itself was asked to.
        checking:
          (outcome === 'held' && currentHold(f?.pipeline ?? []) === null) ||
          (outcome === null && Boolean(due && Object.hasOwn(due, run.id))),
        checksRetryAt: outcome === null ? due?.[run.id]?.retryAt : undefined,
        mergedAutomatically:
          outcome === 'merged'
            ? (f?.pipeline.findLast((e) => e.type === 'merged_to_main')?.ts ?? null)
            : null,
        stepFinished:
          outcome === 'merged' ||
          (outcome === null &&
            types.includes('completion_accepted') &&
            Boolean(run.ticketId) &&
            status.get(run.ticketId as string) === 'done'),
        ticketRemoved: types.includes('ticket_removed'),
        failure:
          // What core refuses to start says more than its kind does.
          cause && f?.failure?.type === 'process_exited'
            ? causeText(agentName, cause)
            : failureText(agentName, f?.failure),
        cause,
        window: windowOf(run),
        costsUntil: waitsForCosts(db, run, run.projectId),
        ofProjectLimit: costHold(db) === null,
        serverBusy: serverBusy(run),
        finishing,
        waitsForDisk: waitsForDisk(db, run),
        reminder: mark?.reminder && Date.parse(mark.reminder.at) > now ? mark.reminder : null,
        seenAt: mark?.seenAt ?? null,
        resolvedAt: mark?.resolvedAt ?? null,
        resolution: mark?.resolution ?? null,
      }),
    };
  });

  // What a person's answer or merge would let go on.
  const yours = (run: Run) =>
    run.ticketId !== null &&
    (['needs_you', 'ready'].includes(run.status.kind) || run.status.reason === 'reminder');
  const behind = waitingBehind(
    db,
    read.filter(yours).map((run) => run.ticketId as string),
  );
  return read.map((run) => {
    const holdsUp = yours(run) ? behind.get(run.ticketId as string) : undefined;
    return holdsUp ? { ...run, holdsUp } : run;
  });

  function causeOf(run: Run, f: AttentionFacts | undefined) {
    const event = run.state === 'failed' ? f?.failure : run.state === 'waiting_input' ? turnError(f) : null;
    return failureCause(event, isLocalModel(run.model));
  }

  function ticket(run: Run): AttentionTicket | undefined {
    return run.ticketId
      ? { inReview: status.get(run.ticketId) === 'review', latest: isLatest(run) }
      : undefined;
  }

  function withReview(run: Run): Run {
    const f = facts.get(run.id);
    const attention = computeAttention(run, f, now, ticket(run));
    const cause = attention?.reason === 'question' ? causeOf(run, f) : null;
    const own = ticket(run);
    return {
      ...run,
      attention:
        attention && cause
          ? { ...attention, detail: causeText(providerAdapter(run.agent).displayName, cause) }
          : attention,
      reviewReady:
        run.state === 'done' &&
        !run.contender &&
        own !== undefined &&
        own.inReview &&
        own.latest &&
        pipelineClear(f) &&
        !blocking.has(run.id),
    };
  }
}
