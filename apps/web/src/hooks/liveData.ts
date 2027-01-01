import {
  aboutChat,
  type AssistantChatId,
  type AwayState,
  chatOf,
  type Run,
  type RunDetail,
  type SchedulerState,
  type Ticket,
} from '@emberline/protocol';
import {
  type Query,
  type QueryClient,
  type QueryFilters,
  queryOptions,
  useQuery,
  useQueryClient,
} from '@tanstack/react-query';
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

/** The assistant's chat about a project, about a group, or about all projects. */
export const assistantChatUrl = (chat: AssistantChatId): string => {
  const { projectId, groupId } = aboutChat(chat);
  const about = groupId ? `?groupId=${encodeURIComponent(groupId)}` : '';
  return `/api/assistant/messages${projectId ? `?projectId=${encodeURIComponent(projectId)}` : about}`;
};

/** The messages of a chat that are loaded when it opens; the ones before them come when asked for. */
export const CHAT_PART = 50;
export const latestInChatUrl = (chat: AssistantChatId): string => {
  const url = assistantChatUrl(chat);
  return `${url}${url.includes('?') ? '&' : '?'}last=${CHAT_PART}`;
};

/** Reads an open chat again, whichever part of it is shown. */
export function refreshChat(client: QueryClient, chat: AssistantChatId): void {
  for (const url of [assistantChatUrl(chat), latestInChatUrl(chat)])
    void client.invalidateQueries({ queryKey: ['api', url] });
}

/** Queries that are read once more when the read on its way is there. */
const readingAgain = new WeakSet<Query>();

/** Reads the matching queries that are being read once more afterwards: the answer may be from before now. */
function readAfterwards(client: QueryClient, filters: QueryFilters): void {
  for (const query of client.getQueryCache().findAll({ ...filters, fetchStatus: 'fetching' })) {
    if (readingAgain.has(query)) continue;
    readingAgain.add(query);
    void Promise.resolve(query.promise)
      .catch(() => undefined)
      .then(() => {
        readingAgain.delete(query);
        return client.invalidateQueries({ queryKey: query.queryKey, exact: true });
      });
  }
}

/** Reads the matching queries again now. A first read on its way is not replaced by that: TanStack keeps it. */
function readAgain(client: QueryClient, filters: QueryFilters): void {
  const { predicate = () => true } = filters;
  readAfterwards(client, {
    ...filters,
    predicate: (query) => query.state.data === undefined && predicate(query),
  });
  void client.invalidateQueries(filters);
}

/** More runs than this are read with the whole list: their ids would make too long an address. */
const RUNS_AT_ONCE = 50;

/** Reads the runs that `match` again, and leaves the others in the list as they are. */
function readRunsAgain(client: QueryClient, match: (run: Run) => boolean): void {
  const before = client.getQueryData<Run[]>(liveKeys.runs)?.filter(match);
  if (!before || before.length > RUNS_AT_ONCE) return readAgain(client, { queryKey: liveKeys.runs });
  // A read of the whole list on its way may be from before now.
  readAfterwards(client, { queryKey: liveKeys.runs });
  if (before.length === 0) return;
  api<Run[]>(`/api/runs?ids=${before.map((run) => run.id).join(',')}`)
    .then((read) => {
      const now = new Map(read.map((run) => [run.id, run]));
      client.setQueryData<Run[]>(liveKeys.runs, (list) =>
        // One that changed meanwhile was told of by an event, which is newer than this read.
        list?.map((run) => (before.includes(run) ? (now.get(run.id) ?? run) : run)),
      );
    })
    .catch(() => client.invalidateQueries({ queryKey: liveKeys.runs }));
}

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
          readAfterwards(client, { queryKey: liveKeys.runs });
          void client.invalidateQueries({ queryKey: ['run-recovery', event.run.id] });
          break;
        case 'run_removed':
          client.setQueryData<Run[]>(liveKeys.runs, (list) => list?.filter((r) => r.id !== event.id));
          readAfterwards(client, { queryKey: liveKeys.runs });
          break;
        case 'ticket': {
          const key = liveKeys.tickets(event.ticket.projectId);
          // Decided before the cache takes the new ticket: a move in or out of Review (or a new run
          // starting it) changes held attention, which only core computes.
          const recompute = ticketEventRecomputesAttention(client.getQueryData<Ticket[]>(key), event.ticket);
          client.setQueryData<Ticket[]>(key, (list) => (list ? upsert(list, event.ticket) : list));
          readAfterwards(client, { queryKey: key });
          if (recompute) readRunsAgain(client, (run) => run.ticketId === event.ticket.id);
          break;
        }
        case 'ticket_removed':
          client.setQueryData<Ticket[]>(liveKeys.tickets(event.projectId), (list) =>
            list?.filter((t) => t.id !== event.id),
          );
          readAfterwards(client, { queryKey: liveKeys.tickets(event.projectId) });
          readRunsAgain(client, (run) => run.ticketId === event.id);
          break;
        case 'scheduler':
          {
            const before = client.getQueryData<SchedulerState>(liveKeys.scheduler);
            client.setQueryData(liveKeys.scheduler, event.scheduler);
            readAfterwards(client, { queryKey: liveKeys.scheduler });
            // A limit that starts, moves or ends changes until when the paused runs wait, and so does
            // letting the agents finish, and a disk that is almost full.
            if (
              JSON.stringify(before?.windows) !== JSON.stringify(event.scheduler.windows) ||
              !before?.finishing !== !event.scheduler.finishing ||
              !before?.waitsForDisk !== !event.scheduler.waitsForDisk
            )
              readRunsAgain(client, (run) => !run.endedAt || run.state === 'rate_limited');
            if (JSON.stringify(before?.windows) !== JSON.stringify(event.scheduler.windows))
              void client.invalidateQueries({ queryKey: ['api', '/api/costs'] });
            // The banner tells of it, and /api/system is read only now and then.
            if (!before?.waitsForDisk !== !event.scheduler.waitsForDisk)
              void client.invalidateQueries({ queryKey: ['api', '/api/system'] });
          }
          break;
        case 'notices':
          client.setQueryData(['api', '/api/notices'], event.notices);
          readAfterwards(client, { queryKey: ['api', '/api/notices'] });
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
          refreshChat(client, chatOf(event));
          void client.invalidateQueries({ queryKey: ['api', '/api/assistant'] });
          break;
        case 'analysis':
          void client.invalidateQueries({
            predicate: ({ queryKey: [, url] }) =>
              typeof url === 'string' && url.startsWith(`/api/projects/${event.projectId}/analyses`),
          });
          break;
        case 'deploy':
          void client.invalidateQueries({ queryKey: ['api', `/api/projects/${event.projectId}/deploy`] });
          break;
        case 'projects':
          readAgain(client, { queryKey: ['api', '/api/projects'] });
          break;
        case 'settings':
          readAgain(client, { queryKey: ['api', '/api/factory/settings'] });
          break;
        case 'models':
          // A read in the background found other models: every picker and the provider cards list them.
          void invalidateModelCatalog(client);
          break;
        case 'project_notice':
          if (event.notice.kind === 'plan_unwritten') {
            toastError(t('The agent finished without writing a plan or ideas. Its run says why.'));
            break;
          }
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
      readAgain(client, { queryKey: liveKeys.runs });
      readAgain(client, { queryKey: ['tickets'] });
      readAgain(client, { queryKey: ['run-recovery'] });
      readAgain(client, { queryKey: liveKeys.scheduler });
      readAgain(client, { queryKey: ['api', '/api/notices'] });
      readAgain(client, { queryKey: ['api', '/api/away'] });
      readAgain(client, { queryKey: ['api', '/api/projects'] });
      readAgain(client, { queryKey: ['api', '/api/factory/settings'] });
      readAgain(client, {
        predicate: ({ queryKey: [, url] }) =>
          typeof url === 'string' &&
          (url.startsWith('/api/assistant') || url.endsWith('/deploy') || url.includes('/analyses')),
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
  queryFn: () => api<Ticket[]>(`/api/projects/${projectId}/tickets?brief=1`),
  staleTime: Infinity,
});

/** The descriptions of a project's tickets, by id: read once someone searches in them. */
export function useTicketTexts(projectId: string, wanted: boolean): ReadonlyMap<string, string> | undefined {
  return useQuery({
    queryKey: ['ticket-texts', projectId],
    queryFn: async () =>
      new Map((await api<Ticket[]>(`/api/projects/${projectId}/tickets`)).map((x) => [x.id, x.body])),
    enabled: wanted,
    staleTime: 60_000,
  }).data;
}

/** The ticket with the texts the list leaves out; undefined until they are there. */
export function useWholeTicket(ticket: Ticket | undefined): { ticket: Ticket | undefined; error: unknown } {
  const { data, error } = useQuery({
    queryKey: ['ticket', ticket?.id, ticket?.updatedAt],
    queryFn: () => api<Ticket>(`/api/tickets/${ticket!.id}`),
    enabled: ticket?.brief === true,
    // While a newer one is read, what was open stays open.
    placeholderData: (before: Ticket | undefined) => (before?.id === ticket?.id ? before : undefined),
  });
  if (!ticket?.brief) return { ticket, error: undefined };
  if (!data) return { ticket: undefined, error };
  const { brief: _, ...shown } = ticket;
  return { ticket: { ...shown, body: data.body, completion: data.completion }, error: undefined };
}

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
