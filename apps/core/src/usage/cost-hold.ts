/**
 * Work that is billed per token waits while the month's cost limit, or the one of its project, is reached. In memory: `costs.ts`
 * works it out again at every start, and after each step of such work.
 */
import { type AgentId, laneOf, PROVIDER_RUNTIME } from '@emberline/protocol';
import type { Db } from '../db/index.js';
import { conflict } from '../errors.js';

export interface CostHold {
  since: Date;
  /** When the next month begins. */
  until: Date;
}

interface Holds {
  all: CostHold | null;
  /** Projects that reached a limit of their own. */
  projects: ReadonlyMap<string, CostHold>;
}

const NONE: Holds = { all: null, projects: new Map() };
const held = new WeakMap<Db, Holds>();

const same = (a: CostHold | null | undefined, b: CostHold | null | undefined) =>
  a?.until.getTime() === b?.until.getTime();
const goesOn = (hold: CostHold | null | undefined): CostHold | null =>
  hold && hold.until.getTime() > Date.now() ? hold : null;

/** Returns whether that changed anything. */
export function holdForCosts(
  db: Db,
  all: CostHold | null,
  projects: ReadonlyMap<string, CostHold> = NONE.projects,
): boolean {
  const before = held.get(db) ?? NONE;
  held.set(db, { all, projects });
  return (
    !same(before.all, all) ||
    before.projects.size !== projects.size ||
    [...projects].some(([id, hold]) => !same(before.projects.get(id), hold))
  );
}

/** The hold on all paid work, or on that of the project. */
export function costHold(db: Db, projectId?: string): CostHold | null {
  return (
    goesOn((held.get(db) ?? NONE).all) ?? (projectId === undefined ? null : projectCostHold(db, projectId))
  );
}

/** The hold of the project's own limit alone. */
export const projectCostHold = (db: Db, projectId: string): CostHold | null =>
  goesOn((held.get(db) ?? NONE).projects.get(projectId));

/** When the first hold there is ends. */
export function costHoldEnds(db: Db): number | undefined {
  const { all, projects } = held.get(db) ?? NONE;
  const ends = [all, ...projects.values()].flatMap((hold) => goesOn(hold)?.until.getTime() ?? []);
  return ends.length > 0 ? Math.min(...ends) : undefined;
}

type Billed = { agent: string; model: string | null | undefined; credential: string };

/** Whether each token of it is paid for: on an API key, and not with a model on the user's own server. */
export const paidPerToken = (route: Billed): boolean => laneOf(route).credential === 'api_key';

/** Every agent that can work on an API key: their lanes are closed together. */
export const PAID_AGENTS = (Object.keys(PROVIDER_RUNTIME) as AgentId[]).filter((agent) =>
  PROVIDER_RUNTIME[agent].credentials.includes('api_key'),
);

/** Until when the route waits for a cost limit in this project; null when it does not. */
export function waitsForCosts(db: Db, route: Billed, projectId: string | undefined): Date | null {
  const hold = costHold(db, projectId);
  return hold && paidPerToken(route) ? hold.until : null;
}

export function refuseAtCostLimit(db: Db, route: Billed, projectId: string): void {
  if (!waitsForCosts(db, route, projectId)) return;
  throw conflict(
    costHold(db)
      ? 'The monthly cost limit is reached, so nothing works on an API key now. Raise the limit in Settings, under Usage limits, or continue with another agent.'
      : 'The monthly cost limit of this project is reached, so nothing in it works on an API key now. Raise the limit in the project settings, under Usage, or continue with another agent.',
    'cost_limit',
  );
}
