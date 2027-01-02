import type { GitBranch, GitPageStatus } from '@emberline/protocol';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { GitBranch as BranchIcon, RefreshCw, Rocket } from 'lucide-react';
import { useState } from 'react';
import { Link } from 'wouter';
import { api } from '../../api';
import {
  FILES_NAMED,
  remoteStateText,
  splitBranches,
  syncText,
  tagsDifferText,
  tagsLikeBranchesText,
} from '../../gitPage';
import { saysWhy, usePushLog } from '../../hooks/usePushLog';
import { NARROW, useMediaQuery } from '../../hooks/mediaQuery';
import { taskPath } from '../../projectPaths';
import { projectSettingsPath } from '../../projectSettingsSections';
import { commits } from '../../repository';
import { timeAgo } from '../../time';
import { PushOutput } from '../PushOutput';
import { HelpHint, MoreMenu, Switch } from '../ui';
import {
  BlockingRuns,
  type BlockingRun,
  GitProblemBanner,
  MatchOriginDialog,
  type Problem,
  problemOf,
  setAsideNoteText,
} from './MatchOriginDialog';
import { Select } from '../ui/Select';
import { t, tx } from '../../i18n';

export { BlockingRuns, type BlockingRun, GitProblemBanner, type Problem, problemOf, setAsideNoteText };

type Action = 'branch' | 'autopull' | 'fetch' | 'pull' | 'push' | 'match' | 'ticket';

/** The strip at the top of the Git page: working branch, sync status, auto-pull switch and contextual action. */
export function GitStatusStrip({
  projectId,
  status,
  onOpenRelease,
}: {
  projectId: string;
  status: GitPageStatus;
  onOpenRelease: () => void;
}) {
  const client = useQueryClient();
  const narrow = useMediaQuery(NARROW);
  const base = `/api/projects/${projectId}/git`;
  const [busy, setBusy] = useState<Action | null>(null);
  const [problem, setProblem] = useState<Problem | null>(null);
  const [ticketId, setTicketId] = useState<string | null>(null);
  const [confirmMatch, setConfirmMatch] = useState(false);
  const [matchBlocked, setMatchBlocked] = useState<Problem | null>(null);
  const [allFiles, setAllFiles] = useState(false);
  const pushed = usePushLog(projectId, () => void client.invalidateQueries({ queryKey: ['git', projectId] }));

  const branches = useQuery({
    queryKey: ['git', projectId, 'branches'],
    queryFn: () => api<GitBranch[]>(`${base}/branches`),
    enabled: status.isGitRepo,
  });

  if (!status.isGitRepo) {
    return <p className="muted">{t('This project folder is not a git repository.')}</p>;
  }

  const refresh = () => client.invalidateQueries({ queryKey: ['git', projectId] });
  const run = async (action: Action, work: () => Promise<unknown>) => {
    setBusy(action);
    setProblem(null);
    try {
      await work();
      await refresh();
    } catch (e) {
      setProblem(problemOf(e));
    } finally {
      setBusy(null);
    }
  };

  const closeMatch = () => {
    setConfirmMatch(false);
    setMatchBlocked(null);
  };
  // Runs in the way keep the dialog open, listing them, so the person can set them aside from there.
  const match = async (setAside: string[] | null) => {
    setBusy('match');
    setProblem(null);
    try {
      await api(`${base}/match-origin`, 'POST', { branch: matchBranch, ...(setAside ? { setAside } : {}) });
      closeMatch();
      await refresh();
    } catch (e) {
      const p = problemOf(e);
      if (p.runs.length > 0) setMatchBlocked(p);
      else {
        closeMatch();
        setProblem(p);
      }
    } finally {
      setBusy(null);
    }
  };

  // A branch only on origin is offered too: picking it checks it out here first.
  const local = splitBranches(branches.data ?? []).shown.filter((b) => b.kind !== 'backup');
  const names = local.some((b) => b.name === status.workingBranch)
    ? local.map((b) => b.name)
    : [status.workingBranch, ...local.map((b) => b.name)];
  const onOrigin = new Set(local.filter((b) => b.kind === 'origin').map((b) => b.name));
  const detached = status.checkedOut === null;
  const mismatch = !detached && status.workingMismatch;
  const banner = syncText(status.sync);
  const tagsNote = tagsDifferText(status.tagsDifferFromOrigin ?? []);
  const tagsLikeBranchesNote = tagsLikeBranchesText(status.tagsNamedLikeBranches ?? []);
  const matchBranch = status.sync.branch ?? status.workingBranch;
  const matchState =
    matchBranch === status.workingBranch
      ? status.working
      : matchBranch === status.defaultBranch
        ? status.main
        : 'unknown';
  const offerMatch =
    status.sync.state === 'rewritten' ||
    status.sync.state === 'diverged' ||
    (status.sync.state === 'conflict' && (matchState === 'diverged' || matchState === 'rewritten'));
  const hasBannerAction = offerMatch || status.sync.state === 'conflict';
  const pushing = busy === 'push' || pushed.running;
  const anyBusy = busy !== null || pushing;
  const waiting = status.working === 'ahead' ? (status.workingCounts?.ahead ?? 0) : 0;
  const pushWorks = ['ahead', 'unpublished', 'unknown'].includes(status.working);
  const push = () =>
    run('push', async () => {
      try {
        await pushed.watch(() => api(`${base}/push`, 'POST'));
      } catch (e) {
        // origin was read again: the strip shows what it has.
        void refresh();
        throw e;
      }
    });
  // A push has its own button and output.
  const doing =
    busy === 'pull'
      ? t('Pulling…')
      : busy === 'fetch'
        ? t('Refreshing…')
        : busy === 'branch'
          ? t('Switching the branch…')
          : null;
  // The output says itself why a push failed.
  const told = saysWhy(pushed.log, problem?.text);

  return (
    <section className="panel git-strip" aria-label={t('Git status')}>
      <div className="git-strip-row">
        <label className="git-strip-item">
          <BranchIcon className="icon" aria-hidden="true" />
          <span className="sr-only">{t('Working branch')}</span>
          <Select
            className="input mono git-branch-select"
            aria-label={t('Working branch')}
            value={status.workingBranch}
            disabled={anyBusy}
            onChange={(chosen) =>
              void run('branch', () => api(`${base}/working-branch`, 'POST', { branch: chosen }))
            }
          >
            {names.map((n) => (
              <option key={n} value={n}>
                {onOrigin.has(n) ? t('{n} (on origin)', { n }) : n}
              </option>
            ))}
          </Select>
        </label>
        {((status.workingBranch !== status.defaultBranch && status.mainBehindWorking > 0) ||
          status.latestTag) && (
          <span className="git-strip-item small">
            {status.workingBranch !== status.defaultBranch && status.mainBehindWorking > 0 && (
              <span>
                {status.mainBehindWorking === 1
                  ? tx('{defaultBranch} {mainBehindWorking} commit behind', {
                      defaultBranch: <span className="mono">{status.defaultBranch}</span>,
                      mainBehindWorking: status.mainBehindWorking,
                    })
                  : tx('{defaultBranch} {mainBehindWorking} commits behind', {
                      defaultBranch: <span className="mono">{status.defaultBranch}</span>,
                      mainBehindWorking: status.mainBehindWorking,
                    })}
              </span>
            )}
            {status.latestTag && <span className="badge mono">{status.latestTag}</span>}
          </span>
        )}
        {status.hasOrigin && (
          <span className="git-strip-item small">
            {remoteStateText(status.working, status.workingCounts?.ahead, status.workingCounts?.behind)}
            {(status.checkFailed || status.checkedAt) && (
              <span className="muted">
                {status.checkFailed ? t('read failed') : timeAgo(status.checkedAt!)}
              </span>
            )}
          </span>
        )}
        <span className="git-strip-item">
          <Switch
            checked={status.autoPull}
            disabled={anyBusy}
            label={t('Auto-pull')}
            onChange={(checked) => void run('autopull', () => api(base, 'PATCH', { autoPull: checked }))}
          />
          <HelpHint topic={t('auto-pull')}>
            {status.checkFailed
              ? t(
                  'Fetches and fast-forwards from origin every 2 minutes. When origin is rewritten or diverges, Match origin resets the branch to origin and saves the previous tip under Backups on the Branches tab. Origin is shown as of the last successful read; the latest read failed.',
                )
              : t(
                  'Fetches and fast-forwards from origin every 2 minutes. When origin is rewritten or diverges, Match origin resets the branch to origin and saves the previous tip under Backups on the Branches tab.',
                )}
          </HelpHint>
        </span>
        <div className="git-strip-actions">
          {/* Always there: a screen reader reads only what comes into a region it knows. */}
          <span role="status" className="muted small">
            {doing}
          </span>
          {!hasBannerAction && (
            <button
              type="button"
              className="btn btn-sm"
              disabled={anyBusy || !status.hasOrigin}
              onClick={() => void run('pull', () => api(`${base}/pull`, 'POST'))}
            >
              {t('Pull')}
            </button>
          )}
          {!hasBannerAction && status.hasOrigin && (
            <button
              id="git-push"
              type="button"
              className="btn btn-sm git-push"
              disabled={anyBusy || !pushWorks}
              onClick={() => void push()}
            >
              <span className="git-push-name">
                {pushing ? t('Pushing…') : t('Push {branch}', { branch: status.workingBranch })}
              </span>
              {waiting > 0 && !pushing && <span className="badge mono">{waiting}</span>}
              {waiting > 0 && (
                <span className="sr-only">
                  {t('{commits} not on origin yet', { commits: commits(waiting) })}
                </span>
              )}
            </button>
          )}
          <MoreMenu
            ariaLabel={t('More Git actions')}
            compact={narrow}
            items={[
              ...(hasBannerAction
                ? [
                    {
                      id: 'pull',
                      label: t('Pull'),
                      disabled: anyBusy || !status.hasOrigin,
                      onSelect: () => void run('pull', () => api(`${base}/pull`, 'POST')),
                    },
                  ]
                : []),
              {
                id: 'fetch',
                label: t('Refresh'),
                icon: (
                  <RefreshCw className={busy === 'fetch' ? 'icon icon-spin' : 'icon'} aria-hidden="true" />
                ),
                disabled: anyBusy || !status.hasOrigin,
                onSelect: () => void run('fetch', () => api(`${base}/fetch`, 'POST')),
              },
              {
                id: 'release',
                label: t('Cut release'),
                icon: <Rocket className="icon" aria-hidden="true" />,
                onSelect: onOpenRelease,
              },
            ]}
          />
        </div>
      </div>

      {!status.hasOrigin && (
        <p className="muted small">
          {tx('No origin yet. Connect one in <link>Project settings → Repository</link>.', {
            link: <Link href={projectSettingsPath(projectId, 'repository')} />,
          })}
        </p>
      )}

      {tagsNote && <p className="muted small">{tagsNote}</p>}
      {tagsLikeBranchesNote && <p className="muted small">{tagsLikeBranchesNote}</p>}
      {status.originRefsUnread && (
        <p className="muted small">
          {t("Some of origin's branches or tags could not be read. Emberline tries them again in a while.")}
        </p>
      )}

      {detached && (
        <div className="banner banner-warn" role="status">
          <span>
            {t('The main workspace is not on a branch. Factory merges wait until a branch is checked out.')}
          </span>
        </div>
      )}
      {mismatch && (
        <div className="banner banner-warn" role="status">
          <span>
            {t(
              'The main workspace is on {checkedOut}, not the working branch {workingBranch}. Factory merges wait until it is switched back.',
              { checkedOut: status.checkedOut, workingBranch: status.workingBranch },
            )}
          </span>
          <div className="git-banner-actions">
            <button
              type="button"
              className="btn btn-sm"
              disabled={anyBusy}
              onClick={() =>
                void run('branch', () =>
                  api(`${base}/working-branch`, 'POST', { branch: status.workingBranch }),
                )
              }
            >
              {t('Switch back')}
            </button>
          </div>
        </div>
      )}

      {banner !== null && (
        <div
          className={`banner ${status.sync.state === 'idle' || status.sync.state === 'pulled' ? 'banner-info' : 'banner-warn'}`}
          role="status"
        >
          <span>{banner}</span>
          {status.sync.state === 'conflict' && status.sync.files.length > FILES_NAMED && (
            <>
              {' '}
              <button
                type="button"
                className="link-btn"
                aria-expanded={allFiles}
                onClick={() => setAllFiles((v) => !v)}
              >
                {allFiles ? t('Hide files') : t('Show {count} files', { count: status.sync.files.length })}
              </button>
              {allFiles && (
                <ul className="git-conflict-files mono small">
                  {status.sync.files.map((f) => (
                    <li key={f}>{f}</li>
                  ))}
                </ul>
              )}
            </>
          )}
          <div className="git-banner-actions">
            {offerMatch && (
              <button
                type="button"
                className="btn btn-sm"
                disabled={anyBusy}
                onClick={() => setConfirmMatch(true)}
              >
                {t('Match origin…')}
              </button>
            )}
            {status.sync.state === 'conflict' && ticketId === null && (
              <button
                type="button"
                className="btn btn-sm"
                disabled={anyBusy}
                onClick={() =>
                  void run('ticket', async () => {
                    const made = await api<{ ticketId: string }>(`${base}/pull/ticket`, 'POST');
                    setTicketId(made.ticketId);
                  })
                }
              >
                {t('Resolve with a ticket')}
              </button>
            )}
            {status.sync.state === 'conflict' && ticketId !== null && (
              <Link href={taskPath(projectId, ticketId)}>{t('Open the ticket')}</Link>
            )}
          </div>
        </div>
      )}

      <PushOutput log={pushed.log} onClose={pushed.close} />
      {problem && !told && <GitProblemBanner projectId={projectId} problem={problem} />}

      {confirmMatch && (
        <MatchOriginDialog
          projectId={projectId}
          branch={matchBranch}
          blocked={matchBlocked}
          busy={busy === 'match'}
          notOnOrigin={
            (matchBranch === status.workingBranch
              ? status.notOnOrigin?.working
              : matchBranch === status.defaultBranch
                ? status.notOnOrigin?.main
                : null) ?? null
          }
          onClose={closeMatch}
          onConfirm={(setAside) => void match(setAside)}
        />
      )}
    </section>
  );
}
