import {
  type AgentId,
  agentCanUse,
  type EndpointModel,
  LOCAL_AGENT_API,
  MIN_CONTEXT_TOKENS,
  isLocalModel,
  localModelName,
  type ModelEndpoint,
  PROVIDER_REGISTRY,
  type Route,
  type Run,
} from '@emberline/protocol';
import { formatAgentDisplayName } from './agentLabel';

/** Whether a step runs on a server of the user's own, so there is no sign-in to choose. */
export const onOwnServer = (route: { agent: string; model: string }): boolean =>
  route.agent === 'opencode' || isLocalModel(route.model);

/** The agents that can work on one of a server's models, by the name people know them by. */
export function agentsFor(endpoint: Pick<ModelEndpoint, 'apis'>, model: EndpointModel): string[] {
  return (Object.keys(LOCAL_AGENT_API) as AgentId[])
    .filter((agent) => agentCanUse(agent, endpoint.apis, model))
    .map((agent) =>
      agent === 'claude' ? 'Claude Code (experimental)' : PROVIDER_REGISTRY[agent].shortLabel,
    );
}

const list = (words: string[]): string =>
  words.length < 2 ? (words[0] ?? '') : `${words.slice(0, -1).join(', ')} and ${words.at(-1)}`;

/** What Emberline found out about a model, in one sentence. */
export function modelSummary(endpoint: Pick<ModelEndpoint, 'apis'>, model: EndpointModel): string {
  if (model.toolApis === null) return 'Not checked yet. Check whether it can edit files before you use it.';
  const agents = agentsFor(endpoint, model);
  if (model.toolApis.length === 0)
    return agents.length > 0
      ? `Cannot edit files with tools, so only ${list(agents)} can use it.`
      : 'Cannot edit files, so no agent can use it.';
  return `Works with ${list(agents)}.`;
}

const kilo = (tokens: number): string => `${Math.round(tokens / 1000)}k`;

export function contextText(model: EndpointModel): string {
  if (model.contextTokens === null) return 'Context size not reported';
  return model.contextLoaded
    ? `${kilo(model.contextTokens)} context`
    : `Up to ${kilo(model.contextTokens)} context`;
}

/** Too little room for an agent to remember its task. */
export const contextTooSmall = (model: EndpointModel): boolean =>
  model.contextTokens !== null && model.contextTokens < MIN_CONTEXT_TOKENS;

/** Who works on a run, with the model where one was picked: `OpenCode, qwen3-coder:30b on your server`. */
export function runsOn(run: { agent: string; model: string | null }): string {
  const agent = formatAgentDisplayName(run.agent);
  if (!run.model || run.model === 'auto') return agent;
  return isLocalModel(run.model)
    ? `${agent}, ${localModelName(run.model)} on your server`
    : `${agent}, ${run.model}`;
}

/** That a run is not on its first choice, and which that was; null when it is. */
export function switchedFrom(run: Pick<Run, 'agent' | 'model' | 'routes' | 'routeIndex'>): string | null {
  const first = run.routes[0] as Route | undefined;
  if (!first || run.routeIndex === 0) return null;
  return `Runs on ${runsOn(run)}, because ${runsOn(first)} was not available.`;
}

/** What a local run used: tokens and speed, never a share of a subscription. */
export function localUsage(run: Pick<Run, 'model' | 'telemetry'>): string | null {
  const t = run.telemetry;
  if (!t || !isLocalModel(run.model) || t.totalTokens === 0) return null;
  const n = (value: number) => value.toLocaleString('en');
  const speed = t.tokensPerSecond ? `, ${n(Math.round(t.tokensPerSecond * 10) / 10)} tokens per second` : '';
  return `Read ${n(t.inputTokens + t.cachedTokens)} tokens and wrote ${n(t.outputTokens)}${speed}.`;
}
