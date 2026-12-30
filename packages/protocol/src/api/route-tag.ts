/** The agent and model a task was given, kept as a line in its text: `[Preferred Agent: … · Model: …]`. */
import { getModelsForProvider } from './model-catalog.js';
import { PROVIDER_REGISTRY } from './provider-registry.js';
import { type AgentId, isKnownAgent } from './runs.js';

/** A model id as the catalog writes it (MODEL_ID_RE's characters), so dotted and slashed ids route too. */
const TAG_MODEL = '[A-Za-z0-9][A-Za-z0-9._:/@-]*';
/** The routing tag roadmap/delegated tickets carry in their body (and pre-0.2.0 run prompts). */
export const ROUTE_TAG = new RegExp(
  `\\[Preferred Agent:\\s*([a-z0-9_-]+)\\s*·\\s*Model:\\s*(${TAG_MODEL})\\]`,
  'i',
);

/**
 * The id a tag's model names for `agent`. Ids are case-sensitive, so an id the agent knows exactly
 * stays as written (a hand-added `Claude-Opus-4.5-Preview` keeps its case). A person typing a tag
 * may still capitalise a known id (`Opus`), so when only one of the agent's ids matches ignoring
 * case, that id is meant. Anything else is left for the run's coercion.
 */
function tagModelFor(agent: string, model: string): string {
  if (!Object.hasOwn(PROVIDER_REGISTRY, agent)) return model;
  const ids = getModelsForProvider(agent as AgentId).map((m) => m.id);
  if (ids.includes(model)) return model;
  const folded = ids.filter((id) => id.toLowerCase() === model.toLowerCase());
  return folded.length === 1 ? folded[0]! : model;
}

/** The agent and model a route tag names. Agent ids are lowercase; a model id keeps its case unless it only differs in case from one the agent knows. */
export function parseRouteTag(text: string): { agent: string; model: string } | undefined {
  const match = ROUTE_TAG.exec(text);
  if (!match?.[1] || !match[2]) return undefined;
  const agent = match[1].toLowerCase();
  return { agent, model: tagModelFor(agent, match[2]) };
}

/**
 * The route tag a new run follows: one naming an agent this core has. A tag an older roadmap or
 * ticket wrote for an agent that is gone (Gemini CLI) routes nothing, so the persona's route runs.
 */
export function routingTag(text: string): { agent: AgentId; model: string } | undefined {
  const tag = parseRouteTag(text);
  return tag && isKnownAgent(tag.agent) ? { agent: tag.agent, model: tag.model } : undefined;
}

/** The text of a task without the agent and model it names. */
export const withoutRouteTag = (text: string): string =>
  text.replaceAll(new RegExp(ROUTE_TAG.source, 'gi'), '').trim();

/** The text of a task for this agent and model, in place of any other it named. */
export const withRouteTag = (text: string, { agent, model }: { agent: AgentId; model: string }): string =>
  `${withoutRouteTag(text)}\n\n[Preferred Agent: ${agent} · Model: ${model}]`.trim();
