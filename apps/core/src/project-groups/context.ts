/**
 * What a starting task is told about the other projects of its group. Core writes it from what is
 * stored already, so making it uses no model. It is written again right before the agent starts, so a
 * project that left the group meanwhile neither gets nor gives anything.
 */
import {
  GROUP_CONTEXT_HEADING,
  GROUP_CONTEXT_INTRO,
  GROUP_CONTEXT_MAX,
  hasGroupContext,
  previewUrlVariables,
  RUN_PROMPT_MAX,
  withoutGroupContext,
} from '@emberline/protocol';
import { eq, inArray } from 'drizzle-orm';
import type { Db } from '../db/index.js';
import { projects, tickets } from '../db/schema.js';
import { projectIsLocalOnly } from '../endpoints/local-only.js';
import { DEPENDENCY_SECTION_MAX, dependencyContextSection } from '../tickets/dependency-context.js';
import {
  clean,
  finishedLine,
  finishedTasks,
  includesProjectSummary,
  oneLine,
} from '../tickets/project-summary.js';
import { loadDependencies } from '../tickets/dependencies.js';
import { groupOf } from './store.js';

/** Finished tasks told of each project this one uses. */
const LATEST = 3;
const NAME_MAX = 60;

const RULES =
  'Your task comes first. When it needs them, you may read the finished code of these projects in the folders named below. Change files only in your own project: a change that another project needs is a task for that project, so say it in your handoff.';

const ADDRESSES =
  "A preview of this project runs with theirs, from main, and gets the address of each in the variable named with it. The address works in this project's server, not in a browser, so let the server pass the page's requests on. The variable is not set elsewhere, so keep a default.";

interface Related {
  line: string;
  latest: string[];
}

/** Lines that fit in `room`, joined; the first that does not fit ends it. */
function fitting(lines: readonly string[], room: number): string[] {
  let left = room;
  const kept: string[] = [];
  for (const line of lines) {
    left -= line.length + 1;
    if (left < 0) break;
    kept.push(line);
  }
  return kept;
}

/** The projects it uses with their latest work, one task of each in turn while there is room. */
function usedSection(used: readonly Related[], room: number): string {
  const heading = `### Projects this one uses\n\n${ADDRESSES}\n\n`;
  const kept = fitting(
    used.map((u) => u.line),
    room - heading.length,
  );
  if (kept.length === 0) return '';
  let left = room - heading.length - kept.join('\n').length;
  const blocks = kept.map((line) => [line]);
  for (let i = 0; i < LATEST; i += 1)
    for (const [at, block] of blocks.entries()) {
      const task = used[at]!.latest[i];
      if (task === undefined || task.length + 1 > left) continue;
      block.push(task);
      left -= task.length + 1;
    }
  return heading + blocks.map((b) => b.join('\n')).join('\n');
}

/** The group's notes, the projects this one uses and the others, within `max` characters. */
function memorySection(db: Db, projectId: string, leaveOut: readonly string[], max: number): string {
  const group = groupOf(db, projectId);
  if (!group) return '';
  const rows = new Map(
    db
      .select({ id: projects.id, name: projects.name, path: projects.path })
      .from(projects)
      .where(
        inArray(
          projects.id,
          group.projects.map((p) => p.projectId),
        ),
      )
      .all()
      .map((p) => [p.id, p]),
  );
  const variables = previewUrlVariables(
    group.projects.map((p) => ({ projectId: p.projectId, name: rows.get(p.projectId)!.name })),
  );
  const mayRead = readable(db, projectId);
  const own = group.projects.find((p) => p.projectId === projectId)!;
  const related = (member: (typeof group.projects)[number], used: boolean): Related => {
    const { id, name, path } = rows.get(member.projectId)!;
    const usesThis = member.uses.includes(projectId) ? ' (uses this project)' : '';
    const role = oneLine(member.role, 200);
    const line = `- ${oneLine(name, NAME_MAX)}${usesThis}${role && `: ${role}`}`;
    const end = /[.!?…]$/.test(line) ? '' : '.';
    if (!mayRead(id))
      return { line: `${line}${end} It allows only local models, so do not read its folder.`, latest: [] };
    const contract =
      used && member.contractFile
        ? ` Read \`${member.contractFile}\` in it before you rely on what it offers.`
        : '';
    const address = used ? ` Address: \`$${variables.get(id)!}\`.` : '';
    return {
      line: `${line}${end} Folder: \`${path}\`.${address}${contract}`,
      latest: used
        ? finishedTasks(db, id, leaveOut, LATEST)
            .slice(0, LATEST)
            .map((task) => finishedLine(task, true).replace(/^/gm, '  '))
        : [],
    };
  };
  const others = group.projects.filter((p) => p.projectId !== projectId);
  const parts: string[] = [];
  const room = () => max - parts.reduce((sum, part) => sum + part.length + 2, 0);
  const notes = clean(group.notes);
  if (notes)
    parts.push(
      `### Notes for every project of the group, from the owner (these win over the rest)\n\n${notes}`,
    );
  const used = usedSection(
    others.filter((p) => own.uses.includes(p.projectId)).map((p) => related(p, true)),
    room(),
  );
  if (used) parts.push(used);
  const heading = '### Other projects of the group\n\n';
  const rest = fitting(
    others.filter((p) => !own.uses.includes(p.projectId)).map((p) => related(p, false).line),
    room() - heading.length,
  );
  if (rest.length > 0) parts.push(heading + rest.join('\n'));
  return parts.join('\n\n');
}

/**
 * Whether an agent of `projectId` may be told what is in another project of its group. The work of a
 * project that allows only local models never goes to one that also uses the cloud.
 */
function readable(db: Db, projectId: string): (other: string) => boolean {
  const local = projectIsLocalOnly(db, projectId);
  return (other) => local || !projectIsLocalOnly(db, other);
}

/** The other projects of its group whose folders an agent of `projectId` may read now. */
export function readableProjects(db: Db, projectId: string): string[] {
  const others = groupOf(db, projectId)?.projects.map((p) => p.projectId) ?? [];
  return others.filter((id) => id !== projectId).filter(readable(db, projectId));
}

/** What the finished tasks of other projects handed over to the task that waited for them. */
function handedOver(db: Db, projectId: string, dependsOn: readonly string[], max: number): string {
  if (dependsOn.length === 0) return '';
  const members = new Set(groupOf(db, projectId)?.projects.map((p) => p.projectId));
  const mayRead = readable(db, projectId);
  const finished = db
    .select({
      projectId: tickets.projectId,
      project: projects.name,
      key: tickets.key,
      title: tickets.title,
      completion: tickets.completion,
    })
    .from(tickets)
    .innerJoin(projects, eq(projects.id, tickets.projectId))
    .where(inArray(tickets.id, [...dependsOn]))
    .all()
    .flatMap(({ completion, ...dep }) =>
      completion && dep.projectId !== projectId && members.has(dep.projectId) && mayRead(dep.projectId)
        ? [{ key: `${dep.key} (${oneLine(dep.project, NAME_MAX)})`, title: dep.title, completion }]
        : [],
    );
  return max > 0 ? dependencyContextSection(finished, Math.min(DEPENDENCY_SECTION_MAX, max)) : '';
}

/**
 * The last part of a task's prompt, at most `max` characters; empty for a project without a group.
 * What a finished dependency handed over always goes in; `memory` (the notes and the related work)
 * follows the switch of the project summary, and is left out when there is no room for it.
 */
export function groupContext(
  db: Db,
  projectId: string,
  opts: { dependsOn?: readonly string[]; leaveOut?: readonly string[]; memory: boolean; max?: number },
): string {
  const { dependsOn = [], leaveOut = [], memory, max = RUN_PROMPT_MAX } = opts;
  const opening = `${GROUP_CONTEXT_HEADING}\n\n${GROUP_CONTEXT_INTRO} ${RULES}`;
  const handed = handedOver(db, projectId, dependsOn, max - opening.length - 2);
  const told = memory
    ? memorySection(db, projectId, [...leaveOut, ...dependsOn], GROUP_CONTEXT_MAX - opening.length - 2)
    : '';
  const build = (...parts: string[]) => [opening, ...parts].filter(Boolean).join('\n\n');
  // The handoffs come last: their heading ranks above those of the notes and the projects.
  const whole = build(told, handed);
  if ((handed || told) && whole.length <= max) return whole;
  return handed ? build(handed) : '';
}

/** A stored prompt with what its project's group may tell it now, in place of what it was given when it was queued. */
export function withCurrentGroupContext(
  db: Db,
  run: { projectId: string; ticketId: string | null },
  prompt: string,
): string {
  if (!hasGroupContext(prompt)) return prompt;
  const task = withoutGroupContext(prompt);
  const ticket = run.ticketId
    ? db
        .select({ id: tickets.id, key: tickets.key, projectId: tickets.projectId })
        .from(tickets)
        .where(eq(tickets.id, run.ticketId))
        .get()
    : undefined;
  if (!ticket) return task;
  const now = groupContext(db, run.projectId, {
    dependsOn: loadDependencies(db, [ticket.id]).get(ticket.id)?.dependsOn ?? [],
    leaveOut: [ticket.id],
    memory: includesProjectSummary(db, ticket),
    max: RUN_PROMPT_MAX - task.length - 2,
  });
  return now ? `${task}\n\n${now}` : task;
}
