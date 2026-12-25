import type { AwayState, Run, RunDetail, SchedulerState, Ticket } from '@emberline/protocol';
import { queryOptions, useQuery, useQueryClient } from '@tanstack/react-query';
import { useCallback } from 'react';
import { api } from '../api';
import { ticketEventRecomputesAttention } from '../attention';
import { invalidateModelCatalog } from '../modelCatalog';
import { toastError } from '../toast';
import { upsert, useEvents } from './useEvents';
import { t, tServer } from '../i18n';

/** Query keys of the data `/api/events` keeps live. */
export const liveKeys = {
  runs: ['runs'] as const,
  tickets: (projectId: string) => ['tickets', projectId] as const,
  scheduler: ['scheduler'] as const,
};

/** The assistant's chat about a project, or about all of them. */
export const assistantChatUrl = (projectId: string | null): string =>
  `/api/assistant/messages${projectId === null ? '' : `?projectId=${encodeURIComponent(projectId)}`}`;

/**
 * Mounted once (inside the authenticated shell): applies pushed events to the query cache and
 * refetches live data after every reconnect, so no update is missed while disconnected.
 */
export function LiveEvents(): null {
  const client = useQueryClient();
  useEvents(
    (event) => {
      switch (event.type) {
        case 'run':
          client.setQueryData<Run[]>(liveKeys.runs, (list) => (list ? upsert(list, event.run) : list));
          void client.invalidateQueries({ queryKey: ['run-recovery', event.run.id] });
          break;
        case 'run_removed':
          client.setQueryData<Run[]>(liveKeys.runs, (list) => list?.filter((r) => r.id !== event.id));
          break;
        case 'ticket': {
          const key = liveKeys.tickets(event.ticket.projectId);
          // Decided before the cache takes the new ticket: a move in or out of Review (or a new run
          // starting it) changes held attention, which only core computes.
          const recompute = ticketEventRecomputesAttention(client.getQueryData<Ticket[]>(key), event.ticket);
          client.setQueryData<Ticket[]>(key, (list) => (list ? upsert(list, event.ticket) : list));
          if (recompute) void client.invalidateQueries({ queryKey: liveKeys.runs });
          break;
        }
        case 'ticket_removed':
          client.setQueryData<Ticket[]>(liveKeys.tickets(event.projectId), (list) =>
            list?.filter((t) => t.id !== event.id),
          );
          void client.invalidateQueries({ queryKey: liveKeys.runs });
          break;
        case 'scheduler':
          {
            const before = client.getQueryData<SchedulerState>(liveKeys.scheduler);
            client.setQueryData(liveKeys.scheduler, event.scheduler);
            // A limit that starts, moves or ends changes until when the paused runs wait, and so does
            // letting the agents finish, and a disk that is almost full.
            if (
              JSON.stringify(before?.windows) !== JSON.stringify(event.scheduler.windows) ||
              !before?.finishing !== !event.scheduler.finishing ||
              !before?.waitsForDisk !== !event.scheduler.waitsForDisk
            )
              void client.invalidateQueries({ queryKey: liveKeys.runs });
            // The banner tells of it, and /api/system is read only now and then.
            if (!before?.waitsForDisk !== !event.scheduler.waitsForDisk)
              void client.invalidateQueries({ queryKey: ['api', '/api/system'] });
          }
          break;
        case 'notices':
          client.setQueryData(['api', '/api/notices'], event.notices);
          break;
        case 'away': {
          const { type: _, ...state } = event;
          // A read still on its way may be from before this change.
          void client
            .cancelQueries({ queryKey: ['api', '/api/away'] })
            .then(() => client.setQueryData<AwayState>(['api', '/api/away'], state));
          break;
        }
        case 'assistant':
          void client.invalidateQueries({ queryKey: ['api', assistantChatUrl(event.projectId)] });
          void client.invalidateQueries({ queryKey: ['api', '/api/assistant'] });
          break;
        case 'deploy':
          void client.invalidateQueries({ queryKey: ['api', `/api/projects/${event.projectId}/deploy`] });
          break;
        case 'models':
          // A read in the background found other models: every picker and the provider cards list them.
          void invalidateModelCatalog(client);
          break;
        case 'project_notice':
          toastError(
            t("An agent's {file} was ignored ({issue}). It is kept as {rejectedAs}.", {
              file: event.notice.file,
              issue: tServer(event.notice.issue),
              rejectedAs: event.notice.rejectedAs,
            }),
          );
          break;
      }
    },
    () => {
      void client.invalidateQueries({ queryKey: liveKeys.runs });
      void client.invalidateQueries({ queryKey: ['tickets'] });
      void client.invalidateQueries({ queryKey: ['run-recovery'] });
      void client.invalidateQueries({ queryKey: liveKeys.scheduler });
      void client.invalidateQueries({ queryKey: ['api', '/api/notices'] });
      void client.invalidateQueries({ queryKey: ['api', '/api/away'] });
      void client.invalidateQueries({
        predicate: ({ queryKey: [, url] }) =>
          typeof url === 'string' && (url.startsWith('/api/assistant') || url.endsWith('/deploy')),
      });
      void invalidateModelCatalog(client);
    },
  );
  return null;
}

function useRefresh(refetch: () => Promise<unknown>): () => Promise<void> {
  return useCallback(async () => {
    await refetch();
  }, [refetch]);
}

/** All runs, kept live by {@link LiveEvents}. */
/** One run by itself: one that has only just started is not in the list yet. */
export const runQuery = (id: string) =>
  queryOptions({
    queryKey: ['run', id],
    queryFn: () => api<RunDetail>(`/api/runs/${encodeURIComponent(id)}`),
    retry: false,
  });

export function useRuns(): {
  runs: Run[] | undefined;
  loading: boolean;
  error: unknown;
  refresh: () => Promise<void>;
} {
  const query = useQuery({
    queryKey: liveKeys.runs,
    queryFn: () => api<Run[]>('/api/runs'),
    staleTime: Infinity,
  });
  return {
    runs: query.data,
    loading: query.isPending,
    error: query.error ?? undefined,
    refresh: useRefresh(query.refetch),
  };
}

/** Query options of a project's tickets, kept live by {@link LiveEvents} (shared by every reader). */
export const ticketsQuery = (projectId: string) => ({
  queryKey: liveKeys.tickets(projectId),
  queryFn: () => api<Ticket[]>(`/api/projects/${projectId}/tickets`),
  staleTime: Infinity,
});

/** A project's tickets, kept live by {@link LiveEvents}. */
export function useTickets(projectId: string): {
  tickets: Ticket[] | undefined;
  loading: boolean;
  error: unknown;
  /** Optimistic local update; the server echo overwrites it. */
  patchLocal: (ticket: Ticket) => void;
  refresh: () => Promise<void>;
} {
  const client = useQueryClient();
  const query = useQuery(ticketsQuery(projectId));
  const patchLocal = useCallback(
    (ticket: Ticket) =>
      client.setQueryData<Ticket[]>(liveKeys.tickets(projectId), (list) => upsert(list, ticket)),
    [client, projectId],
  );
  return {
    tickets: query.data,
    loading: query.isPending,
    error: query.error ?? undefined,
    patchLocal,
    refresh: useRefresh(query.refetch),
  };
}

/** Live quota scheduler state (slots, queue, exhausted window). */
export function useScheduler(): {
  scheduler: SchedulerState | undefined;
  loading: boolean;
  error: unknown;
  setScheduler: (state: SchedulerState) => void;
  refresh: () => Promise<void>;
} {
  const client = useQueryClient();
  const query = useQuery({
    queryKey: liveKeys.scheduler,
    queryFn: () => api<SchedulerState>('/api/scheduler'),
    staleTime: Infinity,
  });
  const setScheduler = useCallback(
    (state: SchedulerState) => client.setQueryData(liveKeys.scheduler, state),
    [client],
  );
  return {
    scheduler: query.data,
    loading: query.isPending,
    error: query.error ?? undefined,
    setScheduler,
    refresh: useRefresh(query.refetch),
  };
}

/** A run's task; undefined for a run without one, and until the project's tasks are read. */
export function useProjectTicket(run: Pick<Run, 'projectId' | 'ticketId'>): Ticket | undefined {
  const { data } = useQuery({ ...ticketsQuery(run.projectId), enabled: run.ticketId !== null });
  return run.ticketId ? data?.find((t) => t.id === run.ticketId) : undefined;
}
