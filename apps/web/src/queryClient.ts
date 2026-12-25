import { QueryClient } from '@tanstack/react-query';
import { ApiRequestError, UnreachableError } from './api';

/** One cache for the whole app: views asking for the same data share a single request. */
export const queryClient = new QueryClient({
  defaultOptions: {
    mutations: { networkMode: 'always' },
    queries: {
      // Emberline often runs on this computer or in the home network: a browser that is "offline" may
      // still reach it, and one that cannot has to say so instead of waiting in silence.
      networkMode: 'always',
      refetchOnReconnect: true,
      // Fresh enough for a dashboard; live data arrives over /api/events anyway.
      staleTime: 2_000,
      // What is polled is asked again anyway, and an open page should soon say that the server is away.
      // 4xx answers (401, 404) do not get better by retrying.
      retry: (failures, error) =>
        failures < 2 &&
        !(error instanceof UnreachableError) &&
        !(error instanceof ApiRequestError && error.status < 500),
    },
  },
});
