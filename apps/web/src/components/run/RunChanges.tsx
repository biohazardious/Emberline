import type { Run, RunDetail, RunDiffSummary, RunReviewState } from '@emberline/protocol';
import { useQuery } from '@tanstack/react-query';
import { api } from '../../api';
import { mergedWithNothingLeft } from '../../reviewGate';
import { ReviewView } from '../ReviewView';

/** The run's branch against main; the review shows the same query. */
export const branchDiffQuery = (runId: string) => ({
  queryKey: ['diff-summary', runId, 'branch'] as const,
  queryFn: () => api<RunDiffSummary>(`/api/runs/${runId}/diff?scope=branch`),
});

export function RunChanges({ run }: { run: Run }) {
  const branch = useQuery(branchDiffQuery(run.id));
  // Asked together with the diff, before the review itself is on screen.
  useQuery({
    queryKey: ['review', run.id],
    queryFn: () => api<RunReviewState>(`/api/runs/${run.id}/review`),
  });
  const detail = useQuery({
    queryKey: ['run-merged', run.id, run.stateChangedAt, run.status.reason],
    queryFn: () => api<RunDetail>(`/api/runs/${run.id}`),
  });
  const merged = mergedWithNothingLeft(detail.data?.mergedIntoMain === true, branch.data);
  return (
    <div className="run-changes">
      <ReviewView run={run} merged={merged} />
    </div>
  );
}
