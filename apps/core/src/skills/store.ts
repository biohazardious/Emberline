/**
 * Skills: folders with a `SKILL.md` that a person gives to every agent in one project or in a group of
 * projects. An agent is told only the name and description of each. Its folder is put into the run's
 * worktree, where any agent can read it when a task needs it. That way it works alike for every CLI,
 * and none finds it in a folder of its own that other projects share.
 */
import { randomUUID } from 'node:crypto';
import {
  type AddSkillsBody,
  estimateTokens,
  type ProjectSkills,
  type Skill,
  SKILL_BYTES_MAX,
  SKILL_DESCRIPTION_MAX,
  SKILL_FILE,
  SKILL_FILES_MAX,
  SKILL_NAME_MAX,
  skillFolders,
  SKILLS_EXIST,
  SKILLS_HEADING,
  SKILLS_INTRO,
  SKILLS_MAX,
  type UpdateSkillBody,
} from '@emberline/protocol';
import { and, asc, eq } from 'drizzle-orm';
import { parseDocument } from 'yaml';
import type { Db } from '../db/index.js';
import { groupSkills, projectGroupMembers, projectGroups, projectSkills } from '../db/schema.js';
import { badRequest, conflict, HttpError, notFound } from '../errors.js';
import { deleteWorkspaceFileEntry, writeNewWorkspaceFile } from '../factory/files.js';
import { oneLine } from '../tickets/project-summary.js';

/** Whose skills: those of a group or of one project. The caller makes sure that it exists. */
export interface SkillOwner {
  kind: 'group' | 'project';
  id: string;
}

/** Emberline's own folders in a worktree; never committed (EMBERLINE_SCRATCH_PATHS). */
const PLACES = { group: '.emberline/group', project: '.emberline/project' } as const;
/** The most a description takes in every prompt. */
const DESCRIPTION_IN_PROMPT = 400;

/** The two tables differ only in whom `ownerId` refers to, which the types of a query can't express. */
const tableOf = (kind: SkillOwner['kind']): typeof groupSkills =>
  kind === 'group' ? groupSkills : (projectSkills as unknown as typeof groupSkills);

interface SkillFront {
  name: string;
  description: string;
}

const folderOf = (from: SkillOwner['kind'], name: string): string => `${PLACES[from]}/skills/${name}`;

const skillLine = (from: SkillOwner['kind'], { name, description }: SkillFront): string =>
  `- \`${folderOf(from, name)}/${SKILL_FILE}\`: ${oneLine(description, DESCRIPTION_IN_PROMPT)}`;

export function listSkills(db: Db, owner: SkillOwner): Skill[] {
  const table = tableOf(owner.kind);
  return db
    .select({
      id: table.id,
      name: table.name,
      description: table.description,
      enabled: table.enabled,
      files: table.listing,
    })
    .from(table)
    .where(eq(table.ownerId, owner.id))
    .orderBy(asc(table.name))
    .all()
    .map((skill) => ({ ...skill, tokens: estimateTokens(skillLine(owner.kind, skill)) }));
}

const groupOf = (db: Db, projectId: string): { id: string; name: string } | undefined =>
  db
    .select({ id: projectGroups.id, name: projectGroups.name })
    .from(projectGroupMembers)
    .innerJoin(projectGroups, eq(projectGroups.id, projectGroupMembers.groupId))
    .where(eq(projectGroupMembers.projectId, projectId))
    .get();

/** The skills of a project, and the names of those its group adds to them. */
export function projectSkillList(db: Db, projectId: string): ProjectSkills {
  const skills = listSkills(db, { kind: 'project', id: projectId });
  const group = groupOf(db, projectId);
  const own = new Set(skills.filter((s) => s.enabled).map((s) => s.name));
  return {
    skills,
    group: group
      ? {
          ...group,
          skills: listSkills(db, { kind: 'group', id: group.id })
            .filter((s) => s.enabled && !own.has(s.name))
            .map((s) => s.name),
        }
      : null,
  };
}

/** The name and description a `SKILL.md` starts with. */
function readSkill(text: string, folder: string): SkillFront {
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
export function addSkills(db: Db, owner: SkillOwner, body: AddSkillsBody): void {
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
  const there = new Set(listSkills(db, owner).map((s) => s.name));
  const names = added.map((s) => s.name).filter((name) => there.has(name));
  if (names.length > 0 && !body.replace)
    throw new HttpError(
      409,
      SKILLS_EXIST,
      owner.kind === 'group'
        ? 'The group already has skills with these names.'
        : 'The project already has skills with these names.',
      { names },
    );
  const table = tableOf(owner.kind);
  db.transaction(() => {
    for (const { name, ...rest } of added)
      db.insert(table)
        .values({ id: randomUUID(), ownerId: owner.id, name, ...rest, createdAt: new Date() })
        .onConflictDoUpdate({ target: [table.ownerId, table.name], set: rest })
        .run();
    if (listSkills(db, owner).length > SKILLS_MAX)
      throw badRequest(
        owner.kind === 'group'
          ? `A group can have ${SKILLS_MAX} skills.`
          : `A project can have ${SKILLS_MAX} skills.`,
      );
  });
}

const skillIs = (owner: SkillOwner, id: string) => {
  const table = tableOf(owner.kind);
  return and(eq(table.ownerId, owner.id), eq(table.id, id));
};

const storedSkill = (db: Db, owner: SkillOwner, id: string) => {
  const row = db.select().from(tableOf(owner.kind)).where(skillIs(owner, id)).get();
  if (!row)
    throw notFound(owner.kind === 'group' ? 'no such skill in this group' : 'no such skill in this project');
  return row;
};

export function updateSkill(db: Db, owner: SkillOwner, id: string, { enabled, text }: UpdateSkillBody): void {
  const row = storedSkill(db, owner, id);
  const next: Partial<StoredSkill> & { enabled: boolean } = { enabled: enabled ?? row.enabled };
  if (text !== undefined) {
    const files = new Map(
      Object.entries(row.files).map(([file, data]) => [file, Buffer.from(data, 'base64')]),
    );
    files.set(SKILL_FILE, Buffer.from(text));
    Object.assign(next, toStore(files, row.name));
    if (listSkills(db, owner).some((s) => s.id !== id && s.name === next.name))
      throw conflict(`There is already a skill named ${next.name}.`, 'name_taken');
  }
  db.update(tableOf(owner.kind)).set(next).where(skillIs(owner, id)).run();
}

export function deleteSkill(db: Db, owner: SkillOwner, id: string): void {
  db.delete(tableOf(owner.kind)).where(skillIs(owner, id)).run();
}

export const skillText = (db: Db, owner: SkillOwner, id: string): string =>
  Buffer.from(storedSkill(db, owner, id).files[SKILL_FILE] ?? '', 'base64').toString('utf8');

/** A skill an agent is given: where it comes from, and its files in base64 by their path in its folder. */
export interface GivenSkill extends SkillFront {
  from: SkillOwner['kind'];
  files: Record<string, string>;
}

/** What is on now for a project: its own skills, then those of its group with other names. */
export function currentSkills(db: Db, projectId: string): GivenSkill[] {
  const on = (owner: SkillOwner): GivenSkill[] => {
    const table = tableOf(owner.kind);
    return db
      .select({ name: table.name, description: table.description, files: table.files })
      .from(table)
      .where(and(eq(table.ownerId, owner.id), eq(table.enabled, true)))
      .orderBy(asc(table.name))
      .all()
      .map((skill) => ({ ...skill, from: owner.kind }));
  };
  const own = on({ kind: 'project', id: projectId });
  const group = groupOf(db, projectId);
  const shared = group ? on({ kind: 'group', id: group.id }) : [];
  return [...own, ...shared.filter((s) => !own.some((o) => o.name === s.name))];
}

/** The section of the first prompt, for a run that works in `worktree`; empty when none is on. */
export function skillsText(skills: readonly GivenSkill[], worktree: string): string {
  const first = skills[0];
  if (!first) return '';
  return `${SKILLS_HEADING}\n\n${SKILLS_INTRO} These files in \`${worktree}\` hold instructions for one kind of work each. Below is only what each one is for, not what it says. A skill tool of your own does not know them: when any part of your task fits one, open that file and read it before you do that part, then follow it. Where it differs from your task or from this project's own instructions, such as its AGENTS.md or CLAUDE.md, those come first. Other files it names are in its own folder, not in the project's: \`x/y.txt\` in the first one is \`${folderOf(first.from, first.name)}/x/y.txt\`. A search does not list them, because git ignores these folders, so open them by that path when you need them. A skill in the project's own files with the same name comes first. Leave these folders as they are and never commit them.\n\n${skills.map((s) => skillLine(s.from, s)).join('\n')}`;
}

/** Puts the skills into the worktree in place of those an earlier run got there. */
export async function placeSkills(worktree: string, skills: readonly GivenSkill[]): Promise<void> {
  // Side by side, because a run waits for it before its agent starts.
  await Promise.all(
    (Object.keys(PLACES) as SkillOwner['kind'][]).map((from) =>
      placeIn(
        worktree,
        from,
        skills.filter((s) => s.from === from),
      ),
    ),
  );
}

async function placeIn(
  worktree: string,
  from: SkillOwner['kind'],
  skills: readonly GivenSkill[],
): Promise<void> {
  const cleared = deleteWorkspaceFileEntry(worktree, PLACES[from]);
  if (skills.length === 0) return cleared.catch(() => undefined);
  await cleared;
  // Git then sees nothing here, whatever an agent adds.
  await writeNewWorkspaceFile(worktree, `${PLACES[from]}/.gitignore`, Buffer.from('*\n'));
  for (const skill of skills)
    for (const [file, base64] of Object.entries(skill.files)) {
      const bytes = Buffer.from(base64, 'base64');
      // The browser that uploaded it does not say which files can be run.
      const executable = bytes.subarray(0, 2).toString('latin1') === '#!';
      await writeNewWorkspaceFile(worktree, `${folderOf(from, skill.name)}/${file}`, bytes, { executable });
    }
}
