import type { RunDiffSummary } from '@emberline/protocol';
import { api } from '../../api';

/** The run's branch against main; the run page's count and the Changes view share it. */
export const branchDiffQuery = (runId: string) => ({
  queryKey: ['diff-summary', runId, 'branch'] as const,
  queryFn: () => api<RunDiffSummary>(`/api/runs/${runId}/diff?scope=branch`),
});
