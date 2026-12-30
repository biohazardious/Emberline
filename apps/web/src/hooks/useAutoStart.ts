import type { ProjectAutoStart } from '@emberline/protocol';
import { useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { api } from '../api';
import { useApi } from './useApi';

/** The project's "Start ready tasks automatically" switch. */
export function useAutoStart(projectId: string) {
  const client = useQueryClient();
  const path = `/api/projects/${projectId}/auto-start`;
  // It turns itself off after failed runs, and tells why nothing starts.
  const query = useApi<ProjectAutoStart>(path, 5_000);
  const [wanted, setWanted] = useState<boolean>();
  const set = async (enabled: boolean) => {
    setWanted(enabled);
    try {
      const saved = await api<ProjectAutoStart>(path, 'PUT', { enabled });
      // An answer still under way is from before the switch and would show it as it was.
      await client.cancelQueries({ queryKey: ['api', path] });
      query.setData(saved);
    } finally {
      setWanted(undefined);
    }
  };
  /** `wanted`: what was just chosen, until the server has answered. */
  return { state: query.data, wanted, set };
}
