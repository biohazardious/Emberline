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
import { formatTokensCompact } from './components/quota/QuotaUsageDetails';
import { language, t } from './i18n';

/** Whether a step runs on a server of the user's own, so there is no sign-in to choose. */
export const onOwnServer = (route: { agent: string; model: string }): boolean =>
  route.agent === 'opencode' || isLocalModel(route.model);

/** The agents that can work on one of a server's models, by the name people know them by. */
export function agentsFor(endpoint: Pick<ModelEndpoint, 'apis'>, model: EndpointModel): string[] {
  return (Object.keys(LOCAL_AGENT_API) as AgentId[])
    .filter((agent) => agentCanUse(agent, endpoint.apis, model))
    .map((agent) =>
      agent === 'claude' ? t('Claude Code (experimental)') : PROVIDER_REGISTRY[agent].shortLabel,
    );
}

const list = (words: string[]): string =>
  words.length < 2
    ? (words[0] ?? '')
    : t('{first} and {last}', { first: words.slice(0, -1).join(', '), last: words.at(-1) });

/** What Emberline found out about a model, in one sentence. */
export function modelSummary(endpoint: Pick<ModelEndpoint, 'apis'>, model: EndpointModel): string {
  if (model.toolApis === null)
    return t('Not checked yet. Check whether it can edit files before you use it.');
  const agents = agentsFor(endpoint, model);
  if (model.toolApis.length === 0)
    return agents.length > 0
      ? t('Cannot edit files with tools, so only {list} can use it.', { list: list(agents) })
      : t('Cannot edit files, so no agent can use it.');
  return t('Works with {list}.', { list: list(agents) });
}

const kilo = (tokens: number): string => `${Math.round(tokens / 1000)}k`;

export function contextText(model: EndpointModel): string {
  if (model.contextTokens === null) return t('Context size not reported');
  return model.contextLoaded
    ? t('{kilo} context', { kilo: kilo(model.contextTokens) })
    : t('Up to {kilo} context', { kilo: kilo(model.contextTokens) });
}

/** Too little room for an agent to remember its task. */
export const contextTooSmall = (model: EndpointModel): boolean =>
  model.contextTokens !== null && model.contextTokens < MIN_CONTEXT_TOKENS;

/** Who works on a run, with the model where one was picked: `OpenCode, qwen3-coder:30b on your server`. */
export function runsOn(run: { agent: string; model: string | null }): string {
  const agent = formatAgentDisplayName(run.agent);
  if (!run.model || run.model === 'auto') return agent;
  return isLocalModel(run.model)
    ? t('{agent}, {localModelName} on your server', { agent, localModelName: localModelName(run.model) })
    : `${agent}, ${run.model}`;
}

/** That a run is not on its first choice, and which that was; null when it is. */
export function switchedFrom(run: Pick<Run, 'agent' | 'model' | 'routes' | 'routeIndex'>): string | null {
  const first = run.routes[0] as Route | undefined;
  if (!first || run.routeIndex === 0) return null;
  return t('Runs on {runsOn}, because {runsOn2} was not available.', {
    runsOn: runsOn(run),
    runsOn2: runsOn(first),
  });
}

/** What a local run used: tokens and speed, never a share of a subscription. In short, and to the last token. */
export function localUsage(run: Pick<Run, 'model' | 'telemetry'>): { short: string; exact: string } | null {
  const used = run.telemetry;
  if (!used || !isLocalModel(run.model) || used.totalTokens === 0) return null;
  const say = (tokens: (n: number) => string, digits: number) =>
    [
      t('{n} tokens read', { n: tokens(used.inputTokens + used.cachedTokens) }),
      t('{n} written', { n: tokens(used.outputTokens) }),
      ...(used.tokensPerSecond
        ? [
            t('{n} per second', {
              n: used.tokensPerSecond.toLocaleString(language, { maximumFractionDigits: digits }),
            }),
          ]
        : []),
    ].join(' · ');
  return {
    short: say(formatTokensCompact, (used.tokensPerSecond ?? 0) < 10 ? 1 : 0),
    exact: say((n) => n.toLocaleString(language), 1),
  };
}
