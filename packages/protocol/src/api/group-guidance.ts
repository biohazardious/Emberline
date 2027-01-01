/**
 * API contracts: what the person gives every agent in a group of projects to follow
 * (`/api/project-groups/:id/guidance`): instruction files, and skills (skills.ts).
 */
import { z } from 'zod';
import { Skill, SKILLS_HEADING, SKILLS_INTRO } from './skills.js';

/** All instruction files that are on, together, in characters: about 4,000 tokens in every task. */
export const GROUP_INSTRUCTIONS_MAX = 16_000;
export const GROUP_INSTRUCTION_FILES_MAX = 50;
export const GROUP_FILE_NAME_MAX = 100;

/** How the group's instructions start in what an agent is given. Nothing of the task comes after them. */
export const GROUP_GUIDANCE_HEADING = '## Instructions for every project of the group';
export const GROUP_GUIDANCE_INTRO =
  "The owner of this project's group gives these to every agent that works in it.";

const MARKERS = [
  `\n\n${GROUP_GUIDANCE_HEADING}\n\n${GROUP_GUIDANCE_INTRO}`,
  `\n\n${SKILLS_HEADING}\n\n${SKILLS_INTRO}`,
];

/** What an agent was given, without the group's instructions, the skills and what follows them. */
export const withoutGuidance = (prompt: string): string => {
  const cuts = MARKERS.map((marker) => prompt.indexOf(marker)).filter((at) => at !== -1);
  return cuts.length === 0 ? prompt : prompt.slice(0, Math.min(...cuts));
};

export const GroupInstructionFile = z.object({
  id: z.string(),
  name: z.string(),
  content: z.string(),
  enabled: z.boolean(),
});
export type GroupInstructionFile = z.infer<typeof GroupInstructionFile>;

export const GroupGuidance = z.object({
  files: z.array(GroupInstructionFile),
  skills: z.array(Skill),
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
