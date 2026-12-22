import type { ReviewComment } from '@emberline/protocol';
import { Link } from 'wouter';
import { commentActions, commentBadges, commentLocation } from '../../reviewComments';
import { runPath } from '../../projectPaths';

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
        <span>{badges.intent}</span>
        {comment.status === 'sent' && <span>Sent to the agent</span>}
        {comment.status === 'addressed' && <span>The agent says it is done</span>}
        {comment.outdated && <span>The line has changed since</span>}
      </div>
      <p className="comment-chip-body">{comment.body}</p>
      {comment.outdated && comment.anchorText && (
        <p className="muted">
          Was at line {comment.line}: <code>{comment.anchorText}</code>
        </p>
      )}
      {comment.carriedTo && (
        <p className="muted small">
          <Link href={runPath(comment.carriedTo ?? '', 'changes')}>Moved to a later run</Link>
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
              {isBlocking ? 'Not blocking' : 'Make blocking'}
            </button>
          )}
          {actions.includes('verify') && (
            <button
              type="button"
              className="btn btn-sm btn-primary"
              disabled={busy}
              onClick={() => onVerify(comment.id)}
            >
              Verify
            </button>
          )}
          {actions.includes('notDone') && (
            <button
              type="button"
              className="btn btn-sm"
              disabled={busy}
              onClick={() => onNotDone(comment.id)}
            >
              Not done
            </button>
          )}
          {actions.includes('resolve') && (
            <button
              type="button"
              className="btn btn-sm"
              disabled={busy}
              onClick={() => onResolve(comment.id)}
            >
              Mark resolved
            </button>
          )}
          {actions.includes('delete') && (
            <button
              type="button"
              className="btn btn-sm btn-ghost"
              disabled={busy}
              onClick={() => onDelete(comment.id)}
            >
              Delete
            </button>
          )}
        </div>
      )}
    </div>
  );
}
