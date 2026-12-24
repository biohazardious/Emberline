/**
 * API contracts: model endpoints, the servers that run models on hardware you own. Emberline never
 * calls a model itself: an endpoint is an address an agent CLI is pointed at, for one run.
 */
import { z } from 'zod';
import type { AgentId } from './runs.js';

export const EndpointKind = z.enum(['ollama', 'lmstudio', 'llamacpp', 'vllm', 'custom']);
export type EndpointKind = z.infer<typeof EndpointKind>;

export const ENDPOINT_KINDS: Readonly<Record<EndpointKind, { label: string; exampleUrl: string }>> = {
  ollama: { label: 'Ollama', exampleUrl: 'http://192.168.1.20:11434' },
  lmstudio: { label: 'LM Studio', exampleUrl: 'http://192.168.1.20:1234' },
  llamacpp: { label: 'llama.cpp server', exampleUrl: 'http://192.168.1.20:8080' },
  vllm: { label: 'vLLM', exampleUrl: 'http://192.168.1.20:8000' },
  custom: { label: 'Another OpenAI-compatible server', exampleUrl: 'http://192.168.1.20:8000' },
};

/** What an endpoint speaks: OpenAI's Chat Completions and Responses APIs, Anthropic's Messages API. */
export const EndpointApi = z.enum(['chat', 'responses', 'messages']);
export type EndpointApi = z.infer<typeof EndpointApi>;

/** The API each CLI needs from an endpoint; a CLI that is not here cannot use one. */
export const LOCAL_AGENT_API: Readonly<Partial<Record<AgentId, EndpointApi>>> = {
  opencode: 'chat',
  codex: 'responses',
  aider: 'chat',
  claude: 'messages',
};

/**
 * Whether an agent can work with this model: its API is there and, for the agents that edit through
 * tools, the model has shown it can call one. Aider edits through its own text format.
 */
export function agentCanUse(
  agent: AgentId,
  apis: readonly EndpointApi[],
  model: Pick<EndpointModel, 'toolApis'>,
): boolean {
  const api = LOCAL_AGENT_API[agent];
  if (!api) return false;
  return agent === 'aider' ? apis.includes(api) : (model.toolApis ?? []).includes(api);
}

/** Below this a coding agent forgets the task while it works on it. */
export const MIN_CONTEXT_TOKENS = 64_000;

export const EndpointModel = z.object({
  /** The server's own name for it. */
  name: z.string(),
  /** The context it runs with now, or the most it can take when it is not loaded; null when the server does not say. */
  contextTokens: z.number().int().positive().nullable(),
  /** `contextTokens` is what the server gives it now, not only what the model could take. */
  contextLoaded: z.boolean(),
  /**
   * The APIs on which it called a tool when the test asked it to; null before a test. A model that
   * calls none cannot edit files, so agents are not offered it.
   */
  toolApis: z.array(EndpointApi).nullable(),
  /** The server says that it can look at pictures. */
  vision: z.boolean().optional(),
});
export type EndpointModel = z.infer<typeof EndpointModel>;

/** How the last connection test went, in words for a person. */
export const EndpointCheck = z.object({
  at: z.string(),
  reachable: z.boolean(),
  /** What went wrong and what to do about it; null when all is well. */
  problem: z.string().nullable(),
});
export type EndpointCheck = z.infer<typeof EndpointCheck>;

export const ModelEndpoint = z.object({
  /** Short and permanent: it is part of the ids of its models. */
  id: z.string(),
  name: z.string(),
  kind: EndpointKind,
  /** The server's address, without `/v1`. */
  baseUrl: z.string(),
  keyConfigured: z.boolean(),
  apis: z.array(EndpointApi),
  models: z.array(EndpointModel),
  maxParallel: z.number().int(),
  lastCheck: EndpointCheck.nullable(),
  /** Runs working on it now. */
  busy: z.number().int().nonnegative(),
});
export type ModelEndpoint = z.infer<typeof ModelEndpoint>;

const Name = z.string().trim().min(1).max(40);
const BaseUrl = z.string().trim().min(1).max(400);
const Key = z.string().trim().max(500);
const MaxParallel = z.number().int().min(1).max(8);

export const CreateModelEndpointBody = z
  .object({
    name: Name,
    kind: EndpointKind,
    baseUrl: BaseUrl,
    apiKey: Key.optional(),
    maxParallel: MaxParallel.default(1),
  })
  .strict();
export type CreateModelEndpointBody = z.input<typeof CreateModelEndpointBody>;

/** An empty `apiKey` removes the saved one; leaving it out keeps it. */
export const UpdateModelEndpointBody = z
  .object({ name: Name, baseUrl: BaseUrl, apiKey: Key, maxParallel: MaxParallel })
  .partial()
  .strict();
export type UpdateModelEndpointBody = z.input<typeof UpdateModelEndpointBody>;

/** Tests the connection; with `model`, also whether that model can call a tool. */
export const TestModelEndpointBody = z.object({ model: z.string().min(1).max(200).optional() }).strict();
export type TestModelEndpointBody = z.input<typeof TestModelEndpointBody>;

const PREFIX = 'local/';
export const ENDPOINT_ID_RE = /^[a-z0-9][a-z0-9-]{0,31}$/;

/**
 * The id Emberline stores for an endpoint's model: `local/<endpoint>/<model>`. It names the endpoint,
 * so a route, a task and a run each say where their model runs, and no other id can mean a local one.
 */
export const localModelId = (endpointId: string, model: string): string => `${PREFIX}${endpointId}/${model}`;

export function parseLocalModel(id: string | null | undefined): { endpointId: string; model: string } | null {
  if (!id?.startsWith(PREFIX)) return null;
  const rest = id.slice(PREFIX.length);
  const slash = rest.indexOf('/');
  const endpointId = rest.slice(0, slash);
  const model = rest.slice(slash + 1);
  return slash > 0 && model && ENDPOINT_ID_RE.test(endpointId) ? { endpointId, model } : null;
}

/** By its prefix alone: an id that is malformed after it still never means a model in the cloud. */
export const isLocalModel = (id: string | null | undefined): boolean => Boolean(id?.startsWith(PREFIX));

/** A model as people name it: `qwen3-coder:30b`, not `local/desk/qwen3-coder:30b`. */
export const localModelName = (id: string): string => parseLocalModel(id)?.model ?? id;

/** The agent on whose lane a local run waits: an endpoint, not a provider's subscription. */
export const ENDPOINT_LANE = 'endpoint';
