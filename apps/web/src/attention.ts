import { HOLD_LABELS, type Run, type Ticket } from '@emberline/protocol';
import { t, tServer } from './i18n';

/**
 * Whether a pushed ticket must refresh the runs: a hold is attention only while its ticket is in
 * Review (core decides), and a ticket move emits no run event. True when the status changed, the
 * ticket is new, or its project's tickets are not cached (no way to tell); not for other edits.
 */
export function ticketEventRecomputesAttention(
  cached: readonly Pick<Ticket, 'id' | 'status'>[] | undefined,
  ticket: Pick<Ticket, 'id' | 'status'>,
): boolean {
  const before = cached?.find((t) => t.id === ticket.id);
  return !before || before.status !== ticket.status;
}

export type TicketName = { key: string; title: string };

/** What a run is called in a list: the ticket's key and current title; the run title when the ticket is not known. */
export function inboxHeading(
  run: Run,
  ticketsById: ReadonlyMap<string, TicketName>,
): { key: string | null; title: string } {
  const ticket = run.ticketId ? ticketsById.get(run.ticketId) : undefined;
  return ticket
    ? { key: ticket.key, title: ticket.title }
    : { key: null, title: run.title ?? t('Untitled run') };
}

/** A hold's detail is normally already a label; raw keys map through HOLD_LABELS, anything else (agent text) stays as is. */
export function holdLabel(detail: string): string {
  return Object.hasOwn(HOLD_LABELS, detail) ? t(HOLD_LABELS[detail]!) : tServer(detail);
}
