import { RUN_STATUS_LABELS, type Run, type Ticket } from '@emberline/protocol';
import { PERSONA_BY_ID } from './components/PersonaBadge';
import { fold, t } from './i18n';

export const PRIORITY_LABELS = [t('Low'), t('Normal'), t('High'), t('Urgent')] as const;

export function isTicketBlocked(ticket: Ticket): boolean {
  return ticket.blockedBy.length > 0 || (ticket.completion?.blockers.length ?? 0) > 0;
}

/**
 * What one filter field looks in: the task's text, its issue, its branch and agent, and the words the
 * card shows for its persona, priority and status. So "urgent", "qa" and "needs you" are filters too.
 */
function searchable(ticket: Ticket, run: Run | undefined): string {
  const persona = PERSONA_BY_ID[ticket.persona];
  const words = [
    ticket.key,
    ticket.title,
    ticket.body,
    persona.label,
    persona.shortLabel,
    PRIORITY_LABELS[ticket.priority],
    isTicketBlocked(ticket) ? t('blocked waiting') : '',
    ticket.external ? `#${ticket.external.number} ${ticket.external.labels.join(' ')}` : '',
    run ? `${run.branch ?? ''} ${run.agent} ${t(RUN_STATUS_LABELS[run.status.kind])}` : '',
  ];
  return fold(words.join(' '));
}

/** The tasks that hold every word of `query`. */
export function filterTickets(
  tickets: readonly Ticket[],
  latestRunByTicket: ReadonlyMap<string, Run>,
  query: string,
): Ticket[] {
  const words = fold(query).split(/\s+/).filter(Boolean);
  if (words.length === 0) return [...tickets];
  return tickets.filter((ticket) => {
    const text = searchable(ticket, latestRunByTicket.get(ticket.id));
    return words.every((word) => text.includes(word));
  });
}
