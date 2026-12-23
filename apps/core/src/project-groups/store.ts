/** Groups of projects that belong to one product: which projects, and what the person said about them. */
import { randomUUID } from 'node:crypto';
import {
  type CreateProjectGroupBody,
  type CrossProjectWait,
  GROUP_ROLE_MAX,
  GROUP_WAITS_CODE,
  type GroupTicket,
  type ProjectGroup,
  type TicketStatus,
  UpdateProjectGroupBody,
  UpdateProjectGroupMemberBody,
} from '@emberline/protocol';
import { alias } from 'drizzle-orm/sqlite-core';
import { asc, eq, inArray, or } from 'drizzle-orm';
import type { Db } from '../db/index.js';
import {
  projectGroupMembers,
  projectGroups,
  projectGroupUses,
  projects,
  ticketDependencies,
  tickets,
} from '../db/schema.js';
import { badRequest, conflict, HttpError, notFound } from '../errors.js';
import { clipText, stripControlChars } from '../text/control-chars.js';
import { type Edge, loadDependencies } from '../tickets/dependencies.js';

const oneLine = (text: string): string => stripControlChars(text).replace(/\s+/g, ' ').trim();

export function listGroups(db: Db): ProjectGroup[] {
  const members = db
    .select()
    .from(projectGroupMembers)
    .orderBy(asc(projectGroupMembers.addedAt), asc(projectGroupMembers.projectId))
    .all();
  const uses = db.select().from(projectGroupUses).all();
  return db
    .select()
    .from(projectGroups)
    .orderBy(asc(projectGroups.createdAt))
    .all()
    .map((group) => ({
      id: group.id,
      name: group.name,
      notes: group.notes,
      createdAt: group.createdAt.toISOString(),
      projects: members
        .filter((m) => m.groupId === group.id)
        .map(({ projectId, role, contractFile }) => ({
          projectId,
          role,
          contractFile,
          uses: uses.filter((u) => u.projectId === projectId).map((u) => u.usesId),
        })),
    }));
}

export function getGroup(db: Db, id: string): ProjectGroup {
  const group = listGroups(db).find((g) => g.id === id);
  if (!group) throw notFound('no such group');
  return group;
}

export const groupOf = (db: Db, projectId: string): ProjectGroup | undefined =>
  listGroups(db).find((g) => g.projects.some((p) => p.projectId === projectId));

/** Adds projects, each with its own description as the first word on what it is for. */
function addMembers(db: Db, groupId: string, projectIds: readonly string[]): void {
  if (projectIds.length === 0) return;
  const rows = db
    .select({ id: projects.id, name: projects.name, description: projects.description })
    .from(projects)
    .where(inArray(projects.id, [...projectIds]))
    .all();
  if (rows.length < projectIds.length) throw notFound('no such project');
  const taken = db
    .select({ projectId: projectGroupMembers.projectId, group: projectGroups.name })
    .from(projectGroupMembers)
    .innerJoin(projectGroups, eq(projectGroups.id, projectGroupMembers.groupId))
    .where(inArray(projectGroupMembers.projectId, [...projectIds]))
    .get();
  if (taken) {
    const name = rows.find((p) => p.id === taken.projectId)!.name;
    throw conflict(`${name} is already in the group ${taken.group}.`, 'project_in_group');
  }
  const addedAt = new Date();
  db.insert(projectGroupMembers)
    .values(
      projectIds.map((projectId) => ({
        projectId,
        groupId,
        role: clipText(oneLine(rows.find((p) => p.id === projectId)!.description), GROUP_ROLE_MAX),
        addedAt,
      })),
    )
    .run();
}

export function createGroup(db: Db, body: CreateProjectGroupBody): ProjectGroup {
  const id = randomUUID();
  db.transaction(() => {
    db.insert(projectGroups)
      .values({ id, name: oneLine(body.name), createdAt: new Date() })
      .run();
    addMembers(db, id, [...new Set(body.projectIds)]);
  });
  return getGroup(db, id);
}

/** Dependencies between a task of `projectIds` and one outside them, and how many of those still hold a task back. */
function crossEdges(db: Db, projectIds: readonly string[], waitingOnly: boolean) {
  const waiting = alias(tickets, 'waiting');
  const target = alias(tickets, 'target');
  const waitingProject = alias(projects, 'waiting_project');
  const targetProject = alias(projects, 'target_project');
  const inTarget = inArray(target.projectId, [...projectIds]);
  return db
    .select({
      ticketId: waiting.id,
      key: waiting.key,
      title: waiting.title,
      status: waiting.status,
      projectId: waiting.projectId,
      project: waitingProject.name,
      dependsOnId: target.id,
      dependsOnKey: target.key,
      dependsOnStatus: target.status,
      dependsOnProjectId: target.projectId,
      dependsOnProject: targetProject.name,
    })
    .from(ticketDependencies)
    .innerJoin(waiting, eq(waiting.id, ticketDependencies.ticketId))
    .innerJoin(target, eq(target.id, ticketDependencies.dependsOnId))
    .innerJoin(waitingProject, eq(waitingProject.id, waiting.projectId))
    .innerJoin(targetProject, eq(targetProject.id, target.projectId))
    .where(waitingOnly ? inTarget : or(inTarget, inArray(waiting.projectId, [...projectIds])))
    .all()
    .filter((e) => e.projectId !== e.dependsOnProjectId);
}

const waitOf = (e: ReturnType<typeof crossEdges>[number]): CrossProjectWait => ({
  ticketId: e.ticketId,
  key: e.key,
  title: e.title,
  project: e.project,
  dependsOnKey: e.dependsOnKey,
  dependsOnProject: e.dependsOnProject,
});

/**
 * What ends when these projects leave their group or are deleted (`deleted`: only what waits for them,
 * their own tasks go too). Refused with the list while a task still waits, unless the person agreed.
 */
export function edgesToDrop(
  db: Db,
  projectIds: readonly string[],
  opts: { agreed: boolean; deleted?: boolean },
): Edge[] {
  if (projectIds.length === 0) return [];
  const edges = crossEdges(db, projectIds, opts.deleted ?? false);
  const waits = edges.filter((e) => e.status !== 'done' && e.dependsOnStatus !== 'done').map(waitOf);
  if (waits.length > 0 && !opts.agreed)
    throw new HttpError(
      409,
      GROUP_WAITS_CODE,
      waits.length === 1
        ? '1 task still waits for a task in another project.'
        : `${waits.length} tasks still wait for a task in another project.`,
      { waits },
    );
  return edges.map(({ ticketId, dependsOnId }) => ({ ticketId, dependsOnId }));
}

/** Changes a group; `drop` ends the given dependencies in the same transaction. */
export function updateGroup(
  db: Db,
  id: string,
  input: UpdateProjectGroupBody,
  drop: (edges: Edge[]) => void,
): ProjectGroup {
  const { name, notes, projectIds, dropWaits } = UpdateProjectGroupBody.parse(input);
  const group = getGroup(db, id);
  const now = group.projects.map((p) => p.projectId);
  const wanted = projectIds && new Set(projectIds);
  const leaving = wanted ? now.filter((p) => !wanted.has(p)) : [];
  const edges = edgesToDrop(db, leaving, { agreed: dropWaits ?? false });
  db.transaction(() => {
    if (name !== undefined || notes !== undefined)
      db.update(projectGroups)
        .set({
          ...(name === undefined ? {} : { name: oneLine(name) }),
          ...(notes === undefined ? {} : { notes: stripControlChars(notes) }),
        })
        .where(eq(projectGroups.id, id))
        .run();
    if (leaving.length > 0) {
      drop(edges);
      db.delete(projectGroupMembers).where(inArray(projectGroupMembers.projectId, leaving)).run();
    }
    if (wanted)
      addMembers(
        db,
        id,
        [...wanted].filter((p) => !now.includes(p)),
      );
  });
  return getGroup(db, id);
}

/** Only the group goes: its projects stay as they are. */
export function deleteGroup(db: Db, id: string, dropWaits: boolean, drop: (edges: Edge[]) => void): void {
  const members = getGroup(db, id).projects.map((p) => p.projectId);
  const edges = edgesToDrop(db, members, { agreed: dropWaits });
  db.transaction(() => {
    drop(edges);
    db.delete(projectGroups).where(eq(projectGroups.id, id)).run();
  });
}

export function updateMember(
  db: Db,
  groupId: string,
  projectId: string,
  input: UpdateProjectGroupMemberBody,
): ProjectGroup {
  const { role, contractFile, uses } = UpdateProjectGroupMemberBody.parse(input);
  const ids = getGroup(db, groupId).projects.map((p) => p.projectId);
  if (!ids.includes(projectId)) throw notFound('no such project in this group');
  if (uses?.some((id) => id === projectId || !ids.includes(id)))
    throw badRequest('A project can only use another project of its group.');
  db.transaction(() => {
    if (role !== undefined || contractFile !== undefined)
      db.update(projectGroupMembers)
        .set({
          ...(role === undefined ? {} : { role: oneLine(role) }),
          ...(contractFile === undefined ? {} : { contractFile }),
        })
        .where(eq(projectGroupMembers.projectId, projectId))
        .run();
    if (uses) {
      db.delete(projectGroupUses).where(eq(projectGroupUses.projectId, projectId)).run();
      const rows = [...new Set(uses)].map((usesId) => ({ projectId, usesId }));
      if (rows.length > 0) db.insert(projectGroupUses).values(rows).run();
    }
  });
  return getGroup(db, groupId);
}

/** Open tasks of the group, and the finished ones an open task was told to wait for. */
export function groupTickets(db: Db, groupId: string): GroupTicket[] {
  const members = getGroup(db, groupId).projects.map((p) => p.projectId);
  if (members.length === 0) return [];
  const columns = {
    id: tickets.id,
    projectId: tickets.projectId,
    key: tickets.key,
    title: tickets.title,
    status: tickets.status,
  };
  const open = db
    .select(columns)
    .from(tickets)
    .where(inArray(tickets.projectId, members))
    .orderBy(asc(tickets.projectId), asc(tickets.number))
    .all();
  const deps = loadDependencies(
    db,
    open.map((t) => t.id),
  );
  const named = new Set(open.flatMap((t) => deps.get(t.id)?.dependsOn ?? []));
  return open
    .filter((t) => t.status !== 'done' || named.has(t.id))
    .map((t) => ({ ...t, status: t.status as TicketStatus, dependsOn: deps.get(t.id)?.dependsOn ?? [] }));
}
