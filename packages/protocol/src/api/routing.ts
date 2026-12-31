/** API contracts: quota-aware routing (fallback chains, lanes, policy). */
import { z } from 'zod';
import { BUILTIN_MODELS } from './model-catalog.js';
import { AgentPersona } from './personas.js';
import { ENDPOINT_LANE, parseLocalModel } from './model-endpoints.js';
import { AgentId, AgentModelId } from './runs.js';

export const MAX_ROUTES = 4;
/** Automatic handoffs per ticket attempt; manual handoffs are not limited. */
export const MAX_HANDOFFS = 3;

/**
 * How a route signs in and pays: the CLI's own login (subscription quota), the API key stored in
 * Settings, or the login with paid AI credits allowed once the quota is used up (Antigravity).
 */
export const Credential = z.enum(['login', 'api_key', 'credits']);
export type Credential = z.infer<typeof Credential>;

/** One step of a persona's fallback chain. */
export const Route = z.object({
  agent: AgentId,
  model: AgentModelId,
  credential: Credential.default('login'),
});
export type Route = z.infer<typeof Route>;

export const QuotaPolicyChoice = z.enum(['wait', 'fallback']);
export type QuotaPolicyChoice = z.infer<typeof QuotaPolicyChoice>;

/** When the next route takes over: at a lane's usage limit (else its reset is waited for), or on a failure. */
export const QuotaPolicy = z.object({
  newRuns: QuotaPolicyChoice.default('wait'),
  inFlight: QuotaPolicyChoice.default('wait'),
  /** An agent that is not installed or signed in, or that stopped with an error (`wait`: for a person). */
  failed: QuotaPolicyChoice.default('wait'),
});
export type QuotaPolicy = z.infer<typeof QuotaPolicy>;

/** A change to the policy: without defaults, so a choice that is not named stays as it is. */
export const QuotaPolicyPatch = z
  .object({ newRuns: QuotaPolicyChoice, inFlight: QuotaPolicyChoice, failed: QuotaPolicyChoice })
  .partial();

const Chain = z.array(Route).min(1).max(MAX_ROUTES);
/** Per persona id: the route to use first and the fallbacks after it. */
export const PersonaRouteMap = z.record(AgentPersona, Chain);
export type PersonaRouteMap = z.infer<typeof PersonaRouteMap>;

/** The agents a project has of its own (`/api/projects/:id/persona-routes`); a persona left out follows the general ones. */
export const ProjectRoutesBody = z.object({ routes: PersonaRouteMap }).strict();
export type ProjectRoutesBody = z.infer<typeof ProjectRoutesBody>;

export type ResumeMode = 'session' | 'continue_latest' | 'fresh';

/** Facts about each CLI that routing needs (which credentials it can use, how it continues). */
export const PROVIDER_RUNTIME: Record<AgentId, { credentials: Credential[]; resumeMode: ResumeMode }> = {
  claude: { credentials: ['login', 'api_key'], resumeMode: 'session' },
  antigravity: { credentials: ['login', 'credits', 'api_key'], resumeMode: 'continue_latest' },
  codex: { credentials: ['login', 'api_key'], resumeMode: 'fresh' },
  copilot: { credentials: ['login'], resumeMode: 'fresh' },
  aider: { credentials: ['api_key'], resumeMode: 'fresh' },
  // Its models are the ones on your own servers: there is nothing to sign in to.
  opencode: { credentials: ['login'], resumeMode: 'session' },
};

/**
 * Whether `agent` runs on its stored API key when nobody chose a credential. Not Antigravity: its
 * Google sign-in is the default, and the key (Aider's too, billed per token) runs only where a route names it.
 */
export function keyIsDefault(agent: AgentId): boolean {
  return agent !== 'antigravity' && (PROVIDER_RUNTIME[agent]?.credentials.includes('api_key') ?? false);
}

/** A quota lane: limits of one agent signed in one way, for one pool of models (`*` = all). */
export interface Lane {
  agent: string;
  credential: string;
  pool: string;
}

/**
 * Claude's quotas are per model family, and its limit messages name the family ("Opus weekly
 * limit"): a discovered id joins its family's pool.
 */
const FAMILY_POOLS: Partial<Record<string, readonly [RegExp, string][]>> = {
  claude: [
    [/(^|-)fable(-|$)/, 'fable'],
    [/(^|-)opus(-|$)/, 'opus'],
    [/(^|-)sonnet(-|$)/, 'sonnet'],
    [/(^|-)haiku(-|$)/, 'haiku'],
  ],
};

/**
 * The quota pool a model draws from; `*` (the provider's) when the model is `auto` or has no pool
 * of its own. Built-in ids are their own pools; a discovered id joins its family's, and Codex,
 * whose limits name the exact model, keeps one pool per id.
 */
export function quotaPoolFor(agent: string, model: string | null | undefined): string {
  if (!model || model === 'auto') return '*';
  if (agent === 'antigravity') return model.startsWith('gemini') ? 'gemini' : model;
  if (agent === 'codex' || (BUILTIN_MODELS[agent as AgentId] ?? []).some((m) => m.id === model)) return model;
  return FAMILY_POOLS[agent]?.find(([pattern]) => pattern.test(model))?.[1] ?? '*';
}

export function laneOf(route: { agent: string; model: string | null | undefined; credential: string }): Lane {
  // A model of your own waits for its server, whichever CLI drives it.
  const local = parseLocalModel(route.model);
  if (local) return { agent: ENDPOINT_LANE, credential: local.endpointId, pool: '*' };
  return { agent: route.agent, credential: route.credential, pool: quotaPoolFor(route.agent, route.model) };
}

/** Whether an exhausted `window` lane blocks work on `lane`. */
export function laneCovers(window: Lane, lane: Lane): boolean {
  return (
    window.agent === lane.agent &&
    window.credential === lane.credential &&
    (window.pool === '*' || lane.pool === '*' || window.pool === lane.pool)
  );
}

export function sameRoute(a: Route, b: Route): boolean {
  return a.agent === b.agent && a.model === b.model && a.credential === b.credential;
}
