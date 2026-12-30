/**
 * Work that is billed per token waits while the month's cost limit is reached. In memory: `costs.ts`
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

const held = new WeakMap<Db, CostHold>();

/** Returns whether that changed anything. */
export function holdForCosts(db: Db, hold: CostHold | null): boolean {
  const before = held.get(db);
  if (before?.until.getTime() === hold?.until.getTime()) return false;
  if (hold) held.set(db, hold);
  else held.delete(db);
  return true;
}

export function costHold(db: Db): CostHold | null {
  const hold = held.get(db);
  return hold && hold.until.getTime() > Date.now() ? hold : null;
}

type Billed = { agent: string; model: string | null | undefined; credential: string };

/** Whether each token of it is paid for: on an API key, and not with a model on the user's own server. */
export const paidPerToken = (route: Billed): boolean => laneOf(route).credential === 'api_key';

/** Every agent that can work on an API key: their lanes are closed together. */
export const PAID_AGENTS = (Object.keys(PROVIDER_RUNTIME) as AgentId[]).filter((agent) =>
  PROVIDER_RUNTIME[agent].credentials.includes('api_key'),
);

/** Until when the route waits for the cost limit; null when it does not. */
export function waitsForCosts(db: Db, route: Billed): Date | null {
  const hold = costHold(db);
  return hold && paidPerToken(route) ? hold.until : null;
}

export function refuseAtCostLimit(db: Db, route: Billed): void {
  if (waitsForCosts(db, route))
    throw conflict(
      'The monthly cost limit is reached, so nothing works on an API key now. Raise the limit in Settings, under Usage limits, or continue with another agent.',
      'cost_limit',
    );
}
