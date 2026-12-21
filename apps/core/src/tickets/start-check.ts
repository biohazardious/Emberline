/** Why a task started now would not run at once, asked before it is started. */
import {
  type AgentId,
  MAX_CONCURRENCY,
  type Route,
  type SchedulerState,
  type StartCheck,
  type StartCheckQuery,
} from '@emberline/protocol';
import type { Db } from '../db/index.js';
import { getFactorySettings, resolveRunRoutes } from '../factory/settings.js';

export interface StartCheckScheduler {
  state(): Pick<SchedulerState, 'busy' | 'maxConcurrentRuns'>;
  startable(chain: readonly Route[]): { open: Route | null; limitedUntil: Date | null | undefined };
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
  const signedIn = (agent: AgentId) => settings.providerAuth?.[agent].authenticated ?? true;
  const chainOf = (agent?: AgentId) => resolveRunRoutes(db, persona, { agent, model: query.model });
  const chain = chainOf(query.agent);
  const { open, limitedUntil } = scheduler.startable(chain);
  const route = open ?? chain[0]!;

  /** Another enabled agent that is installed, signed in and not at its limit. */
  const instead = (): StartCheck['instead'] => {
    for (const agent of settings.enabledProviders) {
      if (agent === route.agent || !tools.presence(agent).installed || !signedIn(agent)) continue;
      const [first] = resolveRunRoutes(db, persona, { agent });
      if (first && scheduler.startable([first]).open) return shown(first);
    }
    return null;
  };

  const tool = tools.presence(route.agent);
  if (!tool.installed)
    return {
      route: shown(route),
      problem: { kind: 'not_installed', installing: tool.installing, error: tool.error },
      instead: instead(),
    };
  if (!signedIn(route.agent))
    return { route: shown(route), problem: { kind: 'signed_out' }, instead: instead() };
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
