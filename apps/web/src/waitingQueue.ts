/** Going through what waits for a person one by one, from Home over the runs' own pages. */
import type { Run } from '@emberline/protocol';
import { homeGroups } from './homeGroups';
import { runPath } from './projectPaths';

/** What waits for a person, in Home's order: first what needs them, then what is ready to review. */
export const waitingRuns = (runs: readonly Run[], projects: readonly string[] | null = null): Run[] =>
  homeGroups(projects ? runs.filter((r) => projects.includes(r.projectId)) : runs)
    .filter((g) => g.kind === 'needs_you' || g.kind === 'ready')
    .flatMap((g) => g.runs);

/** Where a waiting run is answered: a finished one at its changes. */
export const waitingPath = (run: Run): string =>
  runPath(run.id, run.status.kind === 'ready' && run.worktreePath ? 'changes' : 'activity');

export interface WaitingQueue {
  /** The projects Home showed; null for all of them. */
  projects: readonly string[] | null;
  /** Every run that waited since it began. Kept, so that nobody loses their place when one is answered. */
  order: readonly string[];
}

let queue: WaitingQueue | null = null;
const listeners = new Set<() => void>();

export const currentQueue = (): WaitingQueue | null => queue;

export function setQueue(next: WaitingQueue | null): void {
  queue = next;
  for (const listener of listeners) listener();
}

export function onQueue(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export interface QueuePlace {
  order: readonly string[];
  /** From 1; null once this run waits no more. */
  position: number | null;
  total: number;
  previous: Run | null;
  next: Run | null;
  /** Where an answer leads: the next one, or one that was passed over. */
  onward: Run | null;
}

/** Where a run stands in the queue; null when it is not one of it. What began to wait meanwhile comes last. */
export function placeInQueue(
  { projects, order: before }: WaitingQueue,
  runs: readonly Run[],
  id: string,
): QueuePlace | null {
  const waiting = new Map(waitingRuns(runs, projects).map((r) => [r.id, r]));
  const order = [...new Set([...before, ...waiting.keys()])];
  const at = order.indexOf(id);
  if (at < 0) return null;
  const still = (ids: string[]) => ids.flatMap((other) => waiting.get(other) ?? []);
  const earlier = still(order.slice(0, at));
  const later = still(order.slice(at + 1));
  return {
    order,
    position: waiting.has(id) ? earlier.length + 1 : null,
    total: waiting.size,
    previous: earlier.at(-1) ?? null,
    next: later[0] ?? null,
    onward: later[0] ?? earlier[0] ?? null,
  };
}
