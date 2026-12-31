/** Why a task started now would not run at once, asked before it is started. */
import {
  type AgentId,
  isLocalModel,
  laneCovers,
  laneOf,
  MAX_CONCURRENCY,
  parseLocalModel,
  type Route,
  type SchedulerState,
  type StartCheck,
  type StartCheckQuery,
} from '@emberline/protocol';
import type { Db } from '../db/index.js';
import { localOnlyRoutes, projectIsLocalOnly } from '../endpoints/local-only.js';
import { endpointBusy, endpointRow } from '../endpoints/store.js';
import { getFactorySettings, resolveRunRoutes, routeUsable } from '../factory/settings.js';
import { costHold, waitsForCosts } from '../usage/cost-hold.js';

export interface StartCheckScheduler {
  state(): Pick<SchedulerState, 'busy' | 'maxConcurrentRuns' | 'windows' | 'finishing' | 'waitsForDisk'>;
  startable(
    chain: readonly Route[],
    projectId?: string,
  ): { open: Route | null; limitedUntil: Date | null | undefined };
}
export interface StartCheckTools {
  presence(provider: AgentId): { installed: boolean; installing: boolean; error: string | null };
}

const shown = (r: Route) => ({ agent: r.agent, model: r.model });

export function startCheck(
  db: Db,
  scheduler: StartCheckScheduler,
  tools: StartCheckTools,
  query: StartCheckQuery,
): StartCheck {
  const persona = query.persona ?? 'coder';
  const settings = getFactorySettings(db);
  const localOnly = Boolean(query.projectId) && projectIsLocalOnly(db, query.projectId!);
  const signedIn = ({ agent, model }: Pick<Route, 'agent' | 'model'>) =>
    isLocalModel(model) || (settings.providerAuth?.[agent].authenticated ?? true);
  const chainOf = (agent?: AgentId) =>
    resolveRunRoutes(db, persona, { agent, model: query.model }, query.projectId);
  const wanted = chainOf(query.agent);
  let chain = wanted;
  if (localOnly) {
    try {
      const picked = Boolean(query.agent ?? (query.model !== 'auto' && query.model));
      const { routes, routeIndex } = localOnlyRoutes(db, wanted, 0, picked);
      chain = routes.slice(routeIndex);
    } catch {
      return {
        route: shown(wanted[0]!),
        problem: { kind: 'no_local_model', localOnly: true },
        instead: null,
      };
    }
  }
  /** Its agent can start: a run on another one could only fail. */
  const ready = (r: Route) => tools.presence(r.agent).installed && signedIn(r) && routeUsable(db, r);
  if (settings.quotaPolicy.failed === 'fallback' && !ready(chain[0]!)) {
    const takesOver = chain.findIndex((r) => ready(r) && scheduler.startable([r], query.projectId).open);
    if (takesOver > 0) chain = chain.slice(takesOver);
  }
  const { open, limitedUntil } = scheduler.startable(chain, query.projectId);
  const route = open ?? chain[0]!;

  /** Another enabled agent that is installed, signed in and not at its limit. */
  const instead = (): StartCheck['instead'] => {
    if (localOnly) return null;
    for (const agent of settings.enabledProviders) {
      if (agent === route.agent || !tools.presence(agent).installed) continue;
      const [first] = resolveRunRoutes(db, persona, { agent }, query.projectId);
      if (
        first &&
        signedIn(first) &&
        routeUsable(db, first) &&
        scheduler.startable([first], query.projectId).open
      )
        return shown(first);
    }
    return null;
  };

  if (route.agent === 'opencode' && !isLocalModel(route.model))
    return {
      route: shown(route),
      problem: { kind: 'no_local_model', localOnly: false },
      instead: instead(),
    };
  const tool = tools.presence(route.agent);
  if (!tool.installed)
    return {
      route: shown(route),
      problem: { kind: 'not_installed', installing: tool.installing, error: tool.error },
      instead: instead(),
    };
  if (!signedIn(route)) return { route: shown(route), problem: { kind: 'signed_out' }, instead: instead() };
  if (scheduler.state().finishing)
    return { route: shown(route), problem: { kind: 'finishing' }, instead: null };
  if (scheduler.state().waitsForDisk)
    return { route: shown(route), problem: { kind: 'disk' }, instead: null };
  const server = endpointRow(db, parseLocalModel(route.model)?.endpointId ?? '');
  if (server) {
    const away = scheduler.state().windows.find((w) => laneCovers(w, laneOf(route)));
    if (!open)
      return {
        route: shown(route),
        problem: { kind: 'server_away', reason: away?.message ?? `${server.name} cannot be used.` },
        instead: instead(),
      };
    return {
      route: shown(route),
      problem:
        endpointBusy(db, server.id) >= server.maxParallel
          ? { kind: 'server_busy', name: server.name, max: server.maxParallel }
          : null,
      instead: null,
    };
  }
  const costsUntil = open ? null : waitsForCosts(db, route, query.projectId);
  if (costsUntil)
    return {
      route: shown(route),
      problem: {
        kind: 'cost_limit',
        until: costsUntil.toISOString(),
        ofProject: costHold(db) === null,
      },
      instead: instead(),
    };
  if (!open)
    return {
      route: shown(route),
      problem: { kind: 'usage_limit', until: limitedUntil?.toISOString() ?? null },
      instead: instead(),
    };
  const { busy, maxConcurrentRuns: max } = scheduler.state();
  if (busy >= max)
    return {
      route: shown(route),
      problem: { kind: 'no_slot', max, canRaise: max < MAX_CONCURRENCY },
      instead: null,
    };
  return { route: shown(route), problem: null, instead: null };
}
