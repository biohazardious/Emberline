/**
 * Setups for the agents of all personas at once: the ready-made ones, and the one an AI suggests.
 * Pure functions over the model catalog, so the web app can show a setup before anything is saved.
 */
import { z } from 'zod';
import { Language } from '../i18n/translate.js';
import type { FactorySettings } from './factory-settings.js';
import { offeredModels, selectProviderModelByRank } from './model-catalog.js';
import { isLocalModel } from './model-endpoints.js';
import type { ProviderModelInfo } from './provider-registry.js';
import { AgentPersona, type Persona } from './personas.js';
import {
  type Credential,
  MAX_ROUTES,
  type PersonaRouteMap,
  PROVIDER_RUNTIME,
  Route,
  sameRoute,
} from './routing.js';
import type { AgentId } from './runs.js';

export const PERSONA_SETUPS = ['balanced', 'quality', 'saving', 'split', 'local', 'fallbacks'] as const;
export type PersonaSetup = (typeof PERSONA_SETUPS)[number];

/** An agent that can start work now, and how it signs in. */
export interface ReadyAgent {
  agent: AgentId;
  credential: Credential;
}

/**
 * The agents that can start work now: on, installed and signed in; the default one first. One with a
 * subscription uses that, not the key saved beside it: a key is paid per token.
 */
export function readyAgents(
  settings: Pick<
    FactorySettings,
    | 'enabledProviders'
    | 'defaultAgent'
    | 'providerAuth'
    | 'antigravityTermsAcknowledged'
    | 'anthropicKeyStored'
    | 'openaiKeyStored'
  >,
  installed: (agent: AgentId) => boolean,
): ReadyAgent[] {
  const keyStored = (agent: AgentId) =>
    (agent === 'claude' && settings.anthropicKeyStored) || (agent === 'codex' && settings.openaiKeyStored);
  return [...settings.enabledProviders]
    .sort((a, b) => Number(b === settings.defaultAgent) - Number(a === settings.defaultAgent))
    .filter(
      (agent) =>
        installed(agent) &&
        (settings.providerAuth?.[agent].authenticated ?? true) &&
        (agent !== 'antigravity' || settings.antigravityTermsAcknowledged),
    )
    .map((agent) => ({
      agent,
      credential:
        settings.providerAuth?.[agent].method === 'api_key' && keyStored(agent)
          ? 'api_key'
          : PROVIDER_RUNTIME[agent].credentials[0]!,
    }));
}

export interface SetupInput {
  personas: readonly Pick<Persona, 'id' | 'basedOn' | 'strength'>[];
  routes: PersonaRouteMap;
  /** The agents that are on, installed and signed in; the default one first. */
  agents: readonly ReadyAgent[];
}

/** The models a setup may pick from. The one place that setups and the AI's suggestion look them up. */
export const setupModels = (agent: AgentId): readonly ProviderModelInfo[] => offeredModels(agent);

const cloudModels = (agent: AgentId) => setupModels(agent).filter((m) => m.source !== 'local');
const localModels = (agent: AgentId) => setupModels(agent).filter((m) => m.source === 'local');

/** Whether a setup changes anything with these agents: a second one to share with, a model of your own. */
export function setupAvailable(setup: PersonaSetup, agents: readonly ReadyAgent[]): boolean {
  if (setup === 'local') return agents.some((a) => localModels(a.agent).length > 0);
  const cloud = agents.filter((a) => cloudModels(a.agent).length > 0);
  return cloud.length > (setup === 'split' ? 1 : 0);
}

/** The strength a setup asks of a persona that aims for `strength`. */
function strengthFor(setup: PersonaSetup, strength: number): number {
  if (setup === 'quality') return Math.min(5, strength + 1);
  // One step down, but never the weakest models: work done twice saves nothing.
  if (setup === 'saving') return Math.max(2, strength - 1);
  return strength;
}

const routeOn = ({ agent, credential }: ReadyAgent, strength: number): Route => ({
  agent,
  model: selectProviderModelByRank(agent, strength),
  credential,
});

/** Paid per token: a fallback on it is a person's choice, never filled in. */
const paid = (r: { credential: Credential }) => r.credential !== 'login';

/** `chain` with the other ready agents after it, then a lighter model of the first one's own. */
export function withFallbacks(
  chain: readonly Route[],
  agents: readonly ReadyAgent[],
  strength: number,
): Route[] {
  const first = chain[0];
  if (!first) return [...chain];
  const out = [...chain];
  const add = (route: Route) => {
    if (route.model !== 'auto' && !out.some((r) => sameRoute(r, route))) out.push(route);
  };
  for (const ready of agents)
    if (!paid(ready) && !out.some((r) => r.agent === ready.agent)) add(routeOn(ready, strength));
  if (!paid(first) && !isLocalModel(first.model)) add(routeOn(first, Math.max(2, strength - 1)));
  return out.slice(0, MAX_ROUTES);
}

/** Which of the ready agents a persona gets when the work is split: checks go to another one than the code. */
function splitAgent(persona: SetupInput['personas'][number], agents: readonly ReadyAgent[]): ReadyAgent {
  const [main, second, third] = agents as [ReadyAgent, ReadyAgent | undefined, ReadyAgent | undefined];
  if (persona.basedOn === 'qa' || persona.basedOn === 'security') return second ?? main;
  if (persona.basedOn !== 'ui_ux') return main;
  const forDesign = agents
    .slice(1)
    .find((a) => cloudModels(a.agent).some((m) => m.capabilities.includes('ui_ux')));
  return forDesign ?? third ?? second ?? main;
}

/** Every given persona's chain under `setup`. All but `fallbacks` start the chain anew. */
export function buildPersonaSetup(setup: PersonaSetup, input: SetupInput): PersonaRouteMap {
  const cloud = input.agents.filter((a) => cloudModels(a.agent).length > 0);
  const out: PersonaRouteMap = {};
  for (const persona of input.personas) {
    const current = input.routes[persona.id] ?? [];
    if (!setupAvailable(setup, input.agents)) {
      out[persona.id] = [...current];
      continue;
    }
    if (setup === 'local') {
      out[persona.id] = localChain(input.agents, persona.strength);
      continue;
    }
    if (setup === 'fallbacks') {
      out[persona.id] = withFallbacks(current, cloud, persona.strength);
      continue;
    }
    const strength = strengthFor(setup, persona.strength);
    const kept = cloud.find((a) => a.agent === current[0]?.agent);
    const agent = setup === 'split' ? splitAgent(persona, cloud) : (kept ?? cloud[0]!);
    const first = routeOn(
      // The way someone chose to pay for this agent stays theirs.
      kept === agent && current[0] ? { agent: agent.agent, credential: current[0].credential } : agent,
      strength,
    );
    // What is never filled in stays: a fallback someone pays for per token, or on a model of their own.
    const chosen = current.slice(1).filter((r) => (paid(r) || isLocalModel(r.model)) && !sameRoute(r, first));
    out[persona.id] = [
      ...withFallbacks([first], cloud, strength).slice(0, MAX_ROUTES - chosen.length),
      ...chosen,
    ];
  }
  return out;
}

/** The person's own models, each with the first agent that can use it, the closest strength first. */
function localChain(agents: readonly ReadyAgent[], strength: number): Route[] {
  const found = new Map<string, { agent: AgentId; model: ProviderModelInfo }>();
  for (const { agent } of agents)
    for (const model of localModels(agent)) if (!found.has(model.id)) found.set(model.id, { agent, model });
  return [...found.values()]
    .sort((a, b) => Math.abs(a.model.rank - strength) - Math.abs(b.model.rank - strength))
    .slice(0, MAX_ROUTES)
    .map(({ agent, model }) => ({ agent, model: model.id, credential: 'login' }));
}

export const SuggestSetupBody = z
  .object({
    /** What the person wants from it, in their own words. */
    wish: z.string().trim().max(500).default(''),
    /** The language of the page that asks: each browser has its own. Absent: the one in Settings. */
    language: Language.optional(),
  })
  .strict();
export type SuggestSetupBody = z.input<typeof SuggestSetupBody>;

/** An AI's suggestion: only shown; nothing is stored until a person saves it. */
export const SuggestedSetup = z.object({
  /** The model that made it, as people know it. */
  by: z.string(),
  choices: z.array(
    z.object({
      persona: AgentPersona,
      chain: z.array(Route).min(1).max(MAX_ROUTES),
      reason: z.string(),
    }),
  ),
});
export type SuggestedSetup = z.infer<typeof SuggestedSetup>;
