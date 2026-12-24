/**
 * What the person gives every agent in a group to follow. The instruction files that are on go into
 * the first prompt as they are. Of a skill only its name and description do: its folder is put into
 * the run's worktree, where any agent can read it when a task needs it. That way it works alike for
 * every CLI, and none finds it in a folder of its own that other projects share.
 */
import { randomUUID } from 'node:crypto';
import {
  type AddGroupInstructionsBody,
  type AddGroupSkillsBody,
  estimateTokens,
  GROUP_GUIDANCE_HEADING,
  GROUP_GUIDANCE_INTRO,
  GROUP_INSTRUCTION_FILES_MAX,
  GROUP_INSTRUCTIONS_MAX,
  GROUP_SKILLS_MAX,
  type GroupGuidance,
  SKILL_BYTES_MAX,
  SKILL_DESCRIPTION_MAX,
  SKILL_FILE,
  SKILL_FILES_MAX,
  SKILL_NAME_MAX,
  skillFolders,
  SKILLS_EXIST,
  type UpdateGroupInstructionBody,
  type UpdateGroupSkillBody,
} from '@emberline/protocol';
import { and, asc, eq, sql } from 'drizzle-orm';
import { parseDocument } from 'yaml';
import type { Db } from '../db/index.js';
import { groupInstructions, groupSkills, projectGroupMembers } from '../db/schema.js';
import { badRequest, conflict, HttpError, notFound } from '../errors.js';
import { deleteWorkspaceFileEntry, writeNewWorkspaceFile } from '../factory/files.js';
import { clean, oneLine } from '../tickets/project-summary.js';
import { getGroup } from './store.js';

/** Emberline's own folder in a worktree; never committed (EMBERLINE_SCRATCH_PATHS). */
const PLACE = '.emberline/group';
/** The most a description takes in every prompt. */
const DESCRIPTION_IN_PROMPT = 400;

interface Skill {
  name: string;
  description: string;
}

const skillLine = (skill: Skill): string =>
  `- \`${PLACE}/skills/${skill.name}/${SKILL_FILE}\`: ${oneLine(skill.description, DESCRIPTION_IN_PROMPT)}`;

const SKILL_COLUMNS = {
  id: groupSkills.id,
  name: groupSkills.name,
  description: groupSkills.description,
  enabled: groupSkills.enabled,
  files: groupSkills.listing,
};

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
    skills: db
      .select(SKILL_COLUMNS)
      .from(groupSkills)
      .where(eq(groupSkills.groupId, groupId))
      .orderBy(asc(groupSkills.name))
      .all()
      .map((skill) => ({ ...skill, tokens: estimateTokens(skillLine(skill)) })),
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

/** The name and description a `SKILL.md` starts with. */
function readSkill(text: string, folder: string): Skill {
  const where = folder ? `${folder}/${SKILL_FILE}` : SKILL_FILE;
  const front = /^\uFEFF?---[ \t]*\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)/.exec(text)?.[1];
  const doc = front === undefined ? undefined : parseDocument(front);
  const data = doc && doc.errors.length === 0 ? (doc.toJS({ maxAliasCount: 0 }) as unknown) : undefined;
  const field = (key: string): string => {
    const value = data && typeof data === 'object' ? (data as Record<string, unknown>)[key] : undefined;
    return typeof value === 'string' || typeof value === 'number' ? String(value) : '';
  };
  // It names a folder, so it keeps to what the format allows.
  const name = (field('name') || folder.split('/').at(-1)!)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .slice(0, SKILL_NAME_MAX)
    .replace(/^-+|-+$/g, '');
  const description = oneLine(field('description'), SKILL_DESCRIPTION_MAX);
  if (!name || !description)
    throw badRequest(`${where} must start with a name and a description between two lines of ---.`);
  return { name, description };
}

type StoredSkill = Pick<typeof groupSkills.$inferSelect, 'name' | 'description' | 'listing' | 'files'>;

/** A skill as it is stored, from its files by their path in its folder. */
function toStore(files: ReadonlyMap<string, Buffer>, folder: string): StoredSkill {
  const skill = readSkill(files.get(SKILL_FILE)!.toString('utf8'), folder);
  const listing = [...files]
    .map(([file, bytes]) => ({ path: file, sizeBytes: bytes.length }))
    .sort((a, b) => a.path.localeCompare(b.path));
  if (listing.length > SKILL_FILES_MAX || listing.reduce((n, f) => n + f.sizeBytes, 0) > SKILL_BYTES_MAX)
    throw badRequest(
      `The skill ${skill.name} is too large: at most ${SKILL_FILES_MAX} files and ${SKILL_BYTES_MAX / 1024 / 1024} MB.`,
    );
  return {
    ...skill,
    listing,
    files: Object.fromEntries([...files].map(([file, bytes]) => [file, bytes.toString('base64')])),
  };
}

/** Adds the skills in the given folders; asks before they take the place of those with their names. */
export function addSkills(db: Db, groupId: string, body: AddGroupSkillsBody): GroupGuidance {
  getGroup(db, groupId);
  const folders = skillFolders(body.files.map((f) => f.path));
  if (folders.length === 0) throw badRequest(`There is no ${SKILL_FILE} in this folder.`);
  const added = folders.map((folder) => {
    const files = new Map(
      body.files
        .filter((f) => f.path.startsWith(folder))
        .map((f) => [f.path.slice(folder.length), Buffer.from(f.dataBase64, 'base64')]),
    );
    return toStore(files, folder.replace(/\/$/, ''));
  });
  const twice = added.find((s, i) => added.some((other, j) => j < i && other.name === s.name));
  if (twice) throw badRequest(`Two of these folders hold a skill named ${twice.name}.`);
  const there = new Set(groupGuidance(db, groupId).skills.map((s) => s.name));
  const names = added.map((s) => s.name).filter((name) => there.has(name));
  if (names.length > 0 && !body.replace)
    throw new HttpError(409, SKILLS_EXIST, 'The group already has skills with these names.', { names });
  db.transaction(() => {
    for (const { name, ...rest } of added)
      db.insert(groupSkills)
        .values({ id: randomUUID(), groupId, name, ...rest, createdAt: new Date() })
        .onConflictDoUpdate({ target: [groupSkills.groupId, groupSkills.name], set: rest })
        .run();
    if (groupGuidance(db, groupId).skills.length > GROUP_SKILLS_MAX)
      throw badRequest(`A group can have ${GROUP_SKILLS_MAX} skills.`);
  });
  return groupGuidance(db, groupId);
}

const skillIs = (groupId: string, id: string) =>
  and(eq(groupSkills.groupId, groupId), eq(groupSkills.id, id));

export function updateSkill(
  db: Db,
  groupId: string,
  id: string,
  { enabled, text }: UpdateGroupSkillBody,
): GroupGuidance {
  const row = db.select().from(groupSkills).where(skillIs(groupId, id)).get();
  if (!row) throw notFound('no such skill in this group');
  const next: Partial<StoredSkill> & { enabled: boolean } = { enabled: enabled ?? row.enabled };
  if (text !== undefined) {
    const files = new Map(
      Object.entries(row.files).map(([file, data]) => [file, Buffer.from(data, 'base64')]),
    );
    files.set(SKILL_FILE, Buffer.from(text));
    Object.assign(next, toStore(files, row.name));
    if (groupGuidance(db, groupId).skills.some((s) => s.id !== id && s.name === next.name))
      throw conflict(`There is already a skill named ${next.name}.`, 'name_taken');
  }
  db.update(groupSkills).set(next).where(skillIs(groupId, id)).run();
  return groupGuidance(db, groupId);
}

export function deleteSkill(db: Db, groupId: string, id: string): GroupGuidance {
  db.delete(groupSkills).where(skillIs(groupId, id)).run();
  return groupGuidance(db, groupId);
}

export function skillText(db: Db, groupId: string, id: string): string {
  const row = db.select({ files: groupSkills.files }).from(groupSkills).where(skillIs(groupId, id)).get();
  if (!row) throw notFound('no such skill in this group');
  return Buffer.from(row.files[SKILL_FILE] ?? '', 'base64').toString('utf8');
}

export interface Guidance {
  files: { name: string; content: string }[];
  skills: (Skill & { files: Record<string, string> })[];
}

/** What is on now in the group of a project; nothing for a project without one. */
export function currentGuidance(db: Db, projectId: string): Guidance {
  const member = db
    .select({ groupId: projectGroupMembers.groupId })
    .from(projectGroupMembers)
    .where(eq(projectGroupMembers.projectId, projectId))
    .get();
  if (!member) return { files: [], skills: [] };
  return {
    files: instructionRows(db, member.groupId).filter((f) => f.enabled && clean(f.content)),
    skills: db
      .select({ name: groupSkills.name, description: groupSkills.description, files: groupSkills.files })
      .from(groupSkills)
      .where(and(eq(groupSkills.groupId, member.groupId), eq(groupSkills.enabled, true)))
      .orderBy(asc(groupSkills.name))
      .all(),
  };
}

/** The section of the first prompt, for a run that works in `worktree`; empty when nothing is on. */
export function guidanceText({ files, skills }: Guidance, worktree: string): string {
  if (files.length === 0 && skills.length === 0) return '';
  return [
    `${GROUP_GUIDANCE_HEADING}\n\n${GROUP_GUIDANCE_INTRO} Follow them. Where they differ from your task or from this project's own instructions, such as its AGENTS.md or CLAUDE.md, those come first.${files.length > 0 ? ' Each is here in full; the project has no such file to open.' : ''}`,
    ...files.map((f) => `### ${f.name}\n\n${clean(f.content)}`),
    ...(skills.length > 0
      ? [
          `### Skills of the group\n\nThese files in \`${worktree}\` hold instructions for one kind of work each. Below is only what each one is for, not what it says. A skill tool of your own does not know them: when any part of your task fits one, open that file and read it before you do that part, then follow it. Other files it names are in its own folder, not in the project's: \`x/y.txt\` in the first one is \`${PLACE}/skills/${skills[0]!.name}/x/y.txt\`. A search does not list them, because git ignores these folders, so open them by that path when you need them. A skill of this project with the same name comes first. Leave these folders as they are and never commit them.\n\n${skills.map(skillLine).join('\n')}`,
        ]
      : []),
  ].join('\n\n');
}

/** Puts the skills into the worktree in place of those an earlier run got there. */
export async function placeSkills(worktree: string, skills: Guidance['skills']): Promise<void> {
  const cleared = deleteWorkspaceFileEntry(worktree, PLACE);
  if (skills.length === 0) return cleared.catch(() => undefined);
  await cleared;
  // Git then sees nothing here, whatever an agent adds.
  await writeNewWorkspaceFile(worktree, `${PLACE}/.gitignore`, Buffer.from('*\n'));
  for (const skill of skills)
    for (const [file, base64] of Object.entries(skill.files)) {
      const bytes = Buffer.from(base64, 'base64');
      // The browser that uploaded it does not say which files can be run.
      const executable = bytes.subarray(0, 2).toString('latin1') === '#!';
      await writeNewWorkspaceFile(worktree, `${PLACE}/skills/${skill.name}/${file}`, bytes, { executable });
    }
}
