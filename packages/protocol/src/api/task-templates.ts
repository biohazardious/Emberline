/** API contracts: the templates of New task (`/api/factory/templates`). */
import { z } from 'zod';
import { AgentPersona } from './personas.js';
import { PermissionMode } from './projects.js';
import { AgentId, AgentModelId } from './runs.js';
import { TicketLabels } from './tickets.js';

export const TaskTemplate = z.object({
  id: z.string(),
  label: z.string(),
  category: z.string(),
  persona: AgentPersona,
  permissionMode: PermissionMode,
  titlePlaceholder: z.string(),
  promptTemplate: z.string(),
  /** The agent and model a person chose, and the labels; none: as New task has them. */
  agent: AgentId.optional(),
  model: AgentModelId.optional(),
  labels: z.array(z.string()).optional(),
  /** Saved by a person, who can change and delete it. */
  own: z.boolean().optional(),
});
export type TaskTemplate = z.infer<typeof TaskTemplate>;

/** A person's own template: what New task holds, under a name. */
export const SaveTaskTemplateBody = z.object({
  label: z.string().trim().min(1).max(80),
  promptTemplate: z.string().trim().min(1).max(40_000),
  persona: AgentPersona,
  permissionMode: PermissionMode,
  agent: AgentId.optional(),
  model: AgentModelId.optional(),
  labels: TicketLabels.optional(),
});
export type SaveTaskTemplateBody = z.infer<typeof SaveTaskTemplateBody>;

export const MAX_OWN_TEMPLATES = 100;
