import type {
  FactoryRequestResponse,
  Project,
  ProjectStatusSummary,
  SystemStatus,
  WorkspaceDemoTarget,
} from '@emberline/protocol';
import { type FormEvent, useEffect, useRef, useState } from 'react';
import { useLocation } from 'wouter';
import { api, errorMessage } from '../../api';
import { shouldAutoBuild } from '../../demoFreshness';
import { useQueryParam, useUpdateQuery } from '../../hooks/navigation';
import { useApi } from '../../hooks/useApi';
import { projectPath } from '../../projectPaths';
import { ViewErrorBanner, ViewLoadingState } from '../ErrorBoundary';
import { cleanupProjectWorktrees } from '../sidebar/shellHelpers';
import { PageHeader } from '../ui/PageHeader';
import { LiveDemoView } from './LiveDemoView';
import {
  buildRuntimeErrorPrompt,
  type DemoRuntimeError,
  executeBuildDemo,
  executeSyncWorktree,
  isCompletedWorktreeTarget,
  type StatusBannerMessage,
} from './projectStatusHelpers';
import { SyncBanners } from './SyncBanners';
import { WorktreesSectionView } from './WorktreesView';
import './project-status.css';

/**
 * Code → Preview and Code → Worktrees: what the project's workspace and each run's worktree build
 * and show. The chosen one is in the address (`?target=`), so a worktree's Open preview leads to it.
 */
export function ProjectWorkspaceView({ project, view }: { project: Project; view: 'preview' | 'worktrees' }) {
  const [, navigate] = useLocation();
  const statusPoll = useApi<ProjectStatusSummary>(`/api/projects/${project.id}/status`, 4_000);
  const systemPoll = useApi<SystemStatus>('/api/system', 5_000);
  const [targetParam] = useQueryParam('target');
  const updateQuery = useUpdateQuery();

  const [fullscreen, setFullscreen] = useState(false);
  const [iframeNonce, setIframeNonce] = useState(0);
  const [syncingRunId, setSyncingRunId] = useState<string>();
  const [buildingTargetId, setBuildingTargetId] = useState<string>();
  const [banner, setBanner] = useState<StatusBannerMessage>();
  const [blockedSync, setBlockedSync] = useState<{ runId: string; count: number }>();
  const [missingSync, setMissingSync] = useState<{ ticketId: string }>();
  const [demoErrors, setDemoErrors] = useState<DemoRuntimeError[]>([]);
  const [quickTweakPrompt, setQuickTweakPrompt] = useState('');
  const [submittingTweak, setSubmittingTweak] = useState(false);
  const [lastBuildOutput, setLastBuildOutput] = useState('');
  const [hideCompleted, setHideCompleted] = useState(true);

  const demoFrameRef = useRef<HTMLIFrameElement | null>(null);
  const autoBuiltTargets = useRef(new Set<string>());

  useEffect(() => {
    const onMessage = (ev: MessageEvent) => {
      if (!demoFrameRef.current || ev.source !== demoFrameRef.current.contentWindow) return;
      const data = ev.data as { type?: string; message?: string; stack?: string } | undefined;
      if (data && data.type === 'emberline:demo-error' && typeof data.message === 'string') {
        setDemoErrors((prev) => [
          { message: data.message!, stack: data.stack, timestamp: new Date().toLocaleTimeString() },
          ...prev.slice(0, 4),
        ]);
      }
    };
    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, []);

  const targets = statusPoll.data?.targets ?? [];
  const activeTarget: WorkspaceDemoTarget | undefined =
    targets.find((t) => t.id === targetParam) ?? targets.find((t) => Boolean(t.demoUrl)) ?? targets[0];

  const buildTarget = async (target: WorkspaceDemoTarget) => {
    setBuildingTargetId(target.id);
    setBanner(undefined);
    await executeBuildDemo({
      projectId: project.id,
      target,
      refreshStatus: statusPoll.refresh,
      onOutput: setLastBuildOutput,
      onDemoBuilt: () => {
        setIframeNonce((n) => n + 1);
        setDemoErrors([]);
      },
      onBanner: setBanner,
    });
    setBuildingTargetId(undefined);
  };

  // A preview built from older code is built again once when it is shown.
  useEffect(() => {
    if (view !== 'preview' || !activeTarget) return;
    const { id } = activeTarget;
    const start = shouldAutoBuild(activeTarget, {
      building: buildingTargetId !== undefined,
      alreadyStarted: autoBuiltTargets.current.has(id),
    });
    if (!start) return;
    autoBuiltTargets.current.add(id);
    void buildTarget(activeTarget);
    // The poll replaces `activeTarget` every few seconds; its freshness is what counts.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [view, activeTarget, buildingTargetId]);

  if (!statusPoll.data)
    return statusPoll.error ? (
      <ViewErrorBanner
        label="Could not load the workspace"
        error={statusPoll.error}
        onRetry={statusPoll.refresh}
      />
    ) : (
      <ViewLoadingState label="Loading the workspace…" />
    );
  if (!activeTarget) return <p className="muted">This project has no workspace yet.</p>;

  const dispatchCoderRequest = async (prompt: string, onSuccess: (ticketKey: string) => void) => {
    setSubmittingTweak(true);
    setBanner(undefined);
    try {
      const res = await api<FactoryRequestResponse>(`/api/projects/${project.id}/factory-request`, 'POST', {
        prompt,
        leadPersona: 'coder',
        permissionMode: 'auto',
        autoDispatch: true,
      });
      onSuccess(res.ticket.key);
    } catch (e) {
      setBanner({ kind: 'err', text: errorMessage(e) });
    } finally {
      setSubmittingTweak(false);
    }
  };

  const submitTweak = (e: FormEvent) => {
    e.preventDefault();
    const text = quickTweakPrompt.trim();
    if (!text) return;
    void dispatchCoderRequest(`[Live Demo Quick Tweak] ${text}`, (key) => {
      setQuickTweakPrompt('');
      setBanner({ kind: 'ok', text: `Started ${key} for this change.` });
    });
  };

  const syncToMain = async (runId: string, force = false) => {
    setSyncingRunId(runId);
    setBanner(undefined);
    setBlockedSync(undefined);
    setMissingSync(undefined);
    await executeSyncWorktree({
      projectId: project.id,
      runId,
      force,
      refreshAll: statusPoll.refresh,
      onMerged: () => updateQuery({ target: null }),
      onBanner: setBanner,
      onBlocked: (count) => setBlockedSync({ runId, count }),
      onMissing: (ticketId) => setMissingSync({ ticketId }),
    });
    setSyncingRunId(undefined);
  };

  const moveToDoneUnmerged = async (ticketId: string) => {
    setMissingSync(undefined);
    try {
      await api(`/api/tickets/${ticketId}`, 'PATCH', { status: 'done' });
      await statusPoll.refresh();
      setBanner({ kind: 'ok', text: 'Moved to Done without merging.' });
    } catch (e) {
      setBanner({ kind: 'err', text: errorMessage(e) });
    }
  };

  const openPreview = (target: WorkspaceDemoTarget) =>
    navigate(projectPath(project.id, 'code', { view: 'preview', target: target.id }));

  return (
    <section className="project-workspace" aria-label={view === 'preview' ? 'Preview' : 'Worktrees'}>
      <SyncBanners
        blockedSync={blockedSync}
        onConfirmBlockedSync={(runId) => void syncToMain(runId, true)}
        onClearBlockedSync={() => setBlockedSync(undefined)}
        missingSync={missingSync}
        onConfirmMissingSync={(ticketId) => void moveToDoneUnmerged(ticketId)}
        onClearMissingSync={() => setMissingSync(undefined)}
        banner={banner}
        onClearBanner={() => setBanner(undefined)}
      />
      {view === 'preview' ? (
        <LiveDemoView
          project={project}
          targets={targets}
          activeTarget={activeTarget}
          engineAvailable={systemPoll.data?.docker?.available ?? false}
          fullscreen={fullscreen}
          onToggleFullscreen={() => setFullscreen((f) => !f)}
          iframeNonce={iframeNonce}
          onBumpIframeNonce={() => setIframeNonce((n) => n + 1)}
          onSelectTarget={(id) => {
            updateQuery({ target: id });
            setDemoErrors([]);
          }}
          buildingTargetId={buildingTargetId}
          onBuildAndPlay={(target) => void buildTarget(target)}
          demoFrameRef={demoFrameRef}
          demoErrors={demoErrors}
          onClearDemoErrors={() => setDemoErrors([])}
          onFixDemoError={(item) =>
            void dispatchCoderRequest(buildRuntimeErrorPrompt(item), (key) => {
              setDemoErrors([]);
              setBanner({ kind: 'ok', text: `Started ${key} to fix this error.` });
            })
          }
          quickTweakPrompt={quickTweakPrompt}
          onQuickTweakPromptChange={setQuickTweakPrompt}
          submittingTweak={submittingTweak}
          onSubmitQuickTweak={submitTweak}
          lastBuildOutput={lastBuildOutput}
          onClearBuildOutput={() => setLastBuildOutput('')}
        />
      ) : (
        <>
          <PageHeader
            title="Worktrees"
            actions={
              <button
                id="clean-worktrees"
                type="button"
                className="btn btn-sm"
                onClick={() => void cleanupProjectWorktrees(project).then(statusPoll.refresh)}
              >
                Clean up finished
              </button>
            }
          />
          <WorktreesSectionView
            targets={targets}
            visibleTargets={hideCompleted ? targets.filter((t) => !isCompletedWorktreeTarget(t)) : targets}
            completedWorktreesCount={targets.filter(isCompletedWorktreeTarget).length}
            hideCompletedWorktrees={hideCompleted}
            onToggleHideCompleted={setHideCompleted}
            syncingRunId={syncingRunId}
            buildingTargetId={buildingTargetId}
            onOpenDemo={(target) => {
              openPreview(target);
              if (!target.demoUrl) void buildTarget(target);
            }}
            onBuildAndPlay={(target) => void buildTarget(target)}
            onSyncToMain={(runId) => void syncToMain(runId)}
          />
        </>
      )}
    </section>
  );
}
