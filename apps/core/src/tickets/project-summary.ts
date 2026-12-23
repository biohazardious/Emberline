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
import { and, asc, desc, eq, inArray, ne } from 'drizzle-orm';
import type { Db } from '../db/index.js';
import { readProjectSettings, writeProjectSettings } from '../db/project-settings.js';
import { runEvents, runs, tickets } from '../db/schema.js';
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
const clean = (text: string): string =>
  stripControlChars(text).replaceAll(new RegExp(ROUTE_TAG.source, 'gi'), '').trim();
const oneLine = (text: string, max: number): string => clipText(clean(text).replace(/\s+/g, ' '), max);
const taskLine = (task: { key: string; title: string }): string =>
  `- ${task.key} ${oneLine(task.title, TITLE_MAX)}`;

function finishedLine(task: FinishedTask, detailed: boolean): string {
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

type MergedTask = FinishedTask & { id: string; runId: string };

/** The run's last message, from its newest `Stop`. */
function lastMessage(db: Db, runId: string): FinishedTask['completion'] {
  const stop = db
    .select({ payload: runEvents.payload })
    .from(runEvents)
    .where(and(eq(runEvents.runId, runId), eq(runEvents.type, 'Stop')))
    .orderBy(desc(runEvents.id))
    .limit(1)
    .get();
  const said = (stop?.payload as { last_assistant_message?: unknown } | null)?.last_assistant_message;
  return typeof said === 'string' && said.trim() ? { summary: said, handoff: '' } : null;
}

/** Tasks whose work is in main now, the latest merge first. Planning tasks are left out: they build nothing. */
function mergedTasks(db: Db, projectId: string): MergedTask[] {
  const notes = db
    .select({
      id: tickets.id,
      key: tickets.key,
      title: tickets.title,
      completion: tickets.completion,
      runId: runs.id,
      type: runEvents.type,
    })
    .from(tickets)
    .innerJoin(runs, eq(runs.ticketId, tickets.id))
    .innerJoin(runEvents, eq(runEvents.runId, runs.id))
    .where(
      and(
        eq(tickets.projectId, projectId),
        eq(tickets.status, 'done'),
        ne(tickets.persona, 'product_owner'),
        inArray(runEvents.type, ['merged_to_main', 'merged_by_person', 'merge_undone', 'merge_restored']),
      ),
    )
    .orderBy(asc(runEvents.id))
    .all();
  const merged = new Map<string, MergedTask>();
  for (const { type, ...task } of notes) {
    merged.delete(task.id);
    if (type !== 'merge_undone') merged.set(task.id, task);
  }
  return [...merged.values()].reverse();
}

/** The project's summary as a starting task gets it; `leaveOut` are tasks its prompt already tells about. */
export function projectSummary(db: Db, projectId: string, leaveOut: readonly string[] = []): string {
  const told = ({ id }: { id: string }) => !leaveOut.includes(id);
  const inProgress = db
    .select({ id: tickets.id, key: tickets.key, title: tickets.title })
    .from(tickets)
    .where(and(eq(tickets.projectId, projectId), inArray(tickets.status, ['in_progress', 'review'])))
    .orderBy(asc(tickets.position))
    .all();
  return projectSummarySection({
    notes: readProjectSummary(db, projectId).notes,
    inProgress: inProgress.filter(told),
    finished: mergedTasks(db, projectId)
      .filter(told)
      .map((task, i) =>
        i < DETAILED && !task.completion ? { ...task, completion: lastMessage(db, task.runId) } : task,
      ),
  });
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

function averages(telemetry: RunTelemetry[]): ProjectSummaryAverages {
  const mean = (values: number[]) =>
    values.length === 0 ? null : Math.round(values.reduce((sum, v) => sum + v, 0) / values.length);
  const measured = telemetry.filter((t) => !t.isEstimated);
  return {
    runs: telemetry.length,
    toolCalls: mean(telemetry.map((t) => t.toolCalls)) ?? 0,
    measuredRuns: measured.length,
    tokens: mean(measured.map((t) => t.totalTokens)),
  };
}

/** Finished runs with and without the summary, per agent: agents differ far more than the summary could. */
export function compareProjectSummary(
  db: Db,
  projectId: string,
  telemetryOf: (runId: string) => RunTelemetry,
): ProjectSummaryComparison[] {
  const rows = db
    .select({ id: runs.id, agent: runs.agent, payload: runEvents.payload })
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
    .all();
  const agents = [...new Set(rows.map((r) => r.agent))].sort();
  return agents.map((agent) => {
    const of = (given: boolean) =>
      averages(
        rows
          .filter(
            (r) =>
              r.agent === agent && ((r.payload as { length?: number } | null)?.length ?? 0) > 0 === given,
          )
          .map((r) => telemetryOf(r.id)),
      );
    return { agent, with: of(true), without: of(false) };
  });
}
