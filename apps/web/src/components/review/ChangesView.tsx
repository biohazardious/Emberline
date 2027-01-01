import type { DiffScope, ReviewComment, Run, RunMergeCheck } from '@emberline/protocol';
import { keepPreviousData, useQuery, useQueryClient } from '@tanstack/react-query';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'wouter';
import { formatAgentDisplayName } from '../../agentLabel';
import { api, errorMessage } from '../../api';
import type { LinePlace } from '../../diffLines';
import { askLabel } from '../../homeGroups';
import { NARROW, useMediaQuery } from '../../hooks/mediaQuery';
import { useQueryParam } from '../../hooks/navigation';
import { runPath } from '../../projectPaths';
import { commentsOffDiff, requestTargets } from '../../reviewComments';
import { draftPlaceIn, lastDraftPlace } from '../../reviewDrafts';
import {
  buildReviewTree,
  filterDiffFiles,
  orderedTreeFiles,
  type ReviewTreeFilterMode,
} from '../../reviewTree';
import { toastInfo } from '../../toast';
import { ViewErrorBanner } from '../ErrorBoundary';
import type { RunMerge } from '../run/useRunMerge';
import { Disclosure } from '../ui/Disclosure';
import { ColumnResizer } from '../ui/ColumnResizer';
import { MoreMenu, type MoreMenuItem } from '../ui/MoreMenu';
import { MergeUndoDialog, mergeUndoLabel } from '../git/MergeUndoDialog';
import { CheckSummary } from './CheckSummary';
import { CommentChip } from './CommentChip';
import { RequestChangesDialog } from './RequestChangesDialog';
import { ReviewDiffPane } from './ReviewDiffPane';
import { ReviewFileTree } from './ReviewFileTree';
import { ReviewShortcutSheet } from './ReviewShortcutSheet';
import { useReviewCommentsController } from './useReviewCommentsController';
import { useReviewDiffLoader } from './useReviewDiffLoader';
import { PhoneChanges } from './PhoneChanges';
import { PrFeedbackPanel } from './PrFeedbackPanel';
import { useRunTools } from './useRunTools';
import { Verdict } from './Verdict';
import './changes.css';
import './comments.css';
import { t, tx } from '../../i18n';
import { RadioGroup } from '../ui/RadioGroup';

/** What a run changed: whether it can be merged, its checks, and its files to read and comment on. */
export function ChangesView({ run, merge }: { run: Run; merge: RunMerge }) {
  const client = useQueryClient();
  const narrow = useMediaQuery(NARROW);
  const [fileParam] = useQueryParam('file');
  /** Where the one list of a phone goes: the file a link, the file list or a comment names. */
  const [jump, setJump] = useState<{ path: string; nonce: number } | null>(() =>
    fileParam ? { path: fileParam, nonce: 0 } : null,
  );
  const [scope, setScope] = useState<DiffScope>('branch');
  const [selectedFile, setSelectedFile] = useState<string | null>(
    () => fileParam ?? lastDraftPlace(run.id)?.filePath ?? null,
  );
  const [keyboardFocusedFile, setKeyboardFocusedFile] = useState<string | null>(null);
  const [sideBySide, setSideBySide] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [filterQuery, setFilterQuery] = useState('');
  const [filterMode, setFilterMode] = useState<ReviewTreeFilterMode>('all');
  const [undoOpen, setUndoOpen] = useState(false);
  const [shortcutsOpen, setShortcutsOpen] = useState(false);

  const check = useQuery({
    queryKey: ['merge-check', run.id, run.stateChangedAt, run.status.reason],
    queryFn: () => api<RunMergeCheck>(`/api/runs/${run.id}/merge-check`),
    placeholderData: keepPreviousData,
  });

  const diff = useReviewDiffLoader({
    runId: run.id,
    scope,
    selectedFile,
    setSelectedFile,
    setError,
    listOnly: narrow,
  });
  const { loadSummary } = diff;
  const refresh = useCallback(() => {
    void loadSummary(scope, true);
    void client.invalidateQueries({ queryKey: ['merge-check', run.id] });
  }, [loadSummary, scope, client, run.id]);

  // The agent went on, or a merge was tried: what is on screen may be old.
  const version = `${run.stateChangedAt}:${merge.busy}`;
  const seenVersion = useRef(version);
  useEffect(() => {
    if (seenVersion.current === version) return;
    seenVersion.current = version;
    if (!merge.busy) refresh();
  }, [version, merge.busy, refresh]);

  const resetFocusRef = useRef<(path: string) => void>(() => undefined);
  const openFile = useCallback((path: string) => {
    setSelectedFile(path);
    setJump((last) => ({ path, nonce: (last?.nonce ?? 0) + 1 }));
  }, []);
  const selectFile = useCallback(
    (path: string, viaKeyboard = false) => {
      openFile(path);
      setKeyboardFocusedFile(viaKeyboard ? path : null);
      resetFocusRef.current(path);
    },
    [openFile],
  );
  useEffect(() => {
    if (fileParam) openFile(fileParam);
  }, [fileParam, openFile]);

  const visiblePathsRef = useRef<string[]>([]);
  const ctrl = useReviewCommentsController({
    run,
    scope,
    setScope,
    summary: diff.summary,
    fileDiffPath: diff.fileDiff?.path,
    selectedFile,
    openFile,
    setKeyboardFocusedFile,
    selectFile,
    visibleOrderedPathsRef: visiblePathsRef,
    setFilterQuery,
    setFilterMode,
    shortcutSheetOpen: shortcutsOpen,
    setShortcutSheetOpen: setShortcutsOpen,
  });
  const { setDraft } = ctrl;
  resetFocusRef.current = (path) => {
    ctrl.resetFileFocus();
    setDraft(draftPlaceIn(run.id, path)?.target ?? null);
  };
  /** A tap in the phone's list: a comment there, and the list stays where it is. */
  const commentAt = (path: string, target: LinePlace | 'file') => {
    setSelectedFile(path);
    ctrl.resetFileFocus();
    setDraft(target);
  };
  // A comment begun before a reload is there again.
  useEffect(() => {
    if (selectedFile) setDraft(draftPlaceIn(run.id, selectedFile)?.target ?? null);
    // Only for the file the view opens with; later ones go through selectFile.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const tools = useRunTools(run, { changed: refresh, say: toastInfo, fail: setError });

  const files = useMemo(() => (diff.summary?.isGitRepo ? diff.summary.files : []), [diff.summary]);
  const order = useCallback(
    (query: string, mode: ReviewTreeFilterMode) =>
      orderedTreeFiles(
        buildReviewTree(
          filterDiffFiles(files, ctrl.commentIndex.byFile, ctrl.viewedByPath, query, mode),
          ctrl.commentIndex.byFile,
          ctrl.viewedByPath,
        ),
      ).map((f) => f.path),
    [files, ctrl.commentIndex.byFile, ctrl.viewedByPath],
  );
  visiblePathsRef.current = useMemo(() => order(filterQuery, filterMode), [order, filterQuery, filterMode]);

  const blocking = useMemo(() => {
    const rank = new Map(order('', 'all').map((path, i) => [path, i]));
    const at = (c: ReviewComment) => rank.get(c.filePath) ?? Number.MAX_SAFE_INTEGER;
    return ctrl.comments
      .filter((c) => c.priority === 'blocking' && c.status !== 'resolved')
      .sort((a, b) => at(a) - at(b) || (a.currentLine ?? a.line ?? 0) - (b.currentLine ?? b.line ?? 0));
  }, [order, ctrl.comments]);

  const chip = (c: ReviewComment) => (
    <CommentChip
      key={c.id}
      comment={c}
      focused={c.id === ctrl.focusedId}
      busy={ctrl.commentBusy}
      onFocus={ctrl.setFocusedId}
      onToggleBlocking={(id, nextPriority) => ctrl.patchComment(id, { priority: nextPriority })}
      onDelete={ctrl.handleDeleteComment}
      onResolve={(id) => ctrl.patchComment(id, { status: 'resolved' })}
      onVerify={(id) => ctrl.patchComment(id, { status: 'resolved' })}
      onNotDone={(id) => ctrl.patchComment(id, { status: 'open' })}
    />
  );
  const offDiff = useMemo(
    () =>
      diff.summary && scope === 'branch'
        ? commentsOffDiff(
            ctrl.comments,
            files.map((f) => f.path),
          )
        : [],
    [ctrl.comments, diff.summary, files, scope],
  );
  const inFile = ctrl.comments.filter((c) => c.filePath === selectedFile);

  const askToFix = async (prompt: string) => {
    try {
      await api<Run>(`/api/runs/${run.id}/prompt`, 'POST', { text: prompt });
      toastInfo(t('Sent to {agentDisplayName}.', { agentDisplayName: formatAgentDisplayName(run.agent) }));
    } catch (e) {
      setError(errorMessage(e));
    }
  };

  const state = check.data?.state;
  const ready = state === 'ready';
  const undo = check.data?.undo ?? null;
  const waitsForYou = run.status.kind === 'needs_you';
  const toSend = ctrl.requestable.length;
  const notKept = check.data?.reasons.some((r) => r.code === 'not_kept') === true;
  const conflict = check.data?.reasons.some((r) => r.code === 'conflict') === true;
  const requestPrimary = toSend > 0 && !waitsForYou;
  const button = (primary: boolean) => `btn${primary ? ' btn-primary' : ''}`;
  const actions = (
    <>
      {waitsForYou && (
        <Link href={runPath(run.id, 'activity')} className={button(true)}>
          {askLabel(run)}
        </Link>
      )}
      {undo !== null && (undo === 'restore' || state === 'merged') && (
        <button type="button" className={button(false)} onClick={() => setUndoOpen(true)}>
          {mergeUndoLabel(undo)}
        </button>
      )}
      {!notKept && (ready || (state === 'blocked' && undo !== 'restore') || toSend > 0) && (
        <button type="button" className={button(requestPrimary)} onClick={() => ctrl.setRequestOpen(true)}>
          {toSend > 0 ? t('Request changes ({toSend})', { toSend }) : t('Request changes')}
        </button>
      )}
      {(ready || (conflict && run.status.kind === 'ready')) && (
        <button
          type="button"
          className={button(!requestPrimary)}
          disabled={merge.busy}
          onClick={() => void merge.merge()}
        >
          {conflict
            ? merge.busy
              ? t('Resolving…')
              : t('Resolve and merge')
            : merge.busy
              ? t('Merging…')
              : t('Merge')}
        </button>
      )}
      {state === 'empty' && run.status.kind === 'ready' && (
        <button
          type="button"
          className={button(true)}
          disabled={merge.busy}
          onClick={() => void merge.discard()}
        >
          {t('Mark done')}
        </button>
      )}
    </>
  );

  const more: MoreMenuItem[] = [
    ...(state === 'blocked' && check.data?.canForce && !conflict
      ? [
          {
            id: 'force',
            label: t('Merge anyway'),
            danger: true,
            disabled: merge.busy,
            onSelect: () => void merge.merge({ force: true }),
          },
        ]
      : []),
    ...(undo === 'undo' && state !== 'merged'
      ? [{ id: 'undo-merge', label: mergeUndoLabel(undo), onSelect: () => setUndoOpen(true) }]
      : []),
    ...tools.items,
    ...(narrow
      ? []
      : [
          {
            id: 'side',
            label: sideBySide ? t('Show changes inline') : t('Show changes side by side'),
            onSelect: () => setSideBySide((s) => !s),
          },
          { id: 'keys', label: t('Keyboard shortcuts'), onSelect: () => setShortcutsOpen(true) },
        ]),
    { id: 'refresh', label: t('Refresh'), onSelect: refresh },
  ];

  const listed = useMemo(() => {
    const byPath = new Map(files.map((f) => [f.path, f]));
    return order('', 'all').flatMap((path) => byPath.get(path) ?? []);
  }, [files, order]);
  const added = files.reduce((n, f) => n + f.additions, 0);
  const deleted = files.reduce((n, f) => n + f.deletions, 0);
  const reviewedAt = check.data?.reviewedAt;
  const unlisted = diff.summary !== null && !diff.summary.isGitRepo;
  // A run whose working copy was removed lists nothing either, in a project that is a repository.
  const removed = unlisted && check.data?.reasons.every((r) => r.code !== 'no_repository') === true;

  const tree = (
    <ReviewFileTree
      files={files}
      loading={diff.loadingDiff}
      selectedFile={narrow ? null : selectedFile}
      keyboardFocusedFile={keyboardFocusedFile}
      commentIndex={ctrl.commentIndex}
      viewedByPath={ctrl.viewedByPath}
      filterQuery={filterQuery}
      onFilterQueryChange={setFilterQuery}
      filterMode={filterMode}
      onFilterModeChange={setFilterMode}
      onSelectFile={selectFile}
      onToggleViewed={ctrl.handleToggleViewed}
    />
  );
  const moreMenu = <MoreMenu items={more} ariaLabel={t('More for these changes')} className="changes-more" />;

  return (
    <div className="changes">
      <div className="changes-summary">
        {check.error && !check.data ? (
          <div className="verdict">
            <ViewErrorBanner
              label={t('Could not check whether this can be merged')}
              error={check.error}
              onRetry={async () => void (await check.refetch())}
            />
            {moreMenu}
          </div>
        ) : (
          <Verdict
            run={run}
            check={check.data}
            blocking={blocking}
            busy={ctrl.commentBusy}
            onOpenComment={ctrl.jumpToComment}
            onVerifyCarried={ctrl.handleVerifyCarried}
            actions={
              <>
                {actions}
                {moreMenu}
              </>
            }
          />
        )}
        <CheckSummary
          key={check.data?.checks.some((c) => c.state === 'failed') ? 'failed' : 'fine'}
          checks={check.data?.checks ?? []}
          onFix={run.status.kind === 'done' ? null : askToFix}
        />
        <div className="changes-bar">
          {reviewedAt && (
            <RadioGroup className="segmented" aria-label={t('Which changes to show')}>
              {(
                [
                  ['branch', t('All changes')],
                  ['review', t('Since my last review')],
                ] as const
              ).map(([id, label]) => (
                <button
                  key={id}
                  type="button"
                  role="radio"
                  aria-checked={scope === id}
                  className={scope === id ? 'active' : undefined}
                  onClick={() => setScope(id)}
                >
                  {label}
                </button>
              ))}
            </RadioGroup>
          )}
          {files.length > 0 && (
            <span className="changes-stats">
              {files.length === 1 ? t('1 file') : t('{count} files', { count: files.length })}{' '}
              <span className="diff-added">+{added}</span> <span className="diff-deleted">−{deleted}</span>
            </span>
          )}
          {tools.status}
        </div>
        {tools.pullRequest?.provider === 'github' && tools.pullRequest.state === 'open' && (
          <PrFeedbackPanel run={run} say={toastInfo} />
        )}
      </div>
      {error && (
        <p className="form-error" role="alert">
          {error}
        </p>
      )}
      {diff.summaryError && (
        <ViewErrorBanner
          label={t('Could not load the changed files')}
          error={diff.summaryError}
          onRetry={refresh}
        />
      )}
      {ctrl.reviewError && (
        <ViewErrorBanner
          label={t('Could not load the comments')}
          error={ctrl.reviewError}
          onRetry={ctrl.retryReview}
        />
      )}
      {offDiff.length > 0 && (
        <section className="off-diff" aria-labelledby="off-diff-title">
          <h3 id="off-diff-title">{t('Comments on files that are no longer changed')}</h3>
          {offDiff.map((c, i) => (
            <div key={c.id}>
              {offDiff[i - 1]?.filePath !== c.filePath && <code>{c.filePath}</code>}
              {chip(c)}
            </div>
          ))}
        </section>
      )}
      {diff.summaryError && !diff.summary ? null : removed && state !== 'merged' ? (
        <p className="changes-none muted">
          {t('The files of this run were removed, so its changes cannot be shown.')}
        </p>
      ) : unlisted && !removed ? (
        <p className="changes-none">
          {tx(
            'This project is not a git repository, so its changes cannot be listed or merged. Run <code>git init</code> in its folder to turn that on.',
            { code: <code /> },
          )}
        </p>
      ) : diff.summary && files.length === 0 ? (
        <p className="changes-none muted">
          {scope === 'review'
            ? t('Nothing changed since your last review.')
            : state === 'merged'
              ? t('Everything this run changed is merged.')
              : t('No files are changed.')}
        </p>
      ) : narrow ? (
        <>
          {files.length > 1 && (
            <Disclosure label={t('Go to a file')} className="phone-file-list">
              {tree}
            </Disclosure>
          )}
          {!diff.summary && diff.loadingDiff && (
            <p className="changes-none muted">{t('Loading the changes…')}</p>
          )}
          <PhoneChanges
            runId={run.id}
            scope={scope}
            files={listed}
            comments={ctrl.comments.filter((c) => c.status !== 'resolved' || c.carriedTo)}
            viewedByPath={ctrl.viewedByPath}
            selectedFile={selectedFile}
            jump={jump}
            draft={ctrl.draft}
            onCloseDraft={() => ctrl.setDraft(null)}
            onPick={commentAt}
            commentBusy={ctrl.commentBusy}
            addError={ctrl.addError}
            onAddComment={ctrl.handleAddComment}
            renderChip={chip}
            focusedId={ctrl.focusedId}
            onToggleViewed={ctrl.handleToggleViewed}
          />
        </>
      ) : (
        <div className="changes-files">
          {tree}
          <ColumnResizer id="changes-files" label={t('Width of the file list')} initial={300} />
          <ReviewDiffPane
            runId={run.id}
            selectedFile={selectedFile}
            activeFileDiff={diff.fileDiff}
            loadingFile={diff.loadingFile}
            fileError={diff.fileError}
            onRetryFile={async () => {
              if (selectedFile) await diff.loadFile(selectedFile, scope);
            }}
            renderSideBySide={sideBySide}
            draft={ctrl.draft}
            onDraftChange={ctrl.setDraft}
            commentBusy={ctrl.commentBusy}
            addError={ctrl.addError}
            onAddComment={ctrl.handleAddComment}
            fileComments={inFile.filter((c) => c.status !== 'resolved')}
            fileChips={inFile.filter((c) => c.status !== 'resolved' || c.carriedTo)}
            renderChip={chip}
            onFocusComment={ctrl.setFocusedId}
            onActiveLineChange={ctrl.setActiveLine}
            revealTarget={ctrl.revealTarget}
          />
        </div>
      )}
      {ctrl.requestOpen && (
        <RequestChangesDialog
          runId={run.id}
          comments={ctrl.requestable}
          targets={requestTargets(run)}
          onSend={ctrl.handleRequestChanges}
          onClose={() => ctrl.setRequestOpen(false)}
        />
      )}
      {shortcutsOpen && <ReviewShortcutSheet onClose={() => setShortcutsOpen(false)} />}
      {tools.dialog}
      {undoOpen && (
        <MergeUndoDialog runId={run.id} projectId={run.projectId} onClose={() => setUndoOpen(false)} />
      )}
    </div>
  );
}
