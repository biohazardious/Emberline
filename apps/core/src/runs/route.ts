import {
  type AgentId,
  BUILTIN_MODELS,
  isKnownAgent,
  localModelName,
  MODEL_ID_RE,
  parseRouteTag,
  resolveCliModel,
  ROUTE_TAG,
  type Route,
} from '@emberline/protocol';
import type { runs } from '../db/schema.js';

export { parseRouteTag, ROUTE_TAG, routingTag, withoutRouteTag, withRouteTag } from '@emberline/protocol';

type RunRow = typeof runs.$inferSelect;

/** The run's model; legacy rows keep it only in the prompt's route tag. */
export function runModel(row: Pick<RunRow, 'model' | 'prompt'>): string | null {
  return row.model ?? parseRouteTag(row.prompt)?.model ?? null;
}

/** The run's chain; a legacy row (`[]`) is the single route it runs on. */
export function runRoutes(
  row: Pick<RunRow, 'routes' | 'agent' | 'model' | 'prompt' | 'credential'>,
): Route[] {
  if (row.routes.length > 0) return row.routes;
  return [{ agent: row.agent, model: runModel(row) ?? 'auto', credential: row.credential } as Route];
}

/** The route this run uses; the row's own columns are authoritative, `routeIndex` only says where in `routes` it is. */
export function currentRoute(
  row: Pick<RunRow, 'routes' | 'routeIndex' | 'agent' | 'model' | 'prompt' | 'credential'>,
): Route {
  return { agent: row.agent, model: runModel(row) ?? 'auto', credential: row.credential } as Route;
}

/** What a route on `auto` has always launched with where that is not the CLI's own default. */
const AUTO_MODEL: Partial<Record<AgentId, string>> = { antigravity: 'argon' };

/**
 * The pre-discovery behaviour: what each CLI got for a built-in id before Emberline read its model
 * list. A provider whose list was never read keeps it, so a route that worked then still works.
 * Copilot had no `--model`; Codex knows no family names; Claude's aliases always resolve.
 */
function preDiscoveryCliModel(agent: AgentId, id: string): string | undefined {
  if (agent === 'aider' || agent === 'antigravity') return id;
  return undefined;
}

/**
 * The id `agent`'s CLI is launched with for a stored model id, from the catalog. `cliModel`
 * undefined leaves the CLI on its own default; `unresolved` names a stored id the CLI's list
 * (once read, `listRead`) does not offer, which the run notes. A CLI is only ever handed one
 * safe word.
 */
export function launchModel(
  agent: AgentId,
  model: string | null | undefined,
  listRead: boolean,
  credential?: string,
): { cliModel?: string; unresolved?: string } {
  const named = model && model !== 'auto' ? model : undefined;
  const wanted = named ?? AUTO_MODEL[agent];
  if (!wanted) return {};
  const resolved = resolveCliModel(agent, wanted, credential);
  const builtin = (BUILTIN_MODELS[agent] ?? []).some((m) => m.id === wanted && !m.retired);
  const cliModel = resolved ?? (builtin && !listRead ? preDiscoveryCliModel(agent, wanted) : undefined);
  if (cliModel && MODEL_ID_RE.test(cliModel)) return { cliModel };
  // Nothing to note before the list was read (the CLI's default is what ran then too), nor for an
  // `auto` default the catalog lacks: nobody named a model.
  return named && (listRead || !builtin) ? { unresolved: named } : {};
}

/** The id the CLI runs `model` as, for reading its limit messages (no default, no note). */
export function cliModelOf(
  agent: string,
  model: string | null | undefined,
  listRead: boolean,
): string | undefined {
  // An old run's agent may be gone (Gemini CLI): it has no CLI to read limits for.
  if (!model || model === 'auto' || !isKnownAgent(agent)) return undefined;
  return launchModel(agent, model, listRead).cliModel;
}

const TITLE_MAX = 80;

/** The title of a run without a ticket: the first line of its prompt that says something, cut at a word. */
export function promptTitle(prompt: string): string | null {
  const line = prompt
    .replaceAll(new RegExp(ROUTE_TAG.source, 'gi'), '')
    .split('\n')
    .map((l) =>
      l
        .replace(/^[\s#>*-]+/, '')
        .replace(/\s+/g, ' ')
        .trim(),
    )
    .find((l) => /[\p{L}\p{N}]/u.test(l));
  if (!line) return null;
  if (line.length <= TITLE_MAX) return line;
  const cut = line.slice(0, TITLE_MAX - 1);
  const space = cut.lastIndexOf(' ');
  return `${(space > TITLE_MAX / 2 ? cut.slice(0, space) : cut).trimEnd()}…`;
}

/** A step of a chain in a message: the agent and its model. */
export const routeName = (route: { agent: string; model: string }): string =>
  `${route.agent} (${localModelName(route.model)})`;
