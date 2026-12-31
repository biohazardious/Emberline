import { type Run, type Ticket, uniqueLabels } from '@emberline/protocol';
import { matchesFilter, type TaskFacts, type TaskFilter, type TaskStatusKey } from './taskFilter';

export function isTicketBlocked(ticket: Ticket): boolean {
  return ticket.blockedBy.length > 0 || (ticket.completion?.blockers.length ?? 0) > 0;
}

function ticketStatuses(ticket: Ticket, run: Run | undefined): TaskStatusKey[] {
  if (ticket.status === 'done') return ['done'];
  const started = ticket.status === 'in_progress' || ticket.status === 'review';
  const status = run ? run.status.kind : started ? 'in_progress' : 'not_started';
  return isTicketBlocked(ticket) ? [status, 'blocked'] : [status];
}

/** A task's own labels and those of its issue. */
export const labelsOf = (ticket: Ticket): string[] =>
  uniqueLabels([...ticket.labels, ...(ticket.external?.labels ?? [])]);

/** The search looks in the task's text, its labels, its issue, and its branch and agent. */
export function ticketFacts(
  ticket: Ticket,
  run: Run | undefined,
  /** The descriptions the list left out, by id. */
  texts?: ReadonlyMap<string, string>,
): TaskFacts {
  return {
    text: [
      ticket.key,
      ticket.title,
      ticket.brief ? (texts?.get(ticket.id) ?? '') : ticket.body,
      ticket.external ? `#${ticket.external.number}` : '',
      ...labelsOf(ticket),
      run ? `${run.branch ?? ''} ${run.agent}` : '',
    ].join(' '),
    statuses: ticketStatuses(ticket, run),
    persona: ticket.persona,
    priority: ticket.priority,
    labels: labelsOf(ticket),
  };
}

export function filterTickets(
  tickets: readonly Ticket[],
  latestRunByTicket: ReadonlyMap<string, Run>,
  filter: TaskFilter,
  texts?: ReadonlyMap<string, string>,
): Ticket[] {
  return tickets.filter((ticket) =>
    matchesFilter(ticketFacts(ticket, latestRunByTicket.get(ticket.id), texts), filter),
  );
}
