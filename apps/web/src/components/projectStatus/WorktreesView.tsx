import type { WorkspaceDemoTarget } from '@emberline/protocol';
import { ArrowLeftRight, Hammer, Play } from 'lucide-react';
import { useLocation } from 'wouter';
import { PersonaBadge } from '../PersonaBadge';
import { Switch } from '../ui/Switch';
import { DemoFreshness } from './projectStatusHelpers';
import { runPath } from '../../projectPaths';
import { targetLabel } from './targetLabel';
import { t, tServer, tx } from '../../i18n';

export function WorktreesSectionView({
  targets,
  visibleTargets,
  completedWorktreesCount,
  hideCompletedWorktrees,
  onToggleHideCompleted,
  syncingRunId,
  buildingTargetId,
  onOpenDemo,
  onBuildAndPlay,
  defaultBranch,
  onSyncToMain,
}: {
  targets: WorkspaceDemoTarget[];
  visibleTargets: WorkspaceDemoTarget[];
  completedWorktreesCount: number;
  hideCompletedWorktrees: boolean;
  onToggleHideCompleted: (next: boolean) => void;
  syncingRunId: string | undefined;
  buildingTargetId: string | undefined;
  onOpenDemo: (target: WorkspaceDemoTarget) => void;
  onBuildAndPlay: (target: WorkspaceDemoTarget) => void;
  defaultBranch: string;
  onSyncToMain: (runId: string) => void;
}) {
  const [, navigate] = useLocation();

  return (
    <div className="worktrees-view">
      <div className="worktrees-toolbar">
        <span className="muted">
          {t('Showing {count} of {count2} workspaces.', {
            count: visibleTargets.length,
            count2: targets.length,
          })}
        </span>
        {completedWorktreesCount > 0 && (
          <Switch
            checked={hideCompletedWorktrees}
            onChange={onToggleHideCompleted}
            label={t('Hide completed ({completedWorktreesCount})', { completedWorktreesCount })}
          />
        )}
      </div>

      <div className="worktrees-grid">
        {visibleTargets.map((target) => {
          const isSyncing = syncingRunId === target.id;
          const isBuilding = buildingTargetId === target.id;

          return (
            <div key={target.id} className="worktree-card">
              <div>
                <div className="worktree-card-top">
                  <div className="worktree-card-badges">
                    <span className="badge badge-soft mono">
                      {target.kind === 'main' ? t('MAIN') : (target.ticketKey ?? t('WORKTREE'))}
                    </span>
                    {target.persona && <PersonaBadge persona={target.persona} />}
                  </div>
                  <span className="mono muted">
                    {t('{fileCount} files', { fileCount: target.fileCount })}
                  </span>
                </div>

                <div className="worktree-card-title">{targetLabel(target)}</div>
                <div className="mono muted worktree-card-path">{target.workspacePath}</div>

                {(target.detectedStack || (target.detectedLayers && target.detectedLayers.length > 0)) && (
                  <div className="worktree-card-layers">
                    {target.detectedStack && (
                      <span className="badge mono">{tServer(target.detectedStack)}</span>
                    )}
                    {target.detectedLayers?.map((layer) => (
                      <span key={layer} className="badge badge-soft">
                        {tServer(layer)}
                      </span>
                    ))}
                  </div>
                )}

                {target.demoEntryRelPath ? (
                  <div className="worktree-card-state-ok">
                    {tx('Bundle ready: {demoEntryRelPath}', {
                      demoEntryRelPath: <span className="mono">{target.demoEntryRelPath}</span>,
                    })}
                  </div>
                ) : target.hasBuildScript ? (
                  <div className="worktree-card-state-warn">
                    {tx('Build ready ({buildCommand})', {
                      buildCommand: <span className="mono">{target.buildCommand ?? t('build')}</span>,
                    })}
                  </div>
                ) : null}

                <div className="demo-freshness-row">
                  <DemoFreshness target={target} />
                </div>

                {target.topFiles.length > 0 && (
                  <div className="mono muted worktree-card-files">
                    {target.topFiles.slice(0, 8).join(', ')}
                    {target.topFiles.length > 8
                      ? t(' +{count} more', { count: target.topFiles.length - 8 })
                      : ''}
                  </div>
                )}
              </div>

              <div className="actions">
                {(target.demoUrl || target.hasBuildScript) && (
                  <button
                    type="button"
                    className="btn btn-sm"
                    disabled={isBuilding}
                    onClick={() => onOpenDemo(target)}
                  >
                    {isBuilding ? (
                      t('Building…')
                    ) : target.demoUrl ? (
                      <>
                        <Play className="icon" aria-hidden /> {t('Open preview')}
                      </>
                    ) : (
                      <>
                        <Hammer className="icon" aria-hidden /> {t('Build preview')}
                      </>
                    )}
                  </button>
                )}
                {target.hasBuildScript && target.demoUrl && (
                  <button
                    type="button"
                    className="btn btn-sm"
                    disabled={isBuilding}
                    onClick={() => onBuildAndPlay(target)}
                  >
                    {isBuilding ? (
                      t('Building…')
                    ) : (
                      <>
                        <Hammer className="icon" aria-hidden /> {t('Rebuild')}
                      </>
                    )}
                  </button>
                )}
                {target.kind === 'worktree' && target.exists && target.branch && (
                  <button
                    type="button"
                    className="btn btn-sm"
                    disabled={isSyncing}
                    onClick={() => onSyncToMain(target.id)}
                  >
                    {isSyncing ? (
                      t('Syncing…')
                    ) : (
                      <>
                        <ArrowLeftRight className="icon" aria-hidden />{' '}
                        {t('Sync to {defaultBranch}', { defaultBranch })}
                      </>
                    )}
                  </button>
                )}
                {target.kind === 'worktree' && (
                  <button
                    type="button"
                    className="btn btn-sm btn-ghost"
                    onClick={() => navigate(runPath(target.id, 'changes'))}
                  >
                    {t('Open review')}
                  </button>
                )}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
