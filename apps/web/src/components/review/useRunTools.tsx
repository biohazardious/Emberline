import type {
  CrossCriticResult,
  GitPushResponse,
  Run,
  ForgePullRequest,
  RunForgeStatus,
  RunPreviewStatus,
} from '@emberline/protocol';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { type ReactNode, useState } from 'react';
import { useLocation } from 'wouter';
import { formatAgentDisplayName } from '../../agentLabel';
import { api, errorMessage } from '../../api';
import type { MoreMenuItem } from '../ui/MoreMenu';
import { CommitDialog } from './CommitDialog';
import { PreviewDialog } from './PreviewDialog';
import { PullRequestDialog, pullRequestWord } from './PullRequestDialog';
import { t } from '../../i18n';

/** What a run's changes offer besides reviewing: commit, push, a pull request, another agent's review, a preview. */
export function useRunTools(
  run: Run,
  on: {
    /** The work or its checks changed. */
    changed: () => void;
    say: (notice: string) => void;
    fail: (error: string) => void;
  },
): {
  pullRequest: ForgePullRequest | null;
  items: MoreMenuItem[];
  status: ReactNode;
  dialog: ReactNode;
  busy: string | null;
} {
  const client = useQueryClient();
  const [, navigate] = useLocation();
  const [open, setOpen] = useState<'commit' | 'pr' | 'preview'>();
  const [busy, setBusy] = useState<string | null>(null);
  const forgeKey = ['run-forge', run.id];
  const previewKey = ['run-preview', run.id];
  const forge = useQuery({
    queryKey: forgeKey,
    queryFn: () => api<RunForgeStatus>(`/api/runs/${run.id}/forge`),
    retry: false,
  }).data;
  const preview = useQuery({
    queryKey: previewKey,
    queryFn: () => api<RunPreviewStatus>(`/api/runs/${run.id}/preview`),
    refetchInterval: (q) => (q.state.data?.status === 'starting' ? 2000 : false),
    retry: false,
  }).data;

  const act = async (label: string, fn: () => Promise<void>) => {
    setBusy(label);
    try {
      await fn();
    } catch (e) {
      on.fail(errorMessage(e));
    } finally {
      setBusy(null);
    }
  };
  const push = () =>
    act(t('Pushing…'), async () => {
      const res = await api<GitPushResponse>(`/api/runs/${run.id}/git/push`, 'POST', {});
      on.say(t('Pushed {branch} to {remote}.', { branch: res.branch, remote: res.remote }));
      await client.invalidateQueries({ queryKey: forgeKey });
    });
  const critic = () =>
    act(t('Another agent is reviewing the changes…'), async () => {
      const res = await api<CrossCriticResult>(`/api/runs/${run.id}/cross-critic`, 'POST', {
        autoDispatchFix: false,
      });
      on.say(
        res.reviewSource === 'rival'
          ? res.verdict === 'PASS'
            ? t('{agentDisplayName} asks for no changes. Its review is with the checks.', {
                agentDisplayName: formatAgentDisplayName(res.reviewerAgent),
              })
            : t('{agentDisplayName} asks for changes. Its review is with the checks.', {
                agentDisplayName: formatAgentDisplayName(res.reviewerAgent),
              })
          : t("No other agent could review this, so only Emberline's own audit ran. {summary}", {
              summary: res.summary,
            }),
      );
      on.changed();
    });
  const stopPreview = () =>
    act(t('Stopping the preview…'), async () => {
      client.setQueryData(
        previewKey,
        await api<RunPreviewStatus>(`/api/runs/${run.id}/preview/stop`, 'POST', {}),
      );
    });

  const previewUp =
    preview?.status === 'running' ||
    preview?.status === 'starting' ||
    (preview?.status === 'failed' && preview.downFailed === true);
  const disabled = busy !== null;
  const word = pullRequestWord(forge ?? null);
  const items: MoreMenuItem[] = [
    { id: 'commit', label: t('Commit'), disabled, onSelect: () => setOpen('commit') },
    ...(run.branch ? [{ id: 'push', label: t('Push branch'), disabled, onSelect: () => void push() }] : []),
    ...(run.branch && !forge?.pullRequest
      ? [{ id: 'pr', label: t('Create {word}', { word }), disabled, onSelect: () => setOpen('pr') }]
      : []),
    ...(forge?.compareUrl && !forge.pullRequest
      ? [
          {
            id: 'compare',
            label: forge.provider === 'gitlab' ? t('Compare on GitLab') : t('Compare on the remote'),
            href: forge.compareUrl,
            target: '_blank',
            rel: 'noreferrer',
          },
        ]
      : []),
    { id: 'critic', label: t('Have another agent review it'), disabled, onSelect: () => void critic() },
    ...(previewUp
      ? [
          ...(preview?.terminalId
            ? [
                {
                  id: 'preview-log',
                  label: t('Preview log'),
                  onSelect: () => navigate(`/terminals/${preview.terminalId}`),
                },
              ]
            : []),
          { id: 'preview-stop', label: t('Stop preview'), disabled, onSelect: () => void stopPreview() },
        ]
      : [{ id: 'preview', label: t('Start a preview'), disabled, onSelect: () => setOpen('preview') }]),
  ];

  const pr = forge?.pullRequest;
  const status = (
    <>
      {pr && (
        <a href={pr.url} target="_blank" rel="noreferrer" title={pr.title}>
          {word === 'merge request' ? t('Merge request') : t('Pull request')} {pr.number}, {pr.state}
          {pr.ciStatus !== 'unknown' ? t(', CI {ciStatus}', { ciStatus: pr.ciStatus }) : ''}
        </a>
      )}
      {preview?.status === 'running' && preview.url && (
        <a href={preview.url} target="_blank" rel="noreferrer">
          {t('Open preview')}
        </a>
      )}
      {preview?.status === 'starting' && <span className="muted">{t('Preview is starting…')}</span>}
      {preview?.status === 'failed' && preview.error && (
        <span className="form-error">{t('Preview failed: {error}', { error: preview.error })}</span>
      )}
      {busy && (
        <span className="muted" role="status">
          {busy}
        </span>
      )}
    </>
  );

  const close = () => setOpen(undefined);
  const dialog =
    open === 'commit' ? (
      <CommitDialog
        run={run}
        onClose={close}
        onDone={(notice) => {
          close();
          on.say(notice);
          on.changed();
        }}
      />
    ) : open === 'pr' ? (
      <PullRequestDialog
        run={run}
        forge={forge ?? null}
        onClose={close}
        onDone={(res) => {
          close();
          client.setQueryData(forgeKey, res);
        }}
      />
    ) : open === 'preview' ? (
      <PreviewDialog
        runId={run.id}
        status={preview ?? null}
        onClose={close}
        onDone={(res) => {
          close();
          client.setQueryData(previewKey, res);
        }}
      />
    ) : null;

  return { pullRequest: pr ?? null, items, status, dialog, busy };
}
