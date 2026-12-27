import { ArrowLeft } from 'lucide-react';
import { useMediaQuery } from '../../hooks/mediaQuery';
import { useOverlayParam } from '../../hooks/navigation';
import { useScrollTurns } from '../../hooks/scrollTurns';
import type { GitCommitDetail, GitCommitsPage, GitFileDiff, GitPageStatus } from '@emberline/protocol';
import { useInfiniteQuery, useQuery } from '@tanstack/react-query';
import { useCallback, useState } from 'react';
import { Link } from 'wouter';
import { api } from '../../api';
import { taskPath } from '../../projectPaths';
import { timeAgo } from '../../time';
import { SectionState } from '../SectionState';
import { GitDiffView } from './GitDiffView';
import { MergeUndoDialog, mergeUndoLabel } from './MergeUndoDialog';
import { RollbackDialog } from './RollbackDialog';
import { Select } from '../ui/Select';
import { t } from '../../i18n';

/** The first line of a commit's message is its title, however many lines it takes on the screen. */
function CommitMessage({ text }: { text: string }) {
  const end = text.indexOf('\n');
  return (
    <pre className="git-commit-message">
      <strong>{end < 0 ? text : text.slice(0, end)}</strong>
      {end >= 0 && text.slice(end)}
    </pre>
  );
}

/** Where the list and an open commit take turns; the same width as in git-page.css. */
const ONE_COLUMN = '(max-width: 1080px)';

/** A history the tab can show: `ref` is what core reads (null: the working branch, its default). */
export interface HistoryChoice {
  ref: string | null;
  label: string;
}

type StatusFields = Pick<GitPageStatus, 'workingBranch'> &
  Partial<Pick<GitPageStatus, 'defaultBranch' | 'hasOrigin' | 'working' | 'main' | 'backups'>>;

/** Whether origin's branch was read as there (a state that compares with it). */
const readOnOrigin = (state: GitPageStatus['working'] | undefined) =>
  state !== undefined && state !== 'unpublished' && state !== 'unknown';

/**
 * The histories the Commits tab offers: the working branch first, then main, origin's branches as
 * last read, and the backups Match origin kept. Full ref names, so a branch named like a tag is
 * never read as the tag.
 */
export function historyChoices(status: StatusFields): HistoryChoice[] {
  const { workingBranch: working, defaultBranch: main } = status;
  const choices: HistoryChoice[] = [{ ref: null, label: working }];
  if (main && main !== working) choices.push({ ref: `refs/heads/${main}`, label: main });
  if (status.hasOrigin && readOnOrigin(status.working))
    choices.push({ ref: `refs/remotes/origin/${working}`, label: `origin/${working}` });
  if (status.hasOrigin && main && main !== working && readOnOrigin(status.main))
    choices.push({ ref: `refs/remotes/origin/${main}`, label: `origin/${main}` });
  for (const b of status.backups ?? [])
    choices.push({ ref: `refs/emberline/backup/${b}`, label: t('backup {name}', { name: b }) });
  return choices;
}

/**
 * What the working branch's history leaves out of origin's, as a sentence for above the list; null
 * when origin has nothing the working branch lacks.
 */
export function originHint(
  status: StatusFields & Partial<Pick<GitPageStatus, 'workingCounts'>>,
): string | null {
  const working = status.workingBranch;
  const behind = status.workingCounts?.behind ?? 0;
  const commits = t(behind === 1 ? '{count} commit' : '{count} commits', { count: behind });
  switch (status.working) {
    case 'rewritten':
      return behind > 0
        ? t('origin/{working} has a different history, with {commits} {working} here does not have.', {
            working,
            commits,
          })
        : t('origin/{working} has a different history.', { working });
    case 'behind':
    case 'diverged':
      return behind > 0
        ? t('origin/{working} has {commits} {working} here does not have yet.', { working, commits })
        : null;
    default:
      return null;
  }
}

export function GitCommitsTab({ projectId, status }: { projectId: string; status: GitPageStatus }) {
  const base = `/api/projects/${projectId}/git/commits`;
  const choices = historyChoices(status);
  // The history picked belongs to the working branch it was picked on, and only while it is offered.
  const [shown, setShown] = useState<{ branch: string; ref: string } | null>(null);
  const ref =
    shown?.branch === status.workingBranch && choices.some((c) => c.ref === shown.ref) ? shown.ref : null;
  const originRef = `refs/remotes/origin/${status.workingBranch}`;
  const hint = ref === null && choices.some((c) => c.ref === originRef) ? originHint(status) : null;
  // The pick belongs to the history it was made in: another one starts at its newest commit.
  const [pick, setPick] = useState<{ branch: string; ref: string | null; sha: string } | null>(null);
  const picked = pick?.branch === status.workingBranch && pick.ref === ref ? pick.sha : null;
  const list = useInfiniteQuery({
    queryKey: ['git', projectId, 'commits', status.workingBranch, ref],
    initialPageParam: null as number | null,
    queryFn: ({ pageParam }) => {
      const query = new URLSearchParams();
      if (ref !== null) query.set('ref', ref);
      if (pageParam !== null) query.set('cursor', String(pageParam));
      const qs = query.toString();
      return api<GitCommitsPage>(qs ? `${base}?${qs}` : base);
    },
    getNextPageParam: (last) => last.nextCursor,
    // A refetch would re-read every loaded page by offset; Load more and the status refresh are enough.
    refetchOnWindowFocus: false,
  });
  // Offset cursors can repeat a commit when new ones land between two pages.
  const commits = [
    ...new Map((list.data?.pages ?? []).flatMap((p) => p.commits).map((c) => [c.sha, c])).values(),
  ];
  // On a phone the list and a commit take turns.
  const narrow = useMediaQuery(ONE_COLUMN);
  const [commitParam, openCommit, closeCommit] = useOverlayParam('commit');
  const commitOpen = narrow && commitParam !== null;
  const turns = useScrollTurns(commitOpen);
  const sha = (commitOpen ? commitParam : picked) ?? commits[0]?.sha ?? null;
  // Only the working branch goes back, and only to an earlier commit of its own.
  const canRollBack = ref === null && sha !== null && commits.length > 0 && sha !== commits[0]!.sha;
  // The newest commit of a run's merge says whether it is in the branch or was undone.
  const mergedRunId = (ref === null && commits.find((c) => c.sha === sha)?.mergedRunId) || null;
  const undo =
    mergedRunId === null
      ? null
      : commits.find((c) => c.mergedRunId === mergedRunId)!.subject.startsWith('Revert "')
        ? 'restore'
        : 'undo';
  const [undoing, setUndoing] = useState(false);
  const [rollingBack, setRollingBack] = useState(false);
  const show = (next: string | null) =>
    setShown(next === null ? null : { branch: status.workingBranch, ref: next });

  const picker =
    choices.length > 1 || hint !== null ? (
      <div className="git-history-bar">
        {choices.length > 1 && (
          <label className="git-strip-item small">
            <span className="muted">{t('History of')}</span>
            <Select
              className="input mono git-branch-select"
              value={ref ?? ''}
              onChange={(chosen) => show(chosen === '' ? null : chosen)}
            >
              {choices.map((c) => (
                <option key={c.ref ?? ''} value={c.ref ?? ''}>
                  {c.label}
                </option>
              ))}
            </Select>
          </label>
        )}
        {hint !== null && (
          <span className="small">
            {hint}{' '}
            <button type="button" className="link-btn" onClick={() => show(originRef)}>
              {t('Show origin/{workingBranch}', { workingBranch: status.workingBranch })}
            </button>
          </span>
        )}
      </div>
    ) : null;

  const detail = useQuery({
    queryKey: ['git', projectId, 'commit', sha],
    queryFn: () => api<GitCommitDetail>(`${base}/${sha}`),
    enabled: sha !== null,
    // A commit never changes.
    staleTime: Infinity,
  });
  const loadFile = useCallback(
    (path: string) => api<GitFileDiff>(`${base}/${sha}/file?path=${encodeURIComponent(path)}`),
    [base, sha],
  );

  if (list.data === undefined)
    return (
      <>
        {picker}
        <SectionState
          loading={list.isPending}
          error={list.error ?? undefined}
          onRetry={() => void list.refetch()}
          loadingText={t('Reading the history…')}
          errorPrefix={t('Could not load the commits')}
        />
      </>
    );
  if (commits.length === 0)
    return (
      <>
        {picker}
        <p className="muted">{t('No commits yet.')}</p>
      </>
    );

  return (
    <>
      {!commitOpen && picker}
      <div ref={turns} className="git-commits">
        <div className="git-commit-list" hidden={commitOpen}>
          <ul>
            {commits.map((c) => (
              <li key={c.sha} className={`commit-row${c.sha === sha ? ' active' : ''}`}>
                <button
                  type="button"
                  className="commit-row-main"
                  aria-current={c.sha === sha ? 'true' : undefined}
                  onClick={() => {
                    setPick({ branch: status.workingBranch, ref, sha: c.sha });
                    if (narrow) openCommit(c.sha);
                  }}
                >
                  <span className="commit-subject">{c.subject}</span>
                  <span className="commit-meta">
                    {c.authorName}, {timeAgo(c.authoredAt)} <code>{c.shortSha}</code>
                  </span>
                </button>
                <span className="commit-chips">
                  {c.ticketKey !== null && c.ticketId !== null && (
                    <Link className="chip" href={taskPath(projectId, c.ticketId)}>
                      {c.ticketKey}
                    </Link>
                  )}
                  {c.byFactory && c.ticketKey === null && <span className="chip">{t('factory')}</span>}
                  {c.fromOrigin && <span className="chip">{t('from origin')}</span>}
                  {c.labels.map((l) => (
                    <span key={`${l.kind}:${l.name}`} className={`chip chip-${l.kind}`}>
                      {l.name}
                    </span>
                  ))}
                </span>
              </li>
            ))}
          </ul>
          {list.hasNextPage && (
            <button
              type="button"
              className="btn"
              disabled={list.isFetchingNextPage}
              onClick={() => void list.fetchNextPage()}
            >
              {t('Load more')}
            </button>
          )}
        </div>
        <div className="git-commit-detail" hidden={narrow && !commitOpen}>
          {commitOpen && (
            <button type="button" className="btn btn-sm btn-ghost turn-back" onClick={() => closeCommit()}>
              <ArrowLeft className="icon" aria-hidden />
              {t('Commits')}
            </button>
          )}
          {detail.data === undefined ? (
            <SectionState
              loading={detail.isPending}
              error={detail.error ?? undefined}
              onRetry={() => void detail.refetch()}
              loadingText={t('Reading the commit…')}
              errorPrefix={t('Could not load the commit')}
            />
          ) : (
            <>
              {(canRollBack || undo !== null) && (
                <p className="actions">
                  {undo !== null && (
                    <button type="button" className="btn btn-sm" onClick={() => setUndoing(true)}>
                      {mergeUndoLabel(undo)}
                    </button>
                  )}
                  {canRollBack && (
                    <button
                      id="git-roll-back"
                      type="button"
                      className="btn btn-sm"
                      onClick={() => setRollingBack(true)}
                    >
                      {t('Roll back to this commit')}
                    </button>
                  )}
                </p>
              )}
              <CommitMessage text={detail.data.message} />
              <GitDiffView files={detail.data.files} loadFile={loadFile} />
            </>
          )}
        </div>
      </div>
      {undoing && mergedRunId !== null && (
        <MergeUndoDialog runId={mergedRunId} projectId={projectId} onClose={() => setUndoing(false)} />
      )}
      {rollingBack && canRollBack && (
        <RollbackDialog projectId={projectId} sha={sha} onClose={() => setRollingBack(false)} />
      )}
    </>
  );
}
