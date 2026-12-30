/** Who does the work the assistant proposes: the agents a person can name, and who does it when they name none. */
import {
  AgentId,
  type AgentPersona,
  type AssistantRoute,
  isLocalModel,
  laneCovers,
  laneOf,
  localModelName,
  modelLabel,
  offeredModels,
  PROVIDER_REGISTRY,
  type ProviderModelInfo,
  type QuotaWindow,
  readyAgents,
  resolvePersona,
  type Route,
} from '@emberline/protocol';
import type { Db } from '../db/index.js';
import { localOnlyRoutes, projectIsLocalOnly } from '../endpoints/local-only.js';
import { getFactorySettings, resolveRunRoutes, routeUsable } from '../factory/settings.js';

export interface Worker {
  agent: AgentId;
  models: ProviderModelInfo[];
}

const nameOf = (agent: AgentId): string => PROVIDER_REGISTRY[agent].shortLabel;
const modelName = (agent: AgentId, model: string): string =>
  isLocalModel(model) ? localModelName(model) : modelLabel(agent, model);
/** An agent and its model, as a card names them. */
export function routeName(route: AssistantRoute): string {
  const [agent, model] = [nameOf(route.agent), modelName(route.agent, route.model)];
  if (route.model === 'auto') return agent;
  return model.startsWith(agent) ? model : `${agent}, ${model}`;
}
const isNamed = (said: string, ...names: string[]): boolean =>
  names.some((name) => name.toLowerCase() === said.trim().toLowerCase());

export class Workers {
  constructor(
    private readonly db: Db,
    private readonly installed: (agent: AgentId) => boolean,
    private readonly windows: () => readonly QuotaWindow[],
  ) {}

  /** The agents that can start work now, with their models; for a project that uses only local models, those. */
  ready(projectId: string | null): Worker[] {
    const local = projectId !== null && projectIsLocalOnly(this.db, projectId);
    return readyAgents(getFactorySettings(this.db), this.installed)
      .map(({ agent }) => ({
        agent,
        models: offeredModels(agent).filter((m) => !local || isLocalModel(m.id)),
      }))
      .filter(({ agent, models }) => models.length > 0 || (!local && agent !== 'opencode'));
  }

  /** What the assistant is told of them. */
  facts(projectId: string | null): string {
    const ready = this.ready(projectId);
    const lines = ready.map(
      ({ agent, models }) =>
        `- ${agent} (${nameOf(agent)}): ${models.map((m) => (isLocalModel(m.id) ? localModelName(m.id) : m.id)).join(', ') || 'its own default model'}`,
    );
    const others = AgentId.options.filter((agent) => !ready.some((w) => w.agent === agent)).map(nameOf);
    return [
      `Agents that can work now, with their models:\n${lines.join('\n') || 'none'}`,
      ...(others.length > 0
        ? [`Not ready: ${others.join(', ')}. The person sets them up in Settings, under Agents.`]
        : []),
    ].join('\n');
  }

  /**
   * The agent and model that were named for a task of this project, or why it cannot be them. Nobody
   * else is taken in their place: the person asked for this one.
   */
  named(projectId: string, persona: AgentPersona, agent: string, model: string): AssistantRoute | string {
    const route = this.find(projectId, agent, model);
    if (typeof route === 'string') return route;
    const [first] = resolveRunRoutes(this.db, resolvePersona(persona), route, projectId);
    if (first && this.atLimit(first))
      return `${nameOf(route.agent)} is at its usage limit. Ask for another agent, or try again later.`;
    return route;
  }

  /** The agent and model by the words that name them, or why there is none; null for no single project. */
  find(projectId: string | null, agent: string, model: string): AssistantRoute | string {
    const ready = this.ready(projectId);
    const wanted = AgentId.options.find((id) =>
      isNamed(agent, id, PROVIDER_REGISTRY[id].label.split(' (')[0]!, PROVIDER_REGISTRY[id].shortLabel),
    );
    if (agent && !wanted) return `There is no agent named ${agent}.`;
    const picked = (w: Worker) =>
      model === '' || model === 'auto'
        ? 'auto'
        : w.models.find((m) => isNamed(model, m.id, m.label, modelName(w.agent, m.id)))?.id;
    const able = wanted ? ready.filter((w) => w.agent === wanted) : ready;
    if (wanted && able.length === 0)
      return `${nameOf(wanted)} is not ready${projectId === null ? '' : ' for this project'}. Set it up in Settings, under Agents, or ask for another agent.`;
    const found = able.find((w) => picked(w) !== undefined);
    if (!found) return `No agent that is ready offers the model ${model}.`;
    return { agent: found.agent, model: picked(found)! };
  }

  /** Who starts on a task, as the card names them; null when nobody can. */
  whoDoes(projectId: string, persona: AgentPersona, route?: AssistantRoute): string | null {
    let routes = resolveRunRoutes(this.db, resolvePersona(persona), route, projectId);
    if (projectIsLocalOnly(this.db, projectId)) {
      try {
        ({ routes } = localOnlyRoutes(this.db, routes, 0, false));
      } catch {
        return null;
      }
    }
    const able = new Set(this.ready(projectId).map((w) => w.agent));
    const first = route
      ? routes[0]
      : (routes.find((r) => able.has(r.agent) && routeUsable(this.db, r) && !this.atLimit(r)) ?? routes[0]);
    if (!first) return null;
    return routeName(first);
  }

  private atLimit(route: Route): boolean {
    return this.windows().some((window) => laneCovers(window, laneOf(route)));
  }
}
