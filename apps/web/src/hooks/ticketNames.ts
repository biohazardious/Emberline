import type { Run, Ticket } from '@emberline/protocol';
import { useQueries } from '@tanstack/react-query';
import { useMemo } from 'react';
import type { TicketName } from '../attention';
import { ticketsQuery } from './liveData';

/** Ticket key and title by id, from the projects' ticket lists (stable reference: re-run only on new data). */
const ticketNames = (lists: { data?: Ticket[] }[]): Map<string, TicketName> =>
  new Map(lists.flatMap((q) => (q.data ?? []).map((t) => [t.id, { key: t.key, title: t.title }] as const)));

/** The names of the tasks these runs work on. */
export function useTicketNames(runs: readonly Run[]): Map<string, TicketName> {
  const projects = useMemo(
    () => [...new Set(runs.filter((r) => r.ticketId).map((r) => r.projectId))].sort(),
    [runs],
  );
  return useQueries({ queries: projects.map(ticketsQuery), combine: ticketNames });
}
