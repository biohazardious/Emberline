import { z } from 'zod';
import { AgentId, AgentModelId } from './runs.js';

/** An agent and one of its models. OpenCode names a local model. */
export const AssistantRoute = z.object({ agent: AgentId, model: AgentModelId }).strict();
export type AssistantRoute = z.infer<typeof AssistantRoute>;
