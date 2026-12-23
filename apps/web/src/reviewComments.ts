import type { ReviewComment, ReviewCommentPriority, Run } from '@emberline/protocol';
import { ApiRequestError } from './api';
import { shortFileList } from './holdRecovery';
import { t } from './i18n';

export const PRIORITY_ORDER: readonly ReviewCommentPriority[] = ['blocking', 'important', 'suggestion'];

const PRIORITY_LABEL: Record<ReviewCommentPriority, string> = {
  blocking: t('Blocking'),
  important: t('Important'),
  suggestion: t('Suggestion'),
};
const INTENT_LABEL: Record<ReviewComment['intent'], string> = {
  fix: t('Fix'),
  change: t('Change'),
  question: t('Question'),
  approve: t('Approve'),
};

export const INTENT_OPTIONS = (['fix', 'change', 'question', 'approve'] as const).map((value) => ({
  value,
  label: INTENT_LABEL[value],
}));
export const PRIORITY_OPTIONS = PRIORITY_ORDER.map((value) => ({ value, label: PRIORITY_LABEL[value] }));

export function commentBadges(c: ReviewComment): { intent: string; priority: string } {
  return { intent: INTENT_LABEL[c.intent], priority: PRIORITY_LABEL[c.priority] };
}

/** Where the comment sits now: the re-anchored line, the whole file, or the old line when outdated. */
export function commentLocation(c: ReviewComment): string {
  if (c.line === null) return t('Whole file');
  if (c.outdated || c.currentLine === null) return t('Outdated (was L{line})', { line: c.line });
  return `L${c.currentLine}`;
}

export type CommentAction = 'delete' | 'resolve' | 'verify' | 'notDone';

/** open: delete · sent: mark resolved · addressed: verify or reopen · resolved: nothing. */
export function commentActions(c: Pick<ReviewComment, 'status'>): CommentAction[] {
  switch (c.status) {
    case 'open':
      return ['delete'];
    case 'sent':
      return ['resolve'];
    case 'addressed':
      return ['verify', 'notDone'];
    default:
      return [];
  }
}

/**
 * Unresolved comments whose file is not in the diff any more (it was reverted, or the worktree is
 * gone), by file: they are listed apart so they can still be resolved. None until the diff loaded.
 */
export function commentsOffDiff(
  comments: readonly ReviewComment[],
  diffPaths: readonly string[] | null,
): ReviewComment[] {
  if (diffPaths === null) return [];
  const inDiff = new Set(diffPaths);
  return comments
    .filter((c) => c.status !== 'resolved' && !inDiff.has(c.filePath))
    .sort((a, b) => a.filePath.localeCompare(b.filePath) || (a.line ?? 0) - (b.line ?? 0));
}

/** What a send carries from the person's side: new comments plus addressed ones they have not verified. */
export function requestableComments(comments: readonly ReviewComment[]): ReviewComment[] {
  return comments.filter((c) => c.status === 'open' || c.status === 'addressed');
}

export function requestSummary(comments: readonly ReviewComment[]): string {
  const parts = PRIORITY_ORDER.flatMap((priority) => {
    const n = comments.filter((c) => c.priority === priority).length;
    return n > 0 ? [`${n} ${priority === 'suggestion' && n !== 1 ? 'suggestions' : priority}`] : [];
  });
  return parts.length > 0 ? parts.join(', ') : t('No comments to send');
}

export type ViewedState = 'unviewed' | 'viewed' | 'changed';

/** A content hash as DiffFile.hash has it; older marks stored `status:adds:dels` instead. */
const HASH_SIGNATURE = /^(?:(?:link:|deleted:)?[0-9a-f]{40,64}|unhashed:.*)$/;

export function viewedState(storedSignature: string | undefined, hash: string): ViewedState {
  // A mark from before content hashes says nothing about the content: look again.
  if (storedSignature === undefined || !HASH_SIGNATURE.test(storedSignature)) return 'unviewed';
  return storedSignature === hash ? 'viewed' : 'changed';
}

/** The open blocking-comment count when `error` is the merge gate's 409, else null. */
export function reviewBlockedCount(error: unknown): number | null {
  if (!(error instanceof ApiRequestError)) return null;
  if (error.status !== 409 || error.code !== 'review_blocked') return null;
  const n = error.data.blocking;
  return typeof n === 'number' && n > 0 ? n : null;
}

/** The files when `error` is the 409 of a check of the app that changed some, else null. */
export function checkLeftFiles(error: unknown): string[] | null {
  if (!(error instanceof ApiRequestError)) return null;
  if (error.status !== 409 || error.code !== 'check_left_files') return null;
  return Array.isArray(error.data.files) ? error.data.files.filter((f) => typeof f === 'string') : [];
}

/** What a check of the app changed, before anything of it is merged. `name`: its task, when known. */
export function leftFilesText(files: readonly string[], name: string | null): string {
  const list = shortFileList(files);
  return name
    ? t('{name} only checks the app, but its agent changed {shortFileList}. Nothing was merged.', {
        name,
        shortFileList: list,
      })
    : t('This run only checks the app, but its agent changed {shortFileList}. Nothing was merged.', {
        shortFileList: list,
      });
}

export function blockingMessage(count: number): string {
  return count === 1
    ? t('{count} blocking comment is open', { count })
    : t('{count} blocking comments are open', { count });
}

/** The run's ticket when `error` is sync-worktree's 409 for a run whose worktree is gone, else null. */
export function worktreeMissing(error: unknown): { ticketId: string | null } | null {
  if (!(error instanceof ApiRequestError)) return null;
  if (error.status !== 409 || error.code !== 'worktree_missing') return null;
  return { ticketId: typeof error.data.ticketId === 'string' ? error.data.ticketId : null };
}

/**
 * The run's ticket when `error` is sync-worktree's 409 for a run Match origin set aside (its work is
 * based on a history the branch no longer has), else null.
 */
export function runSetAside(error: unknown): { ticketId: string | null } | null {
  if (!(error instanceof ApiRequestError)) return null;
  if (error.status !== 409 || error.code !== 'run_set_aside') return null;
  return { ticketId: typeof error.data.ticketId === 'string' ? error.data.ticketId : null };
}

/** Why a run's work cannot be merged at all, so the ticket may only move on without a merge. */
export type Unmergeable = 'worktree_missing' | 'set_aside' | 'undone';

/** The sentence for a merge that cannot happen at all (the Board's drop, the drawer's recovery block). */
export function unmergeableText(why: Unmergeable, ticketKey: string): string {
  if (why === 'undone')
    return t(
      "{ticketKey}'s merge was undone, so nothing was merged. Bring the merge back on its run, or start the task again.",
      { ticketKey },
    );
  return why === 'set_aside'
    ? t(
        "{ticketKey}'s run was set aside by Match origin: its work is based on the old history, so nothing was merged.",
        { ticketKey },
      )
    : t("The worktree of {ticketKey}'s run is gone and its work isn't in main. Nothing was merged.", {
        ticketKey,
      });
}

/** Why `error` says the run's work cannot be merged at all, else null. */
export function unmergeable(error: unknown): Unmergeable | null {
  if (worktreeMissing(error)) return 'worktree_missing';
  if (runSetAside(error)) return 'set_aside';
  if (error instanceof ApiRequestError && error.status === 409 && error.code === 'run_undone')
    return 'undone';
  return null;
}

/** Markdown characters a hover would render; escaped so a comment body shows as typed. */
const MARKDOWN_SPECIAL = /[\\`*_{}[\]()#+\-.!|<>~&]/g;

/** The glyph's hover text: priority and the start of the body, as plain text (Markdown escaped). */
export function glyphHoverText(c: Pick<ReviewComment, 'priority' | 'body'>): string {
  const body = c.body.replace(/\s+/g, ' ').trim().slice(0, 160);
  return `${c.priority}: ${body.replace(MARKDOWN_SPECIAL, '\\$&')}`;
}

/** Where Request changes can send: a new run from main needs the run's ticket. */
export function requestTargets(run: Pick<Run, 'ticketId'>): ('same' | 'new')[] {
  return run.ticketId ? ['same', 'new'] : ['same'];
}
