/**
 * API contracts: skills a person gives to every agent in a project (`/api/projects/:id/skills`) or in
 * a group of projects (`/api/project-groups/:id/guidance/skills`), in the Agent Skills format
 * (https://agentskills.io/specification).
 */
import { z } from 'zod';
import { isContractFile } from './project-groups.js';

/** The most skills one project, or one group, can have. */
export const SKILLS_MAX = 20;
export const SKILL_NAME_MAX = 64;
export const SKILL_DESCRIPTION_MAX = 1_024;
export const SKILL_FILES_MAX = 200;
export const SKILL_BYTES_MAX = 3 * 1024 * 1024;
export const SKILL_FILE = 'SKILL.md';

/** How the skills start in what an agent is given. Nothing of the task comes after them. */
export const SKILLS_HEADING = '## Skills for this project';
export const SKILLS_INTRO = 'The owner gives these to every agent that works in this project.';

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

export const Skill = z.object({
  id: z.string(),
  name: z.string(),
  /** When to use it: all an agent knows of the skill until it opens it. */
  description: z.string(),
  enabled: z.boolean(),
  /** What every task carries for it. */
  tokens: z.number().int().nonnegative(),
  files: z.array(z.object({ path: z.string(), sizeBytes: z.number().int().nonnegative() })),
});
export type Skill = z.infer<typeof Skill>;

export const ProjectSkills = z.object({
  skills: z.array(Skill),
  /** The project's group, with the names of the skills that come from it too; null without one. */
  group: z.object({ id: z.string(), name: z.string(), skills: z.array(z.string()) }).nullable(),
});
export type ProjectSkills = z.infer<typeof ProjectSkills>;

/** One or more folders with a `SKILL.md`. A skill takes the place of one with its name only with `replace`. */
export const AddSkillsBody = z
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
      .max(SKILLS_MAX * SKILL_FILES_MAX),
    replace: z.boolean().default(false),
  })
  .strict();
export type AddSkillsBody = z.infer<typeof AddSkillsBody>;
/** The `error` of an upload that would replace skills; `names` has them. */
export const SKILLS_EXIST = 'skills_exist';

/** `text` is the new `SKILL.md`; the name and description at its start become the skill's. */
export const UpdateSkillBody = z
  .object({ enabled: z.boolean().optional(), text: z.string().max(SKILL_BYTES_MAX).optional() })
  .strict();
export type UpdateSkillBody = z.infer<typeof UpdateSkillBody>;

/** The text of a skill's `SKILL.md`. */
export interface SkillText {
  text: string;
}
