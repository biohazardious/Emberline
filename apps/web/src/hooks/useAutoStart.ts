import type { ProjectAutoStart } from '@emberline/protocol';
import { api } from '../api';
import { useApi } from './useApi';

/** The project's "Start ready tasks automatically" switch. */
export function useAutoStart(projectId: string) {
  const path = `/api/projects/${projectId}/auto-start`;
  // It turns itself off after failed runs and when the daily budget is used up.
  const query = useApi<ProjectAutoStart>(path, 15_000);
  const set = async (enabled: boolean) =>
    query.setData(await api<ProjectAutoStart>(path, 'PUT', { enabled }));
  return { state: query.data, set };
}
