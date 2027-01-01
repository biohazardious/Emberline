import type {
  WorkspaceFileContentResponse,
  WorkspaceFileListResponse,
  WorkspaceFileListUpdate,
} from '@emberline/protocol';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useCallback } from 'react';
import { api } from '../api';
import type { ApiQuery } from './useApi';

/** How often the list is read again: while an agent works there, and while only a person or a tool could. */
const AT_WORK_MS = 6_000;
const AT_REST_MS = 20_000;

/** Workspace file tree for `targetId` (`'main'` or a run id); a list that is still the same is not sent again. */
export function useWorkspaceFiles(
  projectId: string,
  targetId: string,
  atWorkIn: (workspacePath: string) => boolean,
): Omit<ApiQuery<WorkspaceFileListResponse>, 'setData'> {
  const client = useQueryClient();
  const url = `/api/projects/${projectId}/files?targetId=${encodeURIComponent(targetId)}`;
  const queryKey = ['api', url];
  const query = useQuery({
    queryKey,
    queryFn: async () => {
      const before = client.getQueryData<WorkspaceFileListResponse>(queryKey);
      const have = before?.version ? `&have=${before.version}` : '';
      const update = await api<WorkspaceFileListUpdate>(`${url}${have}`);
      return 'unchanged' in update ? before! : update;
    },
    refetchInterval: ({ state: { data } }) =>
      data && !atWorkIn(data.workspacePath) ? AT_REST_MS : AT_WORK_MS,
  });
  const { refetch } = query;
  const refresh = useCallback(async () => {
    await refetch();
  }, [refetch]);
  return { data: query.data, error: query.error ?? undefined, loading: query.isPending, refresh };
}

/** Fetches file content through the query client so concurrent reads share in-flight requests. */
export function useWorkspaceFileLoader(projectId: string, targetId: string) {
  const client = useQueryClient();
  return useCallback(
    (relPath: string) => {
      const url = `/api/projects/${projectId}/files/content?targetId=${encodeURIComponent(targetId)}&path=${encodeURIComponent(relPath)}`;
      return client.fetchQuery({
        queryKey: ['api', url],
        queryFn: () => api<WorkspaceFileContentResponse>(url),
        staleTime: 0,
      });
    },
    [client, projectId, targetId],
  );
}
