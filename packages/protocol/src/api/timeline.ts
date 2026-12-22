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

export const TimelineTurn = z.object({
  id: z.string(),
  prompt: z.string().nullable(),
  startedAt: z.string().nullable(),
  endedAt: z.string().nullable(),
  steps: z.array(TimelineStep),
  stepsOmitted: z.number().int(),
  counts: z.partialRecord(TimelineStep.shape.kind, z.number().int()),
  /** Markdown written by the agent: untrusted. */
  answer: z.string().nullable(),
  error: z.string().nullable(),
  /** Files the turn edited, relative to the worktree. */
  files: z.array(z.string()),
});
export type TimelineTurn = z.infer<typeof TimelineTurn>;

export const RunTimeline = z.object({
  /** `log`: the CLI's session log. `hooks`: only what its hooks and exit status told Emberline. */
  source: z.enum(['log', 'hooks']),
  /** The CLI has a readable log, but this one could not be read: Activity says so. */
  logUnreadable: z.enum(['missing', 'too_large', 'failed']).nullable(),
  turns: z.array(TimelineTurn),
  turnsOmitted: z.number().int(),
});
export type RunTimeline = z.infer<typeof RunTimeline>;
