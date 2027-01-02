/** API contracts: how much a project may do by itself (`/api/projects/:id/limits`). */
import { z } from 'zod';

const sameTime = z.number().int().min(1).max(4);
const perDay = z.number().int().min(0).max(1000);

/** PUT: the project's own numbers; null follows the general setting, and 0 starts a day are no limit. */
export const UpdateProjectLimitsBody = z
  .object({ sameTime: sameTime.nullable(), perDay: perDay.nullable() })
  .partial()
  .strict();
export type UpdateProjectLimitsBody = z.infer<typeof UpdateProjectLimitsBody>;

export const ProjectLimits = z.object({
  /** Tasks at the same time. */
  sameTime: sameTime.nullable(),
  /** Automatic starts in 24 hours. */
  perDay: perDay.nullable(),
  /** What holds without a number of its own. */
  general: z.object({ sameTime, perDay }),
});
export type ProjectLimits = z.infer<typeof ProjectLimits>;
