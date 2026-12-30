/**
 * One feature planned across a group. A product owner's task in one of the projects writes the tasks
 * for all of them; Emberline keeps them as a proposal and creates nothing before a person agrees.
 */
import {
  type GroupPlan,
  type GroupPlanFile,
  type GroupPlanTask,
  normalizeTicketRef,
  type ProjectGroup,
  type TicketStatus,
} from '@emberline/protocol';
import { and, asc, desc, eq, inArray, isNull, ne } from 'drizzle-orm';
import type { Db } from '../db/index.js';
import { archivedProjects } from '../project-archive.js';
import { groupPlans, projects, tickets } from '../db/schema.js';
import { projectIsLocalOnly } from '../endpoints/local-only.js';
import { conflict } from '../errors.js';
import { specialistLines } from '../factory/orchestration.js';
import {
  defaultTierEdges,
  type Edge,
  normalizeTicketTitle,
  projectEdges,
  wouldCreateCycle,
} from '../tickets/dependencies.js';
import { oneLine } from '../tickets/project-summary.js';
import { getGroup, groupOf } from './store.js';

type Drafts = GroupPlanFile['tickets'];
type PlanRow = typeof groupPlans.$inferSelect;

const FILE = '.emberline/new-tickets.json';

/** What the planner is asked for; the projects themselves are told when its task starts. */
export function buildGroupPlanPrompt(request: string, files = ''): string {
  return `## Plan one feature across several projects

Request:
"""
${request.trim()}
"""
${files.trim() ? `\n${files.trim()}\n` : ''}
You are the product owner of a group of projects that make one product. Each project has its own Git repository, and an agent works in one project only. Split the request into tasks for the projects it concerns. **You only plan: change no file but \`${FILE}\`.** A person reads the plan and decides; nothing starts before that.

1. Read what you need of the projects listed under \`## Projects of the group\` at the end: their \`PROJECT.md\`, the file that describes what a project offers, and the code the request touches. Only read in their folders.
2. Write \`${FILE}\` in your working directory:
   \`\`\`json
   {
     "tickets": [
       { "ref": "api-dates", "project": "order-api", "title": "Return delivery dates with each order", "persona": "coder", "body": "## Objective\\n...\\n\\n## Target Files\\n- src/orders/**\\n\\n## Acceptance Criteria\\n- ..." },
       { "ref": "checkout-dates", "project": "web-shop", "title": "Show delivery dates at checkout", "persona": "ui_ux", "dependsOn": ["api-dates"], "body": "..." }
     ]
   }
   \`\`\`
   - \`project\`: the short name in backticks from the list. Give work only to projects that need a change; most requests need few of them.
   - \`persona\`, one of:
${specialistLines()}
   - \`ref\`: a short unique name (lowercase letters, digits, hyphens). \`dependsOn\`: the refs of the tasks that must be merged first, also those of other projects. A task that exists already is named \`project/KEY\`, as in the list.
   - **Order:** the project that offers something changes first, and with it the file that describes what it offers; the projects that use it wait for that task. Work that needs nothing from another task gets no \`dependsOn\`, so it can run at the same time. No circles.
   - \`body\`: everything the agent needs, because it sees neither this plan nor the other tasks: the objective, \`## Target Files\` (paths in that project, one per line, globs allowed) and \`## Acceptance Criteria\`. When projects meet, write the agreed names, fields, types and addresses into the tasks on both sides, word for word the same.
   - Few tasks of a sensible size, at most 60. Two tasks of one project that edit the same file need a \`dependsOn\` between them.
   - No second task for a change that a listed one covers.
   - When files are attached above, copy the paths of those a task needs into its \`body\`.
3. Do not ask questions: choose the simplest way that fits the projects, and end with two or three sentences on the plan and what you assumed.

Emberline takes the file away when you stop. When the person asks for changes to the plan, write the whole file again with every task.`;
}

/** Lines that fit in `room`, and how many did not. */
function take(lines: readonly string[], room: number): string[] {
  const kept: string[] = [];
  let left = room;
  for (const [i, line] of lines.entries()) {
    const more = `- … and ${lines.length - i} more`;
    if (line.length + 1 > left - (i === lines.length - 1 ? 0 : more.length + 1)) {
      if (more.length + 1 <= left) kept.push(more);
      break;
    }
    kept.push(line);
    left -= line.length + 1;
  }
  return kept;
}

const OPEN_ORDER = ['in_progress', 'review', 'ready', 'backlog', 'done'];
const TASKS_MAX = 5_000;

/** The projects and the tasks there are, for the planner's prompt; at most `max` characters. */
export function groupPlanContext(db: Db, projectId: string, leaveOut: string, max: number): string {
  const group = groupOf(db, projectId);
  if (!group) return '';
  const rows = projectRows(db, group);
  const local = projectIsLocalOnly(db, projectId);
  const mayRead = (id: string) => local || !projectIsLocalOnly(db, id);
  const slug = (id: string) => rows.get(id)!.slug;
  const line = (p: ProjectGroup['projects'][number], short: boolean) => {
    const { name, path } = rows.get(p.projectId)!;
    const uses = p.uses.length > 0 ? ` Uses ${p.uses.map((id) => `\`${slug(id)}\``).join(', ')}.` : '';
    const folder = mayRead(p.projectId)
      ? ` Folder: \`${path}\`.${p.contractFile && !short ? ` What it offers: \`${p.contractFile}\`.` : ''}`
      : ' It allows only local models, so do not read its folder.';
    const role = short ? '' : oneLine(p.role, 200);
    return `- \`${slug(p.projectId)}\` (${oneLine(name, 60)})${role && `: ${role.replace(/[.]$/, '')}`}.${uses}${folder}`;
  };
  const opening = '## Projects of the group\n\n';
  const full = group.projects.map((p) => line(p, false));
  const room = max - opening.length;
  const fits = full.join('\n').length <= room;
  const list = take(fits ? full : group.projects.map((p) => line(p, true)), room).join('\n');
  if (!list) return '';
  const told = opening + list;
  const heading = '\n\n## Tasks there are already\n\n';
  const known = db
    .select({
      projectId: tickets.projectId,
      key: tickets.key,
      title: tickets.title,
      status: tickets.status,
    })
    .from(tickets)
    .where(
      and(
        inArray(tickets.projectId, group.projects.map((p) => p.projectId).filter(mayRead)),
        ne(tickets.id, leaveOut),
      ),
    )
    .orderBy(desc(tickets.createdAt))
    .all()
    .sort((a, b) => OPEN_ORDER.indexOf(a.status) - OPEN_ORDER.indexOf(b.status))
    .map((x) => `- ${slug(x.projectId)}/${x.key} [${x.status.replace('_', ' ')}] ${oneLine(x.title, 200)}`);
  const tasks = take(known, Math.min(TASKS_MAX, max - told.length - heading.length)).join('\n');
  return tasks ? `${told}${heading}${tasks}` : told;
}

function projectRows(db: Db, group: ProjectGroup) {
  const ids = group.projects.map((p) => p.projectId);
  return new Map(
    db
      .select({ id: projects.id, slug: projects.slug, name: projects.name, path: projects.path })
      .from(projects)
      .where(inArray(projects.id, ids))
      .all()
      .map((p) => [p.id, p]),
  );
}

/**
 * The project whose agent makes the plan: the one that uses the most others, as it is closest to the
 * whole product. Never one for local models only while another is not: what its agent reads there
 * would end up in the tasks of the others.
 */
export function planningProject(db: Db, group: ProjectGroup): string {
  const archived = archivedProjects(db);
  const [first] = group.projects
    .filter((p) => !archived.has(p.projectId))
    .sort(
      (a, b) =>
        Number(projectIsLocalOnly(db, a.projectId)) - Number(projectIsLocalOnly(db, b.projectId)) ||
        b.uses.length - a.uses.length,
    );
  if (!first)
    throw conflict(
      group.projects.length > 0
        ? 'Every project of this group is archived.'
        : 'This group has no projects yet.',
    );
  return first.projectId;
}

/** The drafts as a proposal; `problem` says in the agent's words what makes the file unusable. */
export function readPlan(
  db: Db,
  group: ProjectGroup,
  drafts: Drafts,
): { tasks: GroupPlanTask[]; problem: string | null; dropped: string[] } {
  const rows = [...projectRows(db, group).values()];
  const projectOf = (name: string) => {
    const wanted = name.trim().toLowerCase();
    return (
      rows.find((p) => p.slug.toLowerCase() === wanted || p.id === name) ??
      rows.find((p) => p.name.toLowerCase() === wanted)
    );
  };
  const unknown = [...new Set(drafts.map((d) => d.project).filter((name) => !projectOf(name)))];
  if (unknown.length > 0)
    return {
      tasks: [],
      problem: `the group has no project ${unknown.map((n) => `"${oneLine(n, 60)}"`).join(', ')}; its projects are ${rows.map((p) => p.slug).join(', ')}`,
      dropped: [],
    };

  const existing = db
    .select({
      id: tickets.id,
      projectId: tickets.projectId,
      key: tickets.key,
      title: tickets.title,
      status: tickets.status,
    })
    .from(tickets)
    .where(
      inArray(
        tickets.projectId,
        rows.map((p) => p.id),
      ),
    )
    .all();
  /** Of a ref or a task's name: the id it stands for, in the plan or on a board. */
  const refs = new Map<string, string>();
  const tasks: (GroupPlanTask & { wants: string[] })[] = [];
  const titles = new Map<string, string>();
  const dropped: string[] = [];
  for (const t of existing)
    if (t.status !== 'done') titles.set(`${t.projectId} ${normalizeTicketTitle(t.title)}`, t.id);
  for (const [i, draft] of drafts.entries()) {
    const projectId = projectOf(draft.project)!.id;
    const title = `${projectId} ${normalizeTicketTitle(draft.title)}`;
    const same = titles.get(title);
    const id = same ?? `task-${i + 1}`;
    if (draft.ref && !refs.has(draft.ref)) refs.set(draft.ref, id);
    if (same) {
      dropped.push(`"${draft.title}" exists already`);
      continue;
    }
    titles.set(title, id);
    tasks.push({
      id,
      projectId,
      title: draft.title,
      body: draft.body,
      persona: draft.persona,
      priority: draft.priority,
      after: [],
      waitsFor: [],
      wants: draft.dependsOn ?? [],
    });
  }
  const onBoard = (name: string, projectId: string) => {
    const [, project, key] = /^(?:(.+)\/)?([^/]+)$/.exec(name.trim()) ?? [];
    const hits = existing.filter((t) => t.key.toUpperCase() === key?.toUpperCase());
    if (project) return hits.find((t) => t.projectId === projectOf(project)?.id)?.id;
    return hits.find((t) => t.projectId === projectId)?.id ?? (hits.length === 1 ? hits[0]!.id : undefined);
  };
  const edges: Edge[] = [];
  const stored = projectEdges(db, rows[0]!.id);
  for (const task of tasks)
    for (const name of task.wants) {
      const dependsOnId =
        refs.get(name) ?? refs.get(normalizeTicketRef(name) ?? '') ?? onBoard(name, task.projectId);
      const edge = dependsOnId && { ticketId: task.id, dependsOnId };
      if (!edge) dropped.push(`"${task.title}" waits for "${name}", which does not exist`);
      else if (wouldCreateCycle([...stored, ...edges], edge))
        dropped.push(`"${task.title}" and "${name}" would wait for each other`);
      else edges.push(edge);
    }
  // A plan that names no order at all gets the usual one inside each project.
  if (!tasks.some((task) => task.wants.length > 0))
    for (const { id } of rows) edges.push(...defaultTierEdges(tasks.filter((x) => x.projectId === id)));
  const planned = new Set(tasks.map((x) => x.id));
  const result = tasks.map(({ wants: _wants, ...task }) => {
    const needs = [...new Set(edges.filter((e) => e.ticketId === task.id).map((e) => e.dependsOnId))];
    return {
      ...task,
      after: needs.filter((id) => planned.has(id)),
      waitsFor: needs.filter((id) => !planned.has(id)),
    };
  });
  return { tasks: inOrder(result), problem: null, dropped };
}

/** Each task after those it waits for, else as the agent wrote them. */
function inOrder(tasks: readonly GroupPlanTask[]): GroupPlanTask[] {
  const byId = new Map(tasks.map((t) => [t.id, t]));
  const placed = new Set<GroupPlanTask>();
  const place = (task: GroupPlanTask) => {
    if (placed.has(task)) return;
    for (const id of task.after) place(byId.get(id)!);
    placed.add(task);
  };
  tasks.forEach(place);
  return [...placed];
}

/** Of `chosen`, each with what it waits for among them; what a task left out waited for takes its place. */
export function chosenTasks(tasks: readonly GroupPlanTask[], chosen: ReadonlySet<string>): GroupPlanTask[] {
  const byId = new Map(tasks.map((t) => [t.id, t]));
  const needs = (task: GroupPlanTask): Pick<GroupPlanTask, 'after' | 'waitsFor'> => {
    const left = task.after.filter((id) => !chosen.has(id)).map((id) => needs(byId.get(id)!));
    return {
      after: [...new Set([...task.after.filter((id) => chosen.has(id)), ...left.flatMap((n) => n.after)])],
      waitsFor: [...new Set([...task.waitsFor, ...left.flatMap((n) => n.waitsFor)])],
    };
  };
  return tasks.filter((t) => chosen.has(t.id)).map((t) => ({ ...t, ...needs(t) }));
}

export const planOf = (db: Db, ticketId: string): PlanRow | undefined =>
  db.select().from(groupPlans).where(eq(groupPlans.ticketId, ticketId)).get();

export function addPlan(db: Db, ticketId: string, groupId: string): void {
  db.insert(groupPlans).values({ ticketId, groupId, createdAt: new Date() }).run();
}

/** Keeps what the agent proposed; new tasks after a decision are a new proposal. */
export function proposePlan(db: Db, ticketId: string, tasks: GroupPlanTask[]): void {
  db.update(groupPlans).set({ tasks, decision: null }).where(eq(groupPlans.ticketId, ticketId)).run();
}

export function decidePlan(db: Db, ticketId: string, decision: 'added' | 'dismissed'): void {
  db.update(groupPlans).set({ decision }).where(eq(groupPlans.ticketId, ticketId)).run();
}

/** The group's plans no one decided on yet, oldest first; `stateOf` says how far the agent is. */
export function openPlans(
  db: Db,
  groupId: string,
  stateOf: (ticketId: string) => { runId: string | null; status: 'saved' | 'planning' | 'stopped' },
): GroupPlan[] {
  getGroup(db, groupId);
  return db
    .select({ plan: groupPlans, ticket: tickets })
    .from(groupPlans)
    .innerJoin(tickets, eq(tickets.id, groupPlans.ticketId))
    .where(and(eq(groupPlans.groupId, groupId), isNull(groupPlans.decision)))
    .orderBy(asc(groupPlans.createdAt))
    .all()
    .flatMap(({ plan, ticket }): GroupPlan[] => {
      const tasks = plan.tasks ?? [];
      // Closed by hand without a plan: nothing is open here.
      if (ticket.status === 'done' && tasks.length === 0) return [];
      const { runId, status } = stateOf(ticket.id);
      const waits = new Set(tasks.flatMap((x) => x.waitsFor));
      return [
        {
          ticketId: ticket.id,
          projectId: ticket.projectId,
          key: ticket.key,
          title: ticket.title.replace(/^Plan: /, ''),
          runId,
          status: status !== 'stopped' ? status : tasks.length > 0 ? 'proposed' : 'empty',
          tasks,
          waitsFor:
            waits.size === 0
              ? []
              : db
                  .select({
                    id: tickets.id,
                    projectId: tickets.projectId,
                    key: tickets.key,
                    title: tickets.title,
                    status: tickets.status,
                  })
                  .from(tickets)
                  .where(inArray(tickets.id, [...waits]))
                  .all()
                  .map((x) => ({ ...x, status: x.status as TicketStatus })),
        },
      ];
    });
}
