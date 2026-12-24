import type { BuildDemoResponse, SyncWorktreeResponse, WorkspaceDemoTarget } from '@emberline/protocol';
import { api, errorMessage } from '../../api';
import { builtLine, staleBadge } from '../../demoFreshness';
import { checkLeftFiles, reviewBlockedCount, worktreeMissing } from '../../reviewComments';
import type { MergeConsent } from '../../runMerge';
import { syncWorktreeOutcome } from '../../syncResolution';
import { targetLabel } from './targetLabel';
import { toastInfo } from '../../toast';
import { t, tServer } from '../../i18n';

export interface DemoRuntimeError {
  message: string;
  stack?: string;
  timestamp: string;
}

export interface StatusBannerMessage {
  kind: 'ok' | 'info' | 'err';
  text: string;
  href?: string;
  linkLabel?: string;
}

export function buildRuntimeErrorPrompt(errItem: DemoRuntimeError): string {
  const stackBlock = errItem.stack ? `Stack:\n\`\`\`\n${errItem.stack.slice(0, 1200)}\n\`\`\`\n` : '';
  return `Fix a runtime error in the preview\n\nThe preview threw this error in the browser:\n\nError: ${errItem.message}\n${stackBlock}\nFind and fix the cause, then build the preview again.`;
}

export function isCompletedWorktreeTarget(t: WorkspaceDemoTarget): boolean {
  return t.kind === 'worktree' && (t.runStatus === 'done' || t.runStatus === 'failed');
}

export async function executeSyncWorktree({
  projectId,
  runId,
  consent,
  refreshAll,
  onMerged,
  onBanner,
  onBlocked,
  onLeftFiles,
  onMissing,
}: {
  projectId: string;
  runId: string;
  consent: MergeConsent;
  refreshAll: () => Promise<void>;
  onMerged: () => void;
  onBanner: (msg: StatusBannerMessage) => void;
  onBlocked: (count: number) => void;
  onLeftFiles: (files: string[]) => void;
  onMissing: (ticketId: string) => void;
}): Promise<void> {
  try {
    const res = await api<SyncWorktreeResponse>(`/api/projects/${projectId}/sync-worktree`, 'POST', {
      runId,
      ...consent,
    });
    await refreshAll();
    const outcome = syncWorktreeOutcome(res);
    if (outcome.kind === 'merged') {
      onMerged();
      if (res.resolution === 'auto_resolved') toastInfo(outcome.toast);
      onBanner({ kind: 'ok', text: outcome.toast });
    } else if (outcome.kind === 'resolving') {
      onBanner({ kind: 'info', text: outcome.text, href: outcome.href, linkLabel: outcome.linkLabel });
    } else {
      onBanner({ kind: 'err', text: tServer(res.summary) });
    }
  } catch (e) {
    const blocking = reviewBlockedCount(e);
    const files = checkLeftFiles(e);
    const missing = worktreeMissing(e);
    if (blocking !== null) onBlocked(blocking);
    else if (files) onLeftFiles(files);
    else if (missing?.ticketId) onMissing(missing.ticketId);
    else onBanner({ kind: 'err', text: errorMessage(e) });
  }
}

export async function executeBuildDemo({
  projectId,
  target,
  refreshStatus,
  onOutput,
  onDemoBuilt,
  onBanner,
}: {
  projectId: string;
  target: WorkspaceDemoTarget;
  refreshStatus: () => Promise<void>;
  onOutput: (output: string) => void;
  onDemoBuilt: () => void;
  onBanner: (msg: StatusBannerMessage) => void;
}): Promise<void> {
  try {
    const res = await api<BuildDemoResponse>(`/api/projects/${projectId}/build-demo`, 'POST', {
      targetId: target.id,
    });
    onOutput(res.output || '');
    await refreshStatus();
    if (res.ok && res.demoUrl) {
      onDemoBuilt();
      onBanner({
        kind: 'ok',
        text: t('Built interactive bundle ({demoEntryRelPath}) for {label}.', {
          demoEntryRelPath: res.demoEntryRelPath,
          label: target.label,
        }),
      });
    } else if (res.ok) {
      onBanner({ kind: 'ok', text: t('Build succeeded for {label}.', { label: targetLabel(target) }) });
    } else {
      onBanner({ kind: 'err', text: t('Build failed: {output}', { output: res.output.slice(-240) }) });
    }
  } catch (e) {
    onBanner({ kind: 'err', text: errorMessage(e) });
  }
}

/** When and from which commit the target's demo was built, and whether its workspace moved on since. */
export function DemoFreshness({ target }: { target: WorkspaceDemoTarget }) {
  const badge = staleBadge(target);
  return (
    <span className="demo-freshness small">
      <span className={target.rebuilding ? 'demo-freshness-busy' : 'muted'}>{builtLine(target)}</span>
      {badge && <span className={target.demoBuild ? 'badge badge-warn' : 'badge badge-soft'}>{badge}</span>}
    </span>
  );
}
