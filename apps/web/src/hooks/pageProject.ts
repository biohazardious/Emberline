import type { TerminalInfo } from '@emberline/protocol';
import { useQuery } from '@tanstack/react-query';
import { api } from '../api';
import { projectIdFromPath } from '../projectPaths';
import { runQuery, useRuns } from './liveData';

/** The project the page belongs to: its own pages, and its runs and terminals. */
export function usePageProjectId(location: string): string | null {
  const [, kind, id = ''] = /^\/(runs|terminals)\/([^/?#]+)/.exec(location) ?? [];
  const { runs } = useRuns();
  const listed = kind === 'runs' ? runs?.find((r) => r.id === id) : undefined;
  const single = useQuery({ ...runQuery(id), enabled: kind === 'runs' && runs !== undefined && !listed });
  const terminals = useQuery({
    queryKey: ['api', '/api/terminals'],
    queryFn: () => api<TerminalInfo[]>('/api/terminals'),
    enabled: kind === 'terminals',
  });
  if (kind === 'runs') return (listed ?? single.data)?.projectId ?? null;
  if (kind === 'terminals') return terminals.data?.find((t) => t.id === id)?.projectId ?? null;
  return projectIdFromPath(location);
}
