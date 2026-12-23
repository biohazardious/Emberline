import type { GroupTicket, ProjectGroup } from '@emberline/protocol';
import { useQuery } from '@tanstack/react-query';
import { api } from '../api';
import { useApi } from './useApi';

/** Every group of projects, shared by all that show them. */
export const useProjectGroups = () => useApi<ProjectGroup[]>('/api/project-groups', 10_000);

export const groupOf = (
  groups: readonly ProjectGroup[] | undefined,
  projectId: string,
): ProjectGroup | undefined => groups?.find((g) => g.projects.some((p) => p.projectId === projectId));

/** The open tasks of a group, and the finished ones an open task waited for. */
export function useGroupTickets(groupId: string | undefined): GroupTicket[] | undefined {
  return useQuery({
    queryKey: ['api', `/api/project-groups/${groupId}/tickets`],
    queryFn: () => api<GroupTicket[]>(`/api/project-groups/${groupId}/tickets`),
    enabled: groupId !== undefined,
    refetchInterval: 10_000,
  }).data;
}
