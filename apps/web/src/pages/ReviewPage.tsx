import type { Run, RunDetail, RunDiffSummary, RunReviewState } from '@emberline/protocol';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { projectPath } from '../projectPaths';
import { mergedWithNothingLeft } from '../reviewGate';
import { GitBranch, Keyboard } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { Link } from 'wouter';
import { api, errorMessage } from '../api';
import { ErrorBoundary, ViewErrorBanner, ViewLoadingState } from '../components/ErrorBoundary';
import { ReviewView } from '../components/ReviewView';
import { StatusLabel } from '../components/RunStatus';

export function ReviewPage({ id, onInspectRun }: { id: string; onInspectRun?: (runId: string) => void }) {
  const [run, setRun] = useState<Run | null>(null);
  const [mergedOnce, setMergedOnce] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [shortcutSheetOpen, setShortcutSheetOpen] = useState(false);
  const queryClient = useQueryClient();

  const loadRun = useCallback(async () => {
    setError(null);
    void queryClient.prefetchQuery({
      queryKey: ['review', id],
      queryFn: () => api<RunReviewState>(`/api/runs/${id}/review`),
    });
    void queryClient.prefetchQuery({
      queryKey: ['diff-summary', id, 'branch'],
      queryFn: () => api<RunDiffSummary>(`/api/runs/${id}/diff?scope=branch`),
    });
    try {
      const r = await api<RunDetail>(`/api/runs/${id}`);
      setRun(r);
      // A core from before the field says nothing: the gate is shown as before.
      setMergedOnce(r.mergedIntoMain === true);
    } catch (e) {
      setError(errorMessage(e));
    }
  }, [id, queryClient]);

  useEffect(() => {
    void loadRun();
  }, [loadRun]);
  // The branch against main, as the review shows it (the same query): merged with nothing left over.
  const branch = useQuery({
    queryKey: ['diff-summary', id, 'branch'],
    queryFn: () => api<RunDiffSummary>(`/api/runs/${id}/diff?scope=branch`),
    enabled: mergedOnce,
  });
  const merged = mergedWithNothingLeft(mergedOnce, branch.data);

  if (error) {
    return (
      <div className="board-page">
        <div className="board-head">
          <Link href="/" className="btn btn-sm btn-ghost">
            Go to Home
          </Link>
        </div>
        <ViewErrorBanner label="Could not load run review" error={error} onRetry={loadRun} />
      </div>
    );
  }

  if (!run) {
    return (
      <div className="board-page">
        <ViewLoadingState label="Loading run review…" />
      </div>
    );
  }

  return (
    <div className="review-page-shell">
      <div className="review-page-header">
        <div className="review-toolbar-group">
          <Link href="/" className="btn btn-sm btn-ghost">
            Go to Home
          </Link>
          {run.projectId && (
            <Link href={projectPath(run.projectId)} className="btn btn-sm btn-ghost">
              Back to tasks
            </Link>
          )}
          <StatusLabel status={run.status} />
          <strong style={{ fontSize: '0.88rem' }}>{run.title ?? run.prompt.slice(0, 72)}</strong>
          {run.branch && (
            <span className="badge badge-soft mono">
              <GitBranch className="icon" aria-hidden /> {run.branch}
            </span>
          )}
          {run.worktreePath && <span className="mono muted small hide-sm">{run.worktreePath}</span>}
        </div>

        <div className="review-toolbar-group">
          <button
            type="button"
            className="btn btn-sm btn-ghost review-shortcut-btn"
            onClick={() => setShortcutSheetOpen((open) => !open)}
            title="Keyboard shortcuts (?)"
            aria-label="Keyboard shortcuts"
          >
            <Keyboard className="icon" aria-hidden /> <kbd className="kbd">?</kbd> Shortcuts
          </button>
          {run.terminalId && (
            <Link href={`/terminals/${run.terminalId}`} className="btn btn-sm btn-ghost">
              Full Terminal ↗
            </Link>
          )}
          {onInspectRun && (
            <button type="button" className="btn btn-sm" onClick={() => onInspectRun(run.id)}>
              Dock Live Terminal
            </button>
          )}
        </div>
      </div>

      <div className="review-page-body">
        <div className="review-page-main">
          <ErrorBoundary resetKey={run.id}>
            <ReviewView
              run={run}
              merged={merged}
              onRunUpdated={setRun}
              shortcutSheetOpen={shortcutSheetOpen}
              onShortcutSheetOpenChange={setShortcutSheetOpen}
            />
          </ErrorBoundary>
        </div>
      </div>
    </div>
  );
}
