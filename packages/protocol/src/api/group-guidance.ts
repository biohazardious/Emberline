/**
 * API contracts: what the person gives every agent in a group of projects to follow
 * (`/api/project-groups/:id/guidance`): instruction files, and skills in the Agent Skills format
 * (https://agentskills.io/specification).
 */
import { z } from 'zod';
import { isContractFile } from './project-groups.js';

/** All instruction files that are on, together, in characters: about 4,000 tokens in every task. */
export const GROUP_INSTRUCTIONS_MAX = 16_000;
export const GROUP_INSTRUCTION_FILES_MAX = 50;
export const GROUP_FILE_NAME_MAX = 100;
export const GROUP_SKILLS_MAX = 20;
export const SKILL_NAME_MAX = 64;
export const SKILL_DESCRIPTION_MAX = 1_024;
export const SKILL_FILES_MAX = 200;
export const SKILL_BYTES_MAX = 3 * 1024 * 1024;
export const SKILL_FILE = 'SKILL.md';

/** How the group's instructions start in what an agent is given. Nothing of the task comes after them. */
export const GROUP_GUIDANCE_HEADING = '## Instructions for every project of the group';
export const GROUP_GUIDANCE_INTRO =
  "The owner of this project's group gives these to every agent that works in it.";

const MARKER = `\n\n${GROUP_GUIDANCE_HEADING}\n\n${GROUP_GUIDANCE_INTRO}`;

/** What an agent was given, without the group's instructions and what follows them. */
export const withoutGroupGuidance = (prompt: string): string => {
  const at = prompt.indexOf(MARKER);
  return at === -1 ? prompt : prompt.slice(0, at);
};

/** A guess from the length: no two models count alike. */
export const estimateTokens = (text: string | number): number =>
  Math.ceil((typeof text === 'number' ? text : text.length) / 4);

/** The folders that are skills, by their `SKILL.md`; one inside another belongs to the outer one. '' is the top. */
export function skillFolders(paths: readonly string[]): string[] {
  const folders = paths
    .filter((p) => p === SKILL_FILE || p.endsWith(`/${SKILL_FILE}`))
    .map((p) => p.slice(0, -SKILL_FILE.length))
    .sort((a, b) => a.length - b.length);
  return folders.filter((f, i) => !folders.slice(0, i).some((outer) => f.startsWith(outer)));
}

export const GroupInstructionFile = z.object({
  id: z.string(),
  name: z.string(),
  content: z.string(),
  enabled: z.boolean(),
});
export type GroupInstructionFile = z.infer<typeof GroupInstructionFile>;

export const GroupSkill = z.object({
  id: z.string(),
  name: z.string(),
  /** When to use it: all an agent knows of the skill until it opens it. */
  description: z.string(),
  enabled: z.boolean(),
  /** What every task carries for it. */
  tokens: z.number().int().nonnegative(),
  files: z.array(z.object({ path: z.string(), sizeBytes: z.number().int().nonnegative() })),
});
export type GroupSkill = z.infer<typeof GroupSkill>;

export const GroupGuidance = z.object({
  files: z.array(GroupInstructionFile),
  skills: z.array(GroupSkill),
});
export type GroupGuidance = z.infer<typeof GroupGuidance>;

const FileName = z
  .string()
  .trim()
  .min(1)
  .max(GROUP_FILE_NAME_MAX)
  // eslint-disable-next-line no-control-regex
  .refine((name) => !/[\\/`\u0000-\u001f\u007f]/.test(name), 'A file name cannot have this character.');
const Content = z.string().max(GROUP_INSTRUCTIONS_MAX);

/** A file with a name that is there already takes its place. */
export const AddGroupInstructionsBody = z
  .object({
    files: z
      .array(z.object({ name: FileName, content: Content }).strict())
      .min(1)
      .max(GROUP_INSTRUCTION_FILES_MAX),
  })
  .strict();
export type AddGroupInstructionsBody = z.infer<typeof AddGroupInstructionsBody>;

export const UpdateGroupInstructionBody = z
  .object({ name: FileName.optional(), content: Content.optional(), enabled: z.boolean().optional() })
  .strict();
export type UpdateGroupInstructionBody = z.infer<typeof UpdateGroupInstructionBody>;

/** One or more folders with a `SKILL.md`. A skill takes the place of one with its name only with `replace`. */
export const AddGroupSkillsBody = z
  .object({
    files: z
      .array(
        z
          .object({
            path: z.string().max(500).refine(isContractFile, 'This is not a path inside a folder.'),
            dataBase64: z.base64(),
          })
          .strict(),
      )
      .min(1)
      .max(GROUP_SKILLS_MAX * SKILL_FILES_MAX),
    replace: z.boolean().default(false),
  })
  .strict();
/** The `error` of an upload that would replace skills; `names` has them. */
export const SKILLS_EXIST = 'skills_exist';
export type AddGroupSkillsBody = z.infer<typeof AddGroupSkillsBody>;

/** `text` is the new `SKILL.md`; the name and description at its start become the skill's. */
export const UpdateGroupSkillBody = z
  .object({ enabled: z.boolean().optional(), text: z.string().max(SKILL_BYTES_MAX).optional() })
  .strict();
export type UpdateGroupSkillBody = z.infer<typeof UpdateGroupSkillBody>;

/** The text of a skill's `SKILL.md`. */
export interface GroupSkillText {
  text: string;
}
