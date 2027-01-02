import type { GitBranch, GitCompare, GitFileDiff, GitPageStatus } from '@emberline/protocol';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ChevronDown, ChevronRight, X } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { api } from '../../api';
import { useModalFocus } from '../../hooks/useModalFocus';
import { isRunBranch, remoteStateText, splitBranches } from '../../gitPage';
import { SectionState } from '../SectionState';
import { HelpHint } from '../ui';
import { GitDiffView } from './GitDiffView';
import { GitProblemBanner, type Problem, problemOf } from './GitStatusStrip';
import { Select } from '../ui/Select';
import { t, tc, tx } from '../../i18n';

const KIND_LABEL: Record<GitBranch['kind'], string> = {
  working: tc('branch', 'working'),
  main: tc('branch', 'default'),
  person: tc('branch', 'yours'),
  run: tc('branch', 'run'),
  backup: tc('branch', 'backup'),
  origin: t('on origin'),
};

/**
 * Only merged branches go, never the working branch, the default branch, or a run branch a live run still uses. A
 * branch only on origin goes there alone (core needs the tick for it).
 */
function canDelete(b: GitBranch, workingBranch: string, hasOrigin: boolean): boolean {
  if (b.kind === 'working' || b.kind === 'main' || b.name === workingBranch) return false;
  if (b.liveRuns.length > 0) return false;
  if (b.kind === 'origin' && !hasOrigin) return false;
  return b.mergedIntoMain || b.mergedIntoWorking;
}

interface Pair {
  base: string;
  head: string;
}

/** The delete confirmation: stays open on a failure, with the server's message and the blocking runs. */
function DeleteDialog({
  projectId,
  branch,
  hasOrigin,
  onConfirm,
  onClose,
}: {
  projectId: string;
  branch: GitBranch;
  hasOrigin: boolean;
  onConfirm: (alsoOnOrigin: boolean) => Promise<void>;
  onClose: () => void;
}) {
  const onlyOnOrigin = branch.kind === 'origin';
  const [remote, setRemote] = useState(false);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<Problem | null>(null);
  const dialogRef = useRef<HTMLElement>(null);
  const cancelRef = useRef<HTMLButtonElement>(null);

  useModalFocus(dialogRef, onClose, cancelRef);

  const confirm = async () => {
    setBusy(true);
    setProblem(null);
    try {
      await onConfirm(remote);
    } catch (e) {
      setProblem(problemOf(e));
      setBusy(false);
    }
  };

  return (
    <div className="drawer-backdrop" onClick={onClose}>
      <aside
        ref={dialogRef}
        className="drawer request-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="git-delete-title"
        onClick={(e) => e.stopPropagation()}
      >
        <header className="drawer-head">
          <h2 id="git-delete-title" className="issue-dialog-title">
            {t('Delete {name}?', { name: branch.name })}
          </h2>
          <button type="button" className="icon-btn" aria-label={t('Close')} onClick={onClose}>
            <X className="icon" aria-hidden />
          </button>
        </header>
        <p className="small">
          {onlyOnOrigin ? (
            <>
              {tx(
                '{name} is only on origin, and fully merged, so its commits stay in the history. Deleting it removes it from origin; nothing here changes.',
                { name: <span className="mono">{branch.name}</span> },
              )}
            </>
          ) : (
            <>
              {tx('{name} is fully merged, so its commits stay in the history.', {
                name: <span className="mono">{branch.name}</span>,
              })}
            </>
          )}
        </p>
        {hasOrigin && (
          <label className="review-checkbox-label small">
            <input type="checkbox" checked={remote} onChange={(e) => setRemote(e.target.checked)} />
            {onlyOnOrigin ? t('Delete it on origin') : t('Also delete on origin')}
          </label>
        )}
        {problem && <GitProblemBanner projectId={projectId} problem={problem} />}
        <div className="request-dialog-actions">
          <button
            type="button"
            className="btn danger"
            disabled={busy || (onlyOnOrigin && !remote)}
            onClick={() => void confirm()}
          >
            {busy ? t('Deleting…') : t('Delete')}
          </button>
          <button ref={cancelRef} type="button" className="btn btn-ghost" onClick={onClose}>
            {t('Cancel')}
          </button>
        </div>
      </aside>
    </div>
  );
}

/** The result of one comparison: its counts and the changed files. */
function ComparePanel({ projectId, pair, onClose }: { projectId: string; pair: Pair; onClose: () => void }) {
  const base = `/api/projects/${projectId}/git/compare`;
  const query = `base=${encodeURIComponent(pair.base)}&head=${encodeURIComponent(pair.head)}`;
  const compare = useQuery({
    queryKey: ['git', projectId, 'compare', pair.base, pair.head],
    queryFn: () => api<GitCompare>(`${base}?${query}`),
  });
  const loadFile = useCallback(
    (path: string) => api<GitFileDiff>(`${base}/file?${query}&path=${encodeURIComponent(path)}`),
    [base, query],
  );
  // It opens below every branch, which can be far down.
  const ref = useRef<HTMLElement>(null);
  const read = compare.data !== undefined;
  useEffect(() => {
    ref.current?.scrollIntoView?.({ block: 'start' });
  }, [query, read]);
  return (
    <section ref={ref} className="panel git-compare" aria-label={t('Comparison')}>
      <div className="git-compare-head">
        <strong>
          {tx('{head} compared with {base}', {
            head: <span className="mono">{pair.head}</span>,
            base: <span className="mono">{pair.base}</span>,
          })}
        </strong>
        {compare.data && (
          <span className="muted small">
            {compare.data.files.length === 1
              ? t('{ahead} ahead, {behind} behind, {count} file changed', {
                  ahead: compare.data.ahead,
                  behind: compare.data.behind,
                  count: compare.data.files.length,
                })
              : t('{ahead} ahead, {behind} behind, {count} files changed', {
                  ahead: compare.data.ahead,
                  behind: compare.data.behind,
                  count: compare.data.files.length,
                })}
          </span>
        )}
        <button type="button" className="btn btn-sm btn-ghost" onClick={onClose}>
          {t('Close comparison')}
        </button>
      </div>
      {compare.data === undefined ? (
        <SectionState
          loading={compare.isPending}
          error={compare.error ?? undefined}
          onRetry={() => void compare.refetch()}
          loadingText={t('Comparing…')}
          errorPrefix={t('Could not compare these')}
        />
      ) : (
        <GitDiffView files={compare.data.files} loadFile={loadFile} />
      )}
    </section>
  );
}

/** Compare with…: a branch chosen from the select is the base this row is compared against. */
function CompareSelect({
  name,
  options,
  onPick,
}: {
  name: string;
  options: string[];
  onPick: (base: string) => void;
}) {
  return (
    <Select
      className="input mono git-compare-select"
      aria-label={t('Compare {name} with…', { name })}
      value=""
      onChange={(chosen) => chosen && onPick(chosen)}
    >
      <option value="" data-prompt>
        {t('Compare with…')}
      </option>
      {options
        .filter((o) => o !== name)
        .map((o) => (
          <option key={o} value={o}>
            {o}
          </option>
        ))}
    </Select>
  );
}

/** The Branches tab: every branch with its counts, the actions on it, backups and new branches. */
export function GitBranchesTab({ projectId, status }: { projectId: string; status: GitPageStatus }) {
  const client = useQueryClient();
  const base = `/api/projects/${projectId}/git`;
  const [problem, setProblem] = useState<Problem | null>(null);
  /** What is under way, in words. */
  const [doing, setDoing] = useState<string | null>(null);
  const busy = doing !== null;
  const [showRuns, setShowRuns] = useState(false);
  const [pair, setPair] = useState<Pair | null>(null);
  const [deleting, setDeleting] = useState<GitBranch | null>(null);
  const [name, setName] = useState('');
  const [from, setFrom] = useState<'main' | 'working'>('main');

  const branches = useQuery({
    queryKey: ['git', projectId, 'branches'],
    queryFn: () => api<GitBranch[]>(`${base}/branches`),
  });
  const refresh = () => client.invalidateQueries({ queryKey: ['git', projectId] });
  const act = async (words: string, work: () => Promise<unknown>) => {
    setDoing(words);
    setProblem(null);
    try {
      await work();
      await refresh();
    } catch (e) {
      setProblem(problemOf(e));
    } finally {
      setDoing(null);
    }
  };

  if (branches.data === undefined)
    return (
      <SectionState
        loading={branches.isPending}
        error={branches.error ?? undefined}
        onRetry={() => void branches.refetch()}
        loadingText={t('Reading the branches…')}
        errorPrefix={t('Could not load the branches')}
      />
    );

  const { shown, runBranches } = splitBranches(branches.data);
  const rows = shown.filter((b) => b.kind !== 'backup');
  const compareOptions = rows.map((b) => b.name);
  const vs = (b: GitBranch) =>
    b.vsMain ? t('{ahead} ahead, {behind} behind', { ahead: b.vsMain.ahead, behind: b.vsMain.behind }) : null;

  const row = (b: GitBranch) => {
    const isWorking = b.kind === 'working' || b.name === status.workingBranch;
    return (
      <tr key={b.name}>
        <td className="mono">
          {b.name}
          {b.liveRuns.length > 0 && <span className="muted small"> {t('(a run is using it)')}</span>}
        </td>
        <td>
          <span className={`chip chip-${b.kind}`}>{KIND_LABEL[b.kind]}</span>
        </td>
        <td className="small">
          {b.vsMain && (
            <span className="git-branch-against">
              {t('Against {defaultBranch}', { defaultBranch: status.defaultBranch })}:{' '}
            </span>
          )}
          {vs(b)}
        </td>
        <td className="small">
          {b.kind === 'origin'
            ? t('Only on origin')
            : b.vsOrigin
              ? remoteStateText(b.vsOrigin.state, b.vsOrigin.ahead, b.vsOrigin.behind)
              : status.hasOrigin
                ? '—'
                : t('No origin')}
        </td>
        <td className="git-branch-actions">
          <CompareSelect
            name={b.name}
            options={compareOptions}
            onPick={(other) => setPair({ base: other, head: b.name })}
          />
          {b.kind === 'origin' && (
            <button
              type="button"
              className="btn btn-sm"
              disabled={busy}
              onClick={() =>
                void act(t('Checking out {branch}…', { branch: b.name }), () =>
                  api(`${base}/branches`, 'POST', { name: b.name, from: 'origin' }),
                )
              }
            >
              {t('Check out')}
            </button>
          )}
          {!isWorking && !isRunBranch(b) && (
            <button
              type="button"
              className="btn btn-sm"
              disabled={busy}
              onClick={() =>
                void act(t('Switching to {branch}…', { branch: b.name }), () =>
                  api(`${base}/working-branch`, 'POST', { branch: b.name }),
                )
              }
            >
              {t('Set working branch')}
            </button>
          )}
          {canDelete(b, status.workingBranch, status.hasOrigin) && (
            <button type="button" className="btn btn-sm btn-ghost" onClick={() => setDeleting(b)}>
              {t('Delete')}
            </button>
          )}
        </td>
      </tr>
    );
  };

  const create = () =>
    void act(t('Creating {branch}…', { branch: name.trim() }), async () => {
      await api(`${base}/branches`, 'POST', { name: name.trim(), from });
      setName('');
    });

  return (
    <div className="git-branches">
      <form
        className="git-new-branch"
        onSubmit={(e) => {
          e.preventDefault();
          create();
        }}
      >
        <input
          className="input mono"
          aria-label={t('New branch name')}
          placeholder={t('New branch name')}
          value={name}
          onChange={(e) => setName(e.target.value)}
        />
        <label>
          <input type="radio" name="from" checked={from === 'main'} onChange={() => setFrom('main')} />{' '}
          {t('From {defaultBranch}', { defaultBranch: status.defaultBranch })}
        </label>
        <label>
          <input type="radio" name="from" checked={from === 'working'} onChange={() => setFrom('working')} />{' '}
          {t('From the working branch')}
        </label>
        <button type="submit" className="btn btn-sm" disabled={busy || !name.trim()}>
          {t('Create branch')}
        </button>
        {/* Always there: a screen reader reads only what comes into a region it knows. */}
        <span role="status" className="muted small">
          {doing}
        </span>
      </form>

      {problem && (
        <div className="said">
          <GitProblemBanner projectId={projectId} problem={problem} />
        </div>
      )}

      <div className="git-branch-table-card">
        <table className="git-branch-table">
          <thead>
            <tr>
              <th>{t('Branch')}</th>
              <th>{t('Kind')}</th>
              <th>{t('Against {defaultBranch}', { defaultBranch: status.defaultBranch })}</th>
              <th>{t('Origin')}</th>
              <th>
                <span className="sr-only">{t('Actions')}</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {rows.map(row)}
            {runBranches.length > 0 && (
              <tr>
                <td colSpan={5}>
                  <button
                    type="button"
                    className="link-btn git-run-toggle"
                    aria-expanded={showRuns}
                    onClick={() => setShowRuns((v) => !v)}
                  >
                    {showRuns ? (
                      <ChevronDown className="icon" aria-hidden />
                    ) : (
                      <ChevronRight className="icon" aria-hidden />
                    )}
                    {runBranches.length === 1
                      ? t('{count} run branch', { count: runBranches.length })
                      : t('{count} run branches', { count: runBranches.length })}
                  </button>
                </td>
              </tr>
            )}
            {showRuns && runBranches.map(row)}
          </tbody>
        </table>
      </div>

      {status.backups.length > 0 && (
        <section aria-label={t('Backups')}>
          <div className="git-backups-head">
            <h3>{t('Backups')}</h3>
            <HelpHint topic={t('backups')}>
              {t('Saved branch tips kept before Match origin resets a branch to origin.')}
            </HelpHint>
          </div>
          <ul className="git-backups">
            {status.backups.map((b) => (
              <li key={b}>
                <span className="mono">{b}</span>
                <button
                  type="button"
                  className="btn btn-sm"
                  onClick={() => setPair({ base: status.workingBranch, head: b })}
                >
                  {t('Compare')}
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}

      {pair && <ComparePanel projectId={projectId} pair={pair} onClose={() => setPair(null)} />}

      {deleting && (
        <DeleteDialog
          projectId={projectId}
          branch={deleting}
          hasOrigin={status.hasOrigin}
          onClose={() => setDeleting(null)}
          onConfirm={async (remote) => {
            await api(
              `${base}/branches/${encodeURIComponent(deleting.name)}${remote ? '?remote=1' : ''}`,
              'DELETE',
            );
            setDeleting(null);
            await refresh();
          }}
        />
      )}
    </div>
  );
}
