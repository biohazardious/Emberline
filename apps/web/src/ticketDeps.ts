import type { Ticket, TicketOverlapWait } from '@emberline/protocol';
import { columnLabel } from './boardColumns';
import { t } from './i18n';

type Blocker = Ticket['blockedBy'][number];

/** A blocker by its key, and its project where that is another one. */
export const blockerName = ({ key, otherProject }: Blocker): string =>
  otherProject ? t('{key} in {project}', { key, project: otherProject.name }) : key;

/** Badge text for a card that waits on other tickets, or undefined when nothing blocks it. */
export function waitingLabel(blockedBy: readonly Blocker[]): string | undefined {
  if (blockedBy.length === 0) return undefined;
  const [only] = blockedBy;
  return blockedBy.length === 1 && only
    ? t('⏳ waiting for {key}', { key: blockerName(only) })
    : t('⏳ waiting for {count} tickets', { count: blockedBy.length });
}

/** Hover text listing each blocker with its title and status. */
export function waitingTitle(blockedBy: readonly Blocker[]): string {
  return blockedBy.map((b) => `${blockerName(b)} ${b.title} (${columnLabel(b.status)})`).join('\n');
}

/** Overlap wait shown on a Ready card while a busy run edits overlapping files. */
export function overlapWaitingFor(ticket: Pick<Ticket, 'status' | 'waitingOn'>): TicketOverlapWait | null {
  return ticket.status === 'ready' && ticket.waitingOn ? ticket.waitingOn : null;
}

/** Compact single-line summary for a Ready card's file-overlap wait, e.g. "Waits for EMB-12 (Makefile)". */
export function overlapWaitingLabel(waitingOn: TicketOverlapWait): string {
  const [first, ...rest] = waitingOn.paths;
  if (!first) return t('Waits for {key}', { key: waitingOn.key });
  const extra = rest.length > 0 ? ` +${rest.length}` : '';
  return t('Waits for {key} ({first}{extra})', { key: waitingOn.key, first, extra });
}

/** Full tooltip text listing the busy ticket key and every overlapping path. */
export function overlapWaitingTitle(waitingOn: TicketOverlapWait): string {
  if (waitingOn.paths.length === 0) return t('Waits for {key}', { key: waitingOn.key });
  return t('Waits for {key}:\n{paths}', { key: waitingOn.key, paths: waitingOn.paths.join('\n') });
}

/**
 * Tickets that may be added as a dependency of `ticket`: not itself, not already a dependency,
 * and not a ticket that (transitively) depends on it, since that would close a cycle.
 */
export function dependencyCandidates<T extends Pick<Ticket, 'id' | 'dependsOn'>>(
  ticket: Pick<Ticket, 'id' | 'dependsOn'>,
  all: readonly T[],
): T[] {
  const dependents = new Set<string>();
  let grew = true;
  while (grew) {
    grew = false;
    for (const t of all) {
      if (dependents.has(t.id) || t.id === ticket.id) continue;
      if (t.dependsOn.includes(ticket.id) || t.dependsOn.some((d) => dependents.has(d))) {
        dependents.add(t.id);
        grew = true;
      }
    }
  }
  return all.filter((t) => t.id !== ticket.id && !dependents.has(t.id) && !ticket.dependsOn.includes(t.id));
}

/**
 * What moving `ticket` into In progress does: `start` an agent (unless one runs),
 * `confirm` first when it still waits for other tickets (the drawer asks, like its Start button),
 * or just `move` it.
 */
export function dropIntoInProgress(
  ticket: Pick<Ticket, 'status' | 'blockedBy'>,
  hasLiveRun: boolean,
): 'start' | 'confirm' | 'move' {
  if (ticket.status === 'in_progress' || hasLiveRun) return 'move';
  return ticket.blockedBy.length > 0 ? 'confirm' : 'start';
}
