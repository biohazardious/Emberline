import type {
  DiffFile,
  DiffScope,
  PermissionMode,
  Run,
  RunDiffSummary,
  RunReviewState,
} from '@emberline/protocol';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useLocation } from 'wouter';
import { api, errorMessage } from '../../api';
import { requestableComments } from '../../reviewComments';
import { resolveReviewShortcut } from '../../reviewShortcuts';
import { indexCommentCounts, type ReviewTreeFilterMode } from '../../reviewTree';
import { formatAgentDisplayName } from '../../agentLabel';
import { commentChipId } from './CommentChip';
import { runPath } from '../../projectPaths';
import { type CommentDraft, saveCommentDraft, saveNoteDraft } from '../../reviewDrafts';
import { toastError, toastInfo, toastUndo } from '../../toast';
import { t } from '../../i18n';

/** So long a deleted comment can be taken back. */
const UNDO_MS = 8_000;

interface Params {
  run: Run;
  scope: DiffScope;
  setScope: (scope: DiffScope) => void;
  summary: RunDiffSummary | null;
  fileDiffPath: string | undefined;
  selectedFile: string | null;
  /** Shows a file, wherever the layout puts it. */
  openFile: (path: string) => void;
  setKeyboardFocusedFile: (file: string | null) => void;
  selectFile: (path: string, viaKeyboard?: boolean) => void;
  /**
   * The files the tree shows, in order. A ref, read when a key is pressed: ChangesView fills it
   * from comment state this hook returns, so a value passed in would be one render old.
   */
  visibleOrderedPathsRef: { readonly current: string[] };
  setFilterQuery: (q: string) => void;
  setFilterMode: (m: ReviewTreeFilterMode) => void;
  shortcutSheetOpen: boolean;
  setShortcutSheetOpen: (open: boolean) => void;
  setError: (msg: string | null) => void;
}

export function useReviewCommentsController({
  run,
  scope,
  setScope,
  summary,
  fileDiffPath,
  selectedFile,
  openFile,
  setKeyboardFocusedFile,
  selectFile,
  visibleOrderedPathsRef,
  setFilterQuery,
  setFilterMode,
  shortcutSheetOpen,
  setShortcutSheetOpen,
  setError,
}: Params) {
  const queryClient = useQueryClient();
  const reviewKey = useMemo(() => ['review', run.id] as const, [run.id]);
  const reviewQuery = useQuery({
    queryKey: reviewKey,
    queryFn: () => api<RunReviewState>(`/api/runs/${run.id}/review`),
  });
  const refreshReview = useCallback(() => {
    // A comment can open or close the way to a merge.
    void queryClient.invalidateQueries({ queryKey: ['merge-check', run.id] });
    return queryClient.invalidateQueries({ queryKey: reviewKey });
  }, [queryClient, reviewKey, run.id]);

  const comments = useMemo(() => reviewQuery.data?.comments ?? [], [reviewQuery.data]);
  const requestable = useMemo(() => requestableComments(comments), [comments]);
  const viewedByPath = useMemo(
    () => new Map((reviewQuery.data?.viewed ?? []).map((v) => [v.filePath, v.signature])),
    [reviewQuery.data],
  );
  const commentIndex = useMemo(() => indexCommentCounts(comments), [comments]);
  const [, navigate] = useLocation();

  const [draft, setDraft] = useState<{ line: number; side: 'modified' | 'original' } | 'file' | null>(null);
  const [focusedId, setFocusedId] = useState<string | null>(null);
  const [activeLine, setActiveLine] = useState<{ line: number; side: 'modified' | 'original' } | null>(null);
  const [revealTarget, setRevealTarget] = useState<{
    line: number;
    side: 'modified' | 'original';
    nonce: number;
  } | null>(null);
  const [commentBusy, setCommentBusy] = useState(false);
  /** Why the comment being written was not saved; it is for the place it was written at. */
  const [addFailed, setAddFailed] = useState<{ draft: typeof draft; text: string }>();
  const [requestOpen, setRequestOpen] = useState(false);

  const resetFileFocus = useCallback(() => {
    setDraft(null);
    setFocusedId(null);
    setActiveLine(null);
    // A jump to a comment is for the file it was made in, not the next one shown.
    setRevealTarget(null);
  }, []);

  const reviewCall = useCallback(
    (request: Promise<unknown>, failed: (text: string) => void = setError) => {
      setCommentBusy(true);
      return request
        .then(refreshReview)
        .catch((e: unknown) => failed(errorMessage(e)))
        .finally(() => setCommentBusy(false));
    },
    [refreshReview, setError],
  );

  const handleAddComment = useCallback(
    (input: CommentDraft) => {
      if (!selectedFile || !draft) return;
      const place = { filePath: selectedFile, target: draft };
      setAddFailed(undefined);
      const where = draft === 'file' ? {} : { line: draft.line, side: draft.side };
      void reviewCall(
        // Until it is saved, the text stays in the composer.
        api(`/api/runs/${run.id}/review/comments`, 'POST', {
          filePath: selectedFile,
          ...where,
          ...input,
        }).then(() => {
          saveCommentDraft(run.id, place, null);
          setDraft((now) => (now === draft ? null : now));
        }),
        (text) => setAddFailed({ draft, text }),
      );
    },
    [selectedFile, draft, reviewCall, run.id],
  );

  const patchComment = useCallback(
    (id: string, body: { status?: 'open' | 'resolved'; priority?: 'blocking' | 'important' }) =>
      void reviewCall(api(`/api/runs/${run.id}/review/comments/${id}`, 'PATCH', body)),
    [reviewCall, run.id],
  );

  const handleDeleteComment = useCallback(
    (id: string) => {
      const url = `/api/runs/${run.id}/review/comments/${id}`;
      void reviewCall(
        api(url, 'DELETE').then(() =>
          toastUndo(
            t('Comment deleted.'),
            () =>
              // The page may have been left since; the message stays.
              void api(`${url}/restore`, 'POST')
                .then(refreshReview)
                .catch((e: unknown) => toastError(errorMessage(e))),
            UNDO_MS,
          ),
        ),
      );
    },
    [reviewCall, refreshReview, run.id],
  );

  const handleVerifyCarried = useCallback(
    () => void reviewCall(api(`/api/runs/${run.id}/review/verify-carried`, 'POST')),
    [reviewCall, run.id],
  );

  const handleToggleViewed = useCallback(
    (f: DiffFile, viewed: boolean) => {
      api(`/api/runs/${run.id}/review/viewed`, 'PUT', { filePath: f.path, signature: f.hash, viewed })
        .then(refreshReview)
        .catch((e: unknown) => setError(errorMessage(e)));
    },
    [run.id, refreshReview, setError],
  );

  const handleRequestChanges = useCallback(
    async (note: string, target: 'same' | 'new', permissionMode?: PermissionMode) => {
      const res = await api<{ run: Run; sent: number }>(
        `/api/runs/${run.id}/review/request-changes`,
        'POST',
        {
          note,
          target,
          ...(permissionMode ? { permissionMode } : {}),
        },
      );
      saveNoteDraft(run.id, '');
      setRequestOpen(false);
      await refreshReview();
      if (target === 'new') {
        navigate(runPath(res.run.id));
        return;
      }
      toastInfo(
        res.sent === 0
          ? t('Sent your note to {agentDisplayName}.', {
              agentDisplayName: formatAgentDisplayName(run.agent),
            })
          : res.sent === 1
            ? t('Sent 1 comment to {agentDisplayName}.', {
                agentDisplayName: formatAgentDisplayName(run.agent),
              })
            : t('Sent {sent} comments to {agentDisplayName}.', {
                sent: res.sent,
                agentDisplayName: formatAgentDisplayName(run.agent),
              }),
      );
    },
    [run.id, run.agent, refreshReview, navigate],
  );

  const jumpToComment = useCallback(
    (commentId: string) => {
      const target = comments.find((c) => c.id === commentId);
      if (!target) return;
      setDraft(null);
      const inSummary = summary?.files.some((f) => f.path === target.filePath) ?? false;
      if (inSummary) {
        if (!visibleOrderedPathsRef.current.includes(target.filePath)) {
          setFilterQuery('');
          setFilterMode('all');
        }
        openFile(target.filePath);
        setKeyboardFocusedFile(target.filePath);
      } else if (scope !== 'branch') {
        setScope('branch');
      }
      setFocusedId(target.id);
      if (target.currentLine !== null && target.currentLine !== undefined) {
        setActiveLine({ line: target.currentLine, side: target.side });
        setRevealTarget({ line: target.currentLine, side: target.side, nonce: Date.now() });
      }
    },
    [
      comments,
      summary,
      visibleOrderedPathsRef,
      setFilterQuery,
      setFilterMode,
      openFile,
      setKeyboardFocusedFile,
      scope,
      setScope,
    ],
  );

  useEffect(() => {
    if (!focusedId) return;
    const el = document.getElementById(commentChipId(focusedId));
    el?.scrollIntoView({ block: 'nearest' });
    el?.focus({ preventScroll: true });
  }, [focusedId, selectedFile, fileDiffPath]);

  const shortcutStateRef = useRef({
    selectedFile,
    comments,
    focusedCommentId: focusedId,
    activeLine,
    draftOpen: draft !== null,
    shortcutSheetOpen,
    requestOpen,
  });
  shortcutStateRef.current = {
    selectedFile,
    comments,
    focusedCommentId: focusedId,
    activeLine,
    draftOpen: draft !== null,
    shortcutSheetOpen,
    requestOpen,
  };

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const st = shortcutStateRef.current;
      const openDialog = Boolean(document.querySelector('dialog[open]'));
      const action = resolveReviewShortcut(e, {
        files: visibleOrderedPathsRef.current,
        selectedFile: st.selectedFile,
        comments: st.comments,
        focusedCommentId: st.focusedCommentId,
        activeLine: st.activeLine,
        draftOpen: st.draftOpen,
        shortcutSheetOpen: st.shortcutSheetOpen,
        modalOpen: st.requestOpen || openDialog,
      });
      if (!action) return;
      e.preventDefault();
      switch (action.type) {
        case 'select-file':
          selectFile(action.filePath, true);
          break;
        case 'focus-comment':
          jumpToComment(action.comment.id);
          break;
        case 'open-composer':
          setDraft(action.target);
          break;
        case 'toggle-blocking':
          setFocusedId(action.commentId);
          patchComment(action.commentId, { priority: action.nextPriority });
          break;
        case 'toggle-shortcut-sheet':
          setShortcutSheetOpen(action.open);
          break;
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [selectFile, jumpToComment, patchComment, setShortcutSheetOpen, visibleOrderedPathsRef]);

  return {
    reviewData: reviewQuery.data,
    /** Why the comments are not known; none on screen would look like none written. */
    reviewError: reviewQuery.data ? null : reviewQuery.error,
    retryReview: async () => {
      await reviewQuery.refetch();
    },
    comments,
    requestable,
    viewedByPath,
    commentIndex,
    draft,
    setDraft,
    focusedId,
    setFocusedId,
    setActiveLine,
    revealTarget,
    commentBusy,
    addError: addFailed?.draft === draft ? addFailed?.text : undefined,
    requestOpen,
    setRequestOpen,
    resetFileFocus,
    handleAddComment,
    patchComment,
    handleDeleteComment,
    handleVerifyCarried,
    handleToggleViewed,
    handleRequestChanges,
    jumpToComment,
  };
}
