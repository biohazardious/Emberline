/**
 * What the person gives every agent in a group to follow. The instruction files that are on go into
 * the first prompt as they are; its skills are in skills/store.ts.
 */
import { randomUUID } from 'node:crypto';
import {
  type AddGroupInstructionsBody,
  GROUP_GUIDANCE_HEADING,
  GROUP_GUIDANCE_INTRO,
  GROUP_INSTRUCTION_FILES_MAX,
  GROUP_INSTRUCTIONS_MAX,
  type GroupGuidance,
  type UpdateGroupInstructionBody,
} from '@emberline/protocol';
import { and, asc, eq, sql } from 'drizzle-orm';
import type { Db } from '../db/index.js';
import { groupInstructions, projectGroupMembers } from '../db/schema.js';
import { badRequest, conflict, notFound } from '../errors.js';
import { listSkills } from '../skills/store.js';
import { clean } from '../tickets/project-summary.js';
import { getGroup } from './store.js';

const instructionRows = (db: Db, groupId: string) =>
  db
    .select({
      id: groupInstructions.id,
      name: groupInstructions.name,
      content: groupInstructions.content,
      enabled: groupInstructions.enabled,
    })
    .from(groupInstructions)
    .where(eq(groupInstructions.groupId, groupId))
    .orderBy(asc(groupInstructions.createdAt), sql`rowid`)
    .all();

export function groupGuidance(db: Db, groupId: string): GroupGuidance {
  getGroup(db, groupId);
  return {
    files: instructionRows(db, groupId),
    skills: listSkills(db, { kind: 'group', id: groupId }),
  };
}

const lengthOn = (files: readonly { content: string; enabled: boolean }[]): number =>
  files.reduce((sum, f) => sum + (f.enabled ? f.content.length : 0), 0);

/** Adds files, or puts them in the place of those with their names. What no longer fits comes in switched off. */
export function addInstructions(db: Db, groupId: string, body: AddGroupInstructionsBody): GroupGuidance {
  getGroup(db, groupId);
  db.transaction(() => {
    for (const { name, content } of body.files) {
      const files = instructionRows(db, groupId);
      const known = files.find((f) => f.name === name);
      if (!known && files.length >= GROUP_INSTRUCTION_FILES_MAX)
        throw badRequest(`A group can have ${GROUP_INSTRUCTION_FILES_MAX} instruction files.`);
      const fits = lengthOn(files.filter((f) => f !== known)) + content.length <= GROUP_INSTRUCTIONS_MAX;
      if (known)
        db.update(groupInstructions)
          .set({ content, enabled: known.enabled && fits })
          .where(eq(groupInstructions.id, known.id))
          .run();
      else
        db.insert(groupInstructions)
          .values({ id: randomUUID(), groupId, name, content, enabled: fits, createdAt: new Date() })
          .run();
    }
  });
  return groupGuidance(db, groupId);
}

export function updateInstruction(
  db: Db,
  groupId: string,
  id: string,
  body: UpdateGroupInstructionBody,
): GroupGuidance {
  const files = instructionRows(db, groupId);
  const file = files.find((f) => f.id === id);
  if (!file) throw notFound('no such file in this group');
  if (files.some((f) => f !== file && f.name === body.name))
    throw conflict(`There is already a file named ${body.name}.`, 'name_taken');
  const next = { ...file, ...body };
  // What takes less room than before is always fine.
  if (
    next.enabled &&
    (!file.enabled || next.content.length > file.content.length) &&
    lengthOn(files.map((f) => (f === file ? next : f))) > GROUP_INSTRUCTIONS_MAX
  )
    throw conflict(
      'The files that are on would be too long together. Switch another one off or shorten it.',
      'instructions_too_long',
    );
  db.update(groupInstructions)
    .set({ name: next.name, content: next.content, enabled: next.enabled })
    .where(eq(groupInstructions.id, id))
    .run();
  return groupGuidance(db, groupId);
}

export function deleteInstruction(db: Db, groupId: string, id: string): GroupGuidance {
  db.delete(groupInstructions)
    .where(and(eq(groupInstructions.groupId, groupId), eq(groupInstructions.id, id)))
    .run();
  return groupGuidance(db, groupId);
}

/** The instruction files that are on now in the group of a project; none for a project without one. */
export function currentInstructions(db: Db, projectId: string): { name: string; content: string }[] {
  const member = db
    .select({ groupId: projectGroupMembers.groupId })
    .from(projectGroupMembers)
    .where(eq(projectGroupMembers.projectId, projectId))
    .get();
  return member ? instructionRows(db, member.groupId).filter((f) => f.enabled && clean(f.content)) : [];
}

/** The section of the first prompt; empty when nothing is on. */
export function instructionsText(files: readonly { name: string; content: string }[]): string {
  if (files.length === 0) return '';
  return [
    `${GROUP_GUIDANCE_HEADING}\n\n${GROUP_GUIDANCE_INTRO} Follow them. Where they differ from your task or from this project's own instructions, such as its AGENTS.md or CLAUDE.md, those come first. Each is here in full; the project has no such file to open.`,
    ...files.map((f) => `### ${f.name}\n\n${clean(f.content)}`),
  ].join('\n\n');
}
