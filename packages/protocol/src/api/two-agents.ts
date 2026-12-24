/**
 * API contracts: two agents on one task (`/api/tickets/:id/two-agents`). Both do the whole task, each in
 * a branch of its own, and a person keeps one result. Only that one can be merged.
 */
import { z } from 'zod';
import { AgentPersona } from './personas.js';
import { PermissionMode } from './projects.js';
import { AgentId, AgentModelId, type Run } from './runs.js';

export const TwoAgentsChoice = z.object({ agent: AgentId, model: AgentModelId.default('auto') });
export type TwoAgentsChoice = z.input<typeof TwoAgentsChoice>;

export const StartTwoAgentsBody = z.object({
  agents: z.tuple([TwoAgentsChoice, TwoAgentsChoice]),
  permissionMode: PermissionMode.default('default'),
  persona: AgentPersona.optional(),
});
export type StartTwoAgentsBody = z.input<typeof StartTwoAgentsBody>;

/** One of the two results, as far as it is. */
export interface TwoAgentsResult {
  run: Run;
  /** What it changed so far; null when that could not be read. */
  changes: { files: number; additions: number; deletions: number } | null;
  /** What the agent said it did, and what stopped it; null until it says so. */
  summary: string | null;
  blockers: string[];
  /**
   * Set on both when one is a branch of the other: the message that made this one different, null when
   * none followed the point they share.
   */
  branch: { prompt: string | null } | null;
}

/** The two results a person still has to choose from; none when no choice is open. */
export interface TwoAgentsComparison {
  results: TwoAgentsResult[];
}

/** `runId`: the result to keep; null keeps neither and puts the task back in the backlog. */
export const KeepResultBody = z.object({ runId: z.string().min(1).nullable() }).strict();
export type KeepResultBody = z.infer<typeof KeepResultBody>;
