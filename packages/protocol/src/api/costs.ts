/**
 * API contracts: what the agents cost in a month, estimated from list prices, and the limit on it
 * (`/api/costs`). Only work that is billed per token counts toward the limit; what a plan covers has a
 * figure of its own, for comparison.
 */
import { z } from 'zod';

export const COST_LIMIT_MIN = 1;
export const COST_LIMIT_MAX = 100_000;
/** From this part of the limit on, a person is told that it comes near. */
export const COST_LIMIT_NEAR = 0.8;

export const CostLimitSettings = z
  .object({
    /** US dollars in a calendar month; null for no limit. */
    limitUsd: z.number().min(COST_LIMIT_MIN).max(COST_LIMIT_MAX).multipleOf(0.01).nullable(),
  })
  .strict();
export type CostLimitSettings = z.infer<typeof CostLimitSettings>;

/** US dollars, estimated. */
const Amounts = z.object({
  /** Billed per token, on an API key. */
  paidUsd: z.number().nonnegative(),
  /** What the work covered by plans would have cost at the same prices. */
  planUsd: z.number().nonnegative(),
});

/** A project's own part of the month, and the limit on it beside the one for all of them. */
export const ProjectCosts = Amounts.extend({
  month: z.string(),
  resetsAt: z.string(),
  limitUsd: z.number().positive().nullable(),
  /** Its work that is billed per token waits, for this limit or for the general one. */
  reached: z.boolean(),
});
export type ProjectCosts = z.infer<typeof ProjectCosts>;

export const MonthlyCosts = Amounts.extend({
  /** YYYY-MM, by core's time zone. */
  month: z.string(),
  /** When the next month begins. */
  resetsAt: z.string(),
  limitUsd: z.number().positive().nullable(),
  /** Work that is billed per token waits until the next month, or until the limit is raised. */
  reached: z.boolean(),
  /** By agent, the dearest first. */
  agents: z.array(Amounts.extend({ agent: z.string() })),
  /** By project, the dearest first; each with a cost this month or a limit of its own. */
  projects: z.array(
    Amounts.extend({
      projectId: z.string(),
      name: z.string(),
      limitUsd: z.number().positive().nullable(),
      reached: z.boolean(),
    }),
  ),
  /** Answers without a task, such as reviews and the assistant's, and projects that were removed. */
  elsewhere: Amounts,
  /** Agents billed per use, some of whose work has no token counts or no known price. */
  unpriced: z.array(z.string()),
  /** The months before with a cost, the newest first. */
  earlier: z.array(Amounts.extend({ month: z.string() })),
});
export type MonthlyCosts = z.infer<typeof MonthlyCosts>;
