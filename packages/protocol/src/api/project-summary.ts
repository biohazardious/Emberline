/** API contracts: the project summary agents get when a task starts (`/api/projects/:id/summary`). */
import { z } from 'zod';
import { withoutGroupGuidance } from './group-guidance.js';
import { withoutGroupContext } from './project-groups.js';

/** First line of the summary in a run's prompt; what comes after it is not the task. */
export const PROJECT_SUMMARY_HEADING = '## Project summary';

/** First line of what a branch is told about the work before it; the person's message comes first. */
export const BRANCH_HEADING = '## Where this branch starts';

/** First line of what an agent is told that may only plan and has no planning mode of its own. */
export const PLAN_ONLY_HEADING = '## Plan only';

/** The longest summary a prompt carries, in characters. */
export const PROJECT_SUMMARY_MAX = 4_000;
export const PROJECT_NOTES_MAX = 1_500;

/** `half` gives it to every other task, so that the two halves can be compared. */
export const ProjectSummaryMode = z.enum(['on', 'half', 'off']);
export type ProjectSummaryMode = z.infer<typeof ProjectSummaryMode>;

export const ProjectSummarySettings = z.object({
  mode: ProjectSummaryMode.default('on'),
  /** The person's own notes; they come first in the summary. */
  notes: z.string().max(PROJECT_NOTES_MAX).default(''),
});
export type ProjectSummarySettings = z.infer<typeof ProjectSummarySettings>;

export const UpdateProjectSummaryBody = z
  .object({
    mode: ProjectSummaryMode.optional(),
    notes: z.string().trim().max(PROJECT_NOTES_MAX).optional(),
  })
  .strict()
  .refine((body) => body.mode !== undefined || body.notes !== undefined, 'nothing to change');
export type UpdateProjectSummaryBody = z.input<typeof UpdateProjectSummaryBody>;

/** Averages of one agent's finished runs. */
export const ProjectSummaryAverages = z.object({
  runs: z.number().int().nonnegative(),
  toolCalls: z.number().nonnegative(),
  /** Runs whose agent logged its tokens; the others are left out of `tokens`. */
  measuredRuns: z.number().int().nonnegative(),
  /** All tokens, the ones read from the cache included; null when no run was measured. */
  tokens: z.number().nonnegative().nullable(),
});
export type ProjectSummaryAverages = z.infer<typeof ProjectSummaryAverages>;

export const ProjectSummaryComparison = z.object({
  agent: z.string(),
  with: ProjectSummaryAverages,
  without: ProjectSummaryAverages,
});
export type ProjectSummaryComparison = z.infer<typeof ProjectSummaryComparison>;

export const ProjectSummaryResponse = ProjectSummarySettings.extend({
  /** What a task started now would get; empty while there is nothing to tell. */
  text: z.string(),
  /** An estimate from the length of `text`. */
  estimatedTokens: z.number().int().nonnegative(),
  comparison: z.array(ProjectSummaryComparison),
});
export type ProjectSummaryResponse = z.infer<typeof ProjectSummaryResponse>;

/** A run's prompt without the project summary, what its group adds, where a branch starts and that it may only plan: only the task and what belongs to it. */
export const withoutProjectSummary = (stored: string): string => {
  const prompt = withoutGroupContext(withoutGroupGuidance(stored));
  const cuts = [PROJECT_SUMMARY_HEADING, BRANCH_HEADING, PLAN_ONLY_HEADING]
    .map((heading) => prompt.indexOf(`\n\n${heading}\n`))
    .filter((at) => at !== -1);
  return cuts.length === 0 ? prompt : prompt.slice(0, Math.min(...cuts));
};
