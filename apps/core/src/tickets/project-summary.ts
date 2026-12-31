/**
 * The project summary: what a starting task is told about the project as a whole. Core writes it from
 * what is stored already (the person's notes, the open tasks, and the summary and handoff each agent
 * left with its finished task), so making it uses no model.
 */
import {
  PROJECT_SUMMARY_HEADING,
  PROJECT_SUMMARY_MAX,
  type ProjectSummaryAverages,
  type ProjectSummaryComparison,
  ProjectSummarySettings,
  type RunTelemetry,
  type Ticket,
  type TicketCompletion,
} from '@emberline/protocol';
import { and, asc, desc, eq, inArray, isNotNull, ne, sql } from 'drizzle-orm';
import type { Db } from '../db/index.js';
import { readProjectSettings, writeProjectSettings } from '../db/project-settings.js';
import { removedRuns, runEvents, runs, tickets } from '../db/schema.js';
import { lastAgentMessage } from '../runs/newest-event.js';
import { SUMMARY_MERGE_NOTES } from '../runs/removed-runs.js';
import { ROUTE_TAG } from '../runs/route.js';
import { clipText, stripControlChars } from '../text/control-chars.js';

const SETTINGS_KEY = 'projectSummary';

/** Finished tasks told with their summary and handoff; older ones are a title. */
const DETAILED = 5;
const SUMMARY_MAX = 200;
const HANDOFF_MAX = 300;
const TITLE_MAX = 120;
const IN_PROGRESS_MAX = 8;
/** Newest finished runs that are compared. */
const COMPARED_RUNS = 200;

const INTRO =
  'Background that Emberline wrote from finished tasks, so you need not explore the project for it. Your task comes first. Where the code differs, the code is right.';

export interface FinishedTask {
  key: string;
  title: string;
  /** What its agent signalled, else its last message as the summary: only Claude Code signals. */
  completion: Pick<TicketCompletion, 'summary' | 'handoff'> | null;
}

/** No route tag: a run reads its agent and model from one in its prompt. */
export const clean = (text: string): string =>
  stripControlChars(text).replaceAll(new RegExp(ROUTE_TAG.source, 'gi'), '').trim();
export const oneLine = (text: string, max: number): string => clipText(clean(text).replace(/\s+/g, ' '), max);
const taskLine = (task: { key: string; title: string }): string =>
  `- ${task.key} ${oneLine(task.title, TITLE_MAX)}`;

export function finishedLine(task: FinishedTask, detailed: boolean): string {
  const summary = detailed ? oneLine(task.completion?.summary ?? '', SUMMARY_MAX) : '';
  const handoff = detailed ? oneLine(task.completion?.handoff ?? '', HANDOFF_MAX) : '';
  return [taskLine(task), summary && `: ${summary}`, handoff && `\n  Handoff: ${handoff}`].join('');
}

/** The section within `max` characters: notes, open tasks, then finished ones (newest first) while they fit. */
export function projectSummarySection(
  input: { notes: string; inProgress: { key: string; title: string }[]; finished: FinishedTask[] },
  max = PROJECT_SUMMARY_MAX,
): string {
  const notes = clean(input.notes);
  const open = input.inProgress.slice(0, IN_PROGRESS_MAX).map(taskLine);
  const parts = [`${PROJECT_SUMMARY_HEADING}\n\n${INTRO}`];
  if (notes) parts.push(`### Notes from the project's owner (these win over the rest)\n\n${notes}`);
  if (open.length > 0) parts.push(`### In progress in other worktrees\n\n${open.join('\n')}`);
  let text = parts.join('\n\n');
  const lines: string[] = [];
  let size = text.length + '\n\n### Finished, newest first\n'.length;
  for (const [i, task] of input.finished.entries()) {
    const line = finishedLine(task, i < DETAILED);
    if (size + 1 + line.length > max) break;
    lines.push(line);
    size += 1 + line.length;
  }
  if (lines.length > 0) text += `\n\n### Finished, newest first\n\n${lines.join('\n')}`;
  return notes || open.length > 0 || lines.length > 0 ? clipText(text, max) : '';
}

/** `lastMessage`: what its agent said last, read only when the task has no completion. */
type MergedTask = Omit<FinishedTask, 'completion'> & { id: string; lastMessage: () => string | null };

/**
 * The `limit` tasks whose work came into main last, the latest merge first. Planning tasks are left
 * out: they build nothing. The database sorts and cuts, so a long history is not read into memory.
 */
function mergedTasks(db: Db, projectId: string, limit: number): MergedTask[] {
  const notes = sql.join(
    SUMMARY_MERGE_NOTES.map((note) => sql`${note}`),
    sql`, `,
  );
  type Row = { id: string; key: string; title: string; at: number };
  const merged = db.all<Row & { runId: string; live: 0 | 1 }>(sql`
    WITH notes AS (
      SELECT ticket_id, run_id, merge_note AS type, merge_note_at AS at, 0 AS live, 0 AS event
        FROM removed_runs
        WHERE project_id = ${projectId} AND merge_note IS NOT NULL AND merge_note_at IS NOT NULL
      UNION ALL
      SELECT runs.ticket_id, runs.id, run_events.type, run_events.ts, 1, run_events.id
        FROM runs JOIN run_events ON run_events.run_id = runs.id
        WHERE runs.project_id = ${projectId} AND run_events.type IN (${notes})
    ), newest AS (
      SELECT *, row_number() OVER (PARTITION BY ticket_id ORDER BY at DESC, live DESC, event DESC) AS place
        FROM notes WHERE ticket_id IS NOT NULL
    )
    SELECT tickets.id, tickets.key, tickets.title, newest.at, newest.run_id AS runId, newest.live
      FROM newest JOIN tickets ON tickets.id = newest.ticket_id
      WHERE newest.place = 1 AND newest.type <> 'merge_undone' AND tickets.project_id = ${projectId}
        AND tickets.status = 'done' AND tickets.persona <> 'product_owner'
      ORDER BY newest.at DESC LIMIT ${limit}`);
  // Before 0.15 nothing was kept of a cleaned-up run. Only merged or dismissed work was cleaned up, and
  // an agent that signalled completion is the best sign left of the first.
  const signalled = db.all<Omit<Row, 'at'> & { at: string }>(sql`
    SELECT id, key, title, json_extract(completion, '$.at') AS at FROM tickets
      WHERE project_id = ${projectId} AND status = 'done' AND persona <> 'product_owner'
        AND json_extract(completion, '$.at') IS NOT NULL
        AND coalesce(json_array_length(completion, '$.blockers'), 0) = 0
        AND NOT EXISTS (SELECT 1 FROM runs WHERE runs.ticket_id = tickets.id)
        AND NOT EXISTS (SELECT 1 FROM removed_runs WHERE removed_runs.ticket_id = tickets.id)
      ORDER BY at DESC LIMIT ${limit}`);
  const removedMessage = (runId: string) =>
    db.select({ text: removedRuns.lastMessage }).from(removedRuns).where(eq(removedRuns.runId, runId)).get()
      ?.text ?? null;
  return [
    ...merged.map(({ runId, live, ...task }) => ({
      ...task,
      lastMessage: () => (live ? lastAgentMessage(db, runId) : removedMessage(runId)),
    })),
    ...signalled.map((task) => ({ ...task, at: Date.parse(task.at), lastMessage: () => null })),
  ]
    .sort((a, b) => b.at - a.at)
    .slice(0, limit);
}

/** More lines than this do not fit in a summary, however short they are. */
const LISTED = Math.ceil(PROJECT_SUMMARY_MAX / '- A-1 x\n'.length);

/** The tasks merged last, newest first; the first `detailed` with what their agents said about them. */
export function finishedTasks(
  db: Db,
  projectId: string,
  leaveOut: readonly string[],
  detailed = DETAILED,
): FinishedTask[] {
  return mergedTasks(db, projectId, LISTED + leaveOut.length)
    .filter(({ id }) => !leaveOut.includes(id))
    .slice(0, LISTED)
    .map(({ id, lastMessage, ...task }, i) => {
      if (i >= detailed) return { ...task, completion: null };
      const signalled = db
        .select({ completion: tickets.completion })
        .from(tickets)
        .where(eq(tickets.id, id))
        .get()?.completion;
      const said = signalled ? null : lastMessage();
      return { ...task, completion: signalled ?? (said ? { summary: said, handoff: '' } : null) };
    });
}

const tasksInProgress = (db: Db, projectId: string, leaveOut: readonly string[]) =>
  db
    .select({ id: tickets.id, key: tickets.key, title: tickets.title })
    .from(tickets)
    .where(and(eq(tickets.projectId, projectId), inArray(tickets.status, ['in_progress', 'review'])))
    .orderBy(asc(tickets.position))
    .all()
    .filter(({ id }) => !leaveOut.includes(id));

/** The project's summary as a starting task gets it; `leaveOut` are tasks its prompt already tells about. */
export function projectSummary(db: Db, projectId: string, leaveOut: readonly string[] = []): string {
  return projectSummarySection({
    notes: readProjectSummary(db, projectId).notes,
    inProgress: tasksInProgress(db, projectId, leaveOut),
    finished: finishedTasks(db, projectId, leaveOut),
  });
}

/** Whether {@link projectSummary} has anything to tell, without writing it. */
export function hasProjectSummary(db: Db, projectId: string, leaveOut: readonly string[]): boolean {
  return (
    clean(readProjectSummary(db, projectId).notes) !== '' ||
    tasksInProgress(db, projectId, leaveOut).length > 0 ||
    mergedTasks(db, projectId, 1 + leaveOut.length).some(({ id }) => !leaveOut.includes(id))
  );
}

export function readProjectSummary(db: Db, projectId: string): ProjectSummarySettings {
  const parsed = ProjectSummarySettings.safeParse(readProjectSettings(db, projectId)[SETTINGS_KEY] ?? {});
  return parsed.success ? parsed.data : ProjectSummarySettings.parse({});
}

export function writeProjectSummary(db: Db, projectId: string, patch: Partial<ProjectSummarySettings>): void {
  writeProjectSettings(db, projectId, {
    [SETTINGS_KEY]: { ...readProjectSummary(db, projectId), ...patch },
  });
}

/** Whether this task gets the summary. By its number for `half`, so starting it again changes nothing. */
export function includesProjectSummary(db: Db, ticket: Pick<Ticket, 'projectId' | 'key'>): boolean {
  const { mode } = readProjectSummary(db, ticket.projectId);
  return mode === 'half' ? Number(/\d+$/.exec(ticket.key)?.[0] ?? 0) % 2 === 0 : mode === 'on';
}

type RunFigures = Pick<RunTelemetry, 'toolCalls' | 'isEstimated'> & { tokens: number };

function averages(figures: RunFigures[]): ProjectSummaryAverages {
  const mean = (values: number[]) =>
    values.length === 0 ? null : Math.round(values.reduce((sum, v) => sum + v, 0) / values.length);
  const measured = figures.filter((f) => !f.isEstimated);
  return {
    runs: figures.length,
    toolCalls: mean(figures.map((f) => f.toolCalls)) ?? 0,
    measuredRuns: measured.length,
    tokens: mean(measured.map((f) => f.tokens)),
  };
}

/** Finished runs with and without the summary, per agent: agents differ far more than the summary could. */
export function compareProjectSummary(
  db: Db,
  projectId: string,
  telemetryOf: (runIds: string[]) => Map<string, RunTelemetry>,
): ProjectSummaryComparison[] {
  const live = db
    .select({ id: runs.id, agent: runs.agent, createdAt: runs.createdAt, payload: runEvents.payload })
    .from(runs)
    .innerJoin(runEvents, eq(runEvents.runId, runs.id))
    .where(
      and(
        eq(runs.projectId, projectId),
        eq(runs.state, 'done'),
        ne(runs.persona, 'product_owner'),
        eq(runEvents.type, 'project_summary'),
      ),
    )
    .orderBy(desc(runs.createdAt))
    .limit(COMPARED_RUNS)
    .all()
    .map(({ payload, ...run }) => ({
      ...run,
      given: ((payload as { length?: number } | null)?.length ?? 0) > 0,
      figures: null,
    }));
  const removed = db
    .select()
    .from(removedRuns)
    .where(
      and(
        eq(removedRuns.projectId, projectId),
        eq(removedRuns.state, 'done'),
        ne(removedRuns.persona, 'product_owner'),
        isNotNull(removedRuns.summaryLength),
      ),
    )
    .orderBy(desc(removedRuns.createdAt))
    .limit(COMPARED_RUNS)
    .all()
    .map((run) => ({
      id: run.runId,
      agent: run.agent,
      createdAt: run.createdAt,
      given: (run.summaryLength ?? 0) > 0,
      figures: { ...run, tokens: run.inputTokens + run.outputTokens + run.cachedTokens },
    }));
  const rows = [...live, ...removed]
    .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())
    .slice(0, COMPARED_RUNS);
  const measured = telemetryOf(rows.flatMap((r) => (r.figures ? [] : [r.id])));
  const figuresOf = ({ id, figures }: (typeof rows)[number]): RunFigures[] => {
    const telemetry = measured.get(id);
    return figures ? [figures] : telemetry ? [{ ...telemetry, tokens: telemetry.totalTokens }] : [];
  };
  const agents = [...new Set(rows.map((r) => r.agent))].sort();
  return agents.map((agent) => {
    const of = (given: boolean) =>
      averages(rows.filter((r) => r.agent === agent && r.given === given).flatMap(figuresOf));
    return { agent, with: of(true), without: of(false) };
  });
}
