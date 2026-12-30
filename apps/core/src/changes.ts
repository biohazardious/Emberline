import { EventEmitter } from 'node:events';

/** What open pages read once and are told about when it changes. */
export type Changed = 'projects' | 'settings';

/** `change` for the open pages (`/api/events`); several changes at once are told once. */
export const changes = new EventEmitter<{ change: [Changed] }>();
// One listener per open page.
changes.setMaxListeners(0);

const waiting = new Set<Changed>();

/** Tells the open pages to read it again, once what runs now (a transaction, for one) is over. */
export function tellChanged(what: Changed): void {
  if (waiting.has(what)) return;
  waiting.add(what);
  setImmediate(() => {
    waiting.delete(what);
    changes.emit('change', what);
  });
}
