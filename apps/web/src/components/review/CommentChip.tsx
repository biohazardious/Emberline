import type { ReviewComment } from '@emberline/protocol';
import { Link } from 'wouter';
import { commentActions, commentBadges, commentLocation } from '../../reviewComments';
import { runPath } from '../../projectPaths';
import { t, tx } from '../../i18n';

interface Props {
  comment: ReviewComment;
  focused?: boolean;
  busy?: boolean;
  onFocus?: (id: string) => void;
  onToggleBlocking?: (id: string, nextPriority: 'blocking' | 'important') => void;
  onDelete: (id: string) => void;
  onResolve: (id: string) => void;
  onVerify: (id: string) => void;
  onNotDone: (id: string) => void;
}

export function commentChipId(id: string): string {
  return `review-comment-${id}`;
}

export function CommentChip({
  comment,
  focused,
  busy,
  onFocus,
  onToggleBlocking,
  onDelete,
  onResolve,
  onVerify,
  onNotDone,
}: Props) {
  const badges = commentBadges(comment);
  const actions = commentActions(comment);
  const canToggleBlocking = Boolean(onToggleBlocking && comment.status !== 'resolved');
  const isBlocking = comment.priority === 'blocking';

  return (
    <div
      id={commentChipId(comment.id)}
      tabIndex={0}
      data-focused={focused ? 'true' : undefined}
      onFocus={() => onFocus?.(comment.id)}
      onClick={() => onFocus?.(comment.id)}
      className="comment-chip"
    >
      <div className="comment-chip-head">
        <span>{commentLocation(comment)}</span>
        <span className={isBlocking ? 'comment-chip-blocking' : undefined}>{badges.priority}</span>
        {badges.intent && <span>{badges.intent}</span>}
        {comment.status === 'sent' && <span>{t('Sent to the agent')}</span>}
        {comment.status === 'addressed' && <span>{t('The agent says it is done')}</span>}
        {comment.outdated && <span>{t('The line has changed since')}</span>}
      </div>
      <p className="comment-chip-body">{comment.body}</p>
      {comment.outdated && comment.anchorText && (
        <p className="muted">
          {tx('Was at line {line}: {anchorText}', {
            line: comment.line,
            anchorText: <code>{comment.anchorText}</code>,
          })}
        </p>
      )}
      {comment.carriedTo && (
        <p className="muted small">
          <Link href={runPath(comment.carriedTo ?? '', 'changes')}>{t('Moved to a later run')}</Link>
        </p>
      )}
      {(actions.length > 0 || canToggleBlocking) && (
        <div className="comment-chip-actions">
          {canToggleBlocking && (
            <button
              type="button"
              className="btn btn-sm btn-ghost"
              disabled={busy}
              onClick={() => onToggleBlocking?.(comment.id, isBlocking ? 'important' : 'blocking')}
            >
              {isBlocking ? t('Not blocking') : t('Make blocking')}
            </button>
          )}
          {actions.includes('verify') && (
            <button type="button" className="btn btn-sm" disabled={busy} onClick={() => onVerify(comment.id)}>
              {t('Mark resolved')}
            </button>
          )}
          {actions.includes('notDone') && (
            <button
              type="button"
              className="btn btn-sm"
              disabled={busy}
              onClick={() => onNotDone(comment.id)}
            >
              {t('Not done')}
            </button>
          )}
          {actions.includes('resolve') && (
            <button
              type="button"
              className="btn btn-sm"
              disabled={busy}
              onClick={() => onResolve(comment.id)}
            >
              {t('Mark resolved')}
            </button>
          )}
          {actions.includes('delete') && (
            <button
              type="button"
              className="btn btn-sm btn-ghost"
              disabled={busy}
              onClick={() => onDelete(comment.id)}
            >
              {t('Delete')}
            </button>
          )}
        </div>
      )}
    </div>
  );
}
