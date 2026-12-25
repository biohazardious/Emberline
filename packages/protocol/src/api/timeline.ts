import { z } from 'zod';

/** A run as a person reads it: one turn per prompt (the adapter SDK's `TimelineTurn`). */
export const TimelineStep = z.object({
  id: z.string(),
  kind: z.enum(['read', 'edit', 'command', 'search', 'web', 'browser', 'agent', 'tool', 'note']),
  /** The file, command, query or tool name; for a note, the agent's words between two steps. */
  text: z.string(),
  state: z.enum(['running', 'ok', 'failed', 'stopped']),
  check: z.enum(['test', 'build', 'lint']).nullable(),
  output: z.string().nullable(),
  at: z.string().nullable(),
});
export type TimelineStep = z.infer<typeof TimelineStep>;

export const BRANCH_PROMPT_MAX = 20_000;

/** `latest`: the files as they are now, for the last answer of a run from before points were saved. */
export const RunPointId = z.union([z.number().int().positive(), z.literal('latest')]);
export type RunPointId = z.infer<typeof RunPointId>;

export const TimelineTurn = z.object({
  id: z.string(),
  prompt: z.string().nullable(),
  startedAt: z.string().nullable(),
  endedAt: z.string().nullable(),
  steps: z.array(TimelineStep),
  stepsOmitted: z.number().int(),
  counts: z.partialRecord(TimelineStep.shape.kind, z.number().int()),
  /** The plan the agent made for a person to accept, as Markdown: untrusted. */
  plan: z.string().optional(),
  /** Markdown written by the agent: untrusted. */
  answer: z.string().nullable(),
  error: z.string().nullable(),
  /** Files the turn edited, relative to the worktree. */
  files: z.array(z.string()),
  /** What the model had read when it answered last, in tokens; null when the log does not say. */
  contextTokens: z.number().int().nullable(),
  /** The saved point at its end, where a branch can start (`POST /api/runs/:id/branch`). */
  point: RunPointId.nullable(),
});
export type TimelineTurn = z.infer<typeof TimelineTurn>;

export const RunTimeline = z.object({
  /** `log`: the CLI's session log. `hooks`: only what its hooks and exit status told Emberline. */
  source: z.enum(['log', 'hooks']),
  /** The CLI has a readable log, but this one could not be read: Activity says so. */
  logUnreadable: z.enum(['missing', 'too_large', 'failed']).nullable(),
  turns: z.array(TimelineTurn),
  turnsOmitted: z.number().int(),
  /** Whether a branch goes on in the conversation itself, or with a summary of it. */
  branch: z.enum(['conversation', 'summary']),
});
export type RunTimeline = z.infer<typeof RunTimeline>;

/** Starts a copy of the agent from one of its answers. It stands beside the original until a person keeps one. */
export const BranchRunBody = z
  .object({ point: RunPointId, prompt: z.string().trim().min(1).max(BRANCH_PROMPT_MAX) })
  .strict();
export type BranchRunBody = z.input<typeof BranchRunBody>;
