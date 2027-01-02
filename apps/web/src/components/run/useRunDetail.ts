import type { Run, RunDetail, RunEvent } from '@emberline/protocol';
import { queryOptions, useQuery, useQueryClient } from '@tanstack/react-query';
import { useRef } from 'react';
import { api } from '../../api';

/** The run by itself as it was when its state last changed: everything on its page asks for it once. */
const detailQuery = (run: Run) =>
  queryOptions({
    queryKey: ['run-detail', run.id, run.stateChangedAt],
    queryFn: () => api<RunDetail>(`/api/runs/${run.id}`),
    staleTime: Infinity,
  });

export const useRunDetail = (run: Run, enabled = true): RunDetail | undefined =>
  useQuery({ ...detailQuery(run), enabled }).data;

/** What happened in the run, oldest first. After the first time only what is new is asked for. */
export function useRunEvents(run: Run): { events: RunEvent[]; loading: boolean } {
  const client = useQueryClient();
  const known = useRef<{ run: string; events: RunEvent[] }>(undefined);
  const query = useQuery({
    queryKey: ['run-events', run.id, run.stateChangedAt, run.lastEvent],
    queryFn: async () => {
      const before = known.current?.run === run.id ? known.current.events : undefined;
      const last = before?.at(-1);
      const events = last
        ? [...before!, ...(await api<RunEvent[]>(`/api/runs/${run.id}/events?after=${last.id}`))]
        : (await client.fetchQuery(detailQuery(run))).events;
      known.current = { run: run.id, events };
      return events;
    },
    placeholderData: (before, previous) => (previous?.queryKey[1] === run.id ? before : undefined),
  });
  return { events: query.data ?? [], loading: query.isPending };
}
