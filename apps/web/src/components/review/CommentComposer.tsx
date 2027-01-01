import type { ReviewCommentPriority } from '@emberline/protocol';
import { type KeyboardEvent, useEffect, useRef, useState } from 'react';
import { PRIORITY_OPTIONS } from '../../reviewComments';
import { type CommentDraft, type DraftPlace, loadCommentDraft, saveCommentDraft } from '../../reviewDrafts';
import { Select } from '../ui/Select';
import { t } from '../../i18n';

interface Props {
  runId: string;
  place: DraftPlace;
  busy?: boolean;
  /** Why it could not be saved. */
  error?: string;
  onSubmit: (draft: CommentDraft) => void;
  /** Closes it; what is written stays a draft unless it was discarded. */
  onClose: () => void;
}

const EMPTY: CommentDraft = { body: '', priority: 'important' };

/** Writes a comment on a line or a file. What is typed is kept as a draft until it is added. */
export function CommentComposer({ runId, place, busy, error, onSubmit, onClose }: Props) {
  const [draft, setDraftState] = useState<CommentDraft>(() => loadCommentDraft(runId, place) ?? EMPTY);
  const areaRef = useRef<HTMLTextAreaElement>(null);
  useEffect(() => areaRef.current?.focus(), []);

  const setDraft = (patch: Partial<CommentDraft>) => {
    const next = { ...draft, ...patch };
    setDraftState(next);
    saveCommentDraft(runId, place, next);
  };
  const written = draft.body.trim().length > 0;
  const submit = () => {
    if (written && !busy) onSubmit({ body: draft.body.trim(), priority: draft.priority });
  };
  const onKeyDown = (e: KeyboardEvent<HTMLFormElement>) => {
    if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
      e.preventDefault();
      submit();
    } else if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      onClose();
    }
  };
  const where =
    place.target === 'file'
      ? t('the whole file')
      : place.target.side === 'original'
        ? t('line {line} of the old version', { line: place.target.line })
        : t('line {line}', { line: place.target.line });

  return (
    <form
      className="comment-composer"
      aria-label={t('Comment on {where}', { where })}
      onKeyDown={onKeyDown}
      onSubmit={(e) => {
        e.preventDefault();
        submit();
      }}
    >
      <label htmlFor="comment-body">{t('Comment on {where}', { where })}</label>
      <textarea
        id="comment-body"
        ref={areaRef}
        className="input"
        rows={3}
        value={draft.body}
        maxLength={10_000}
        placeholder={t('What should the agent change?')}
        onChange={(e) => setDraft({ body: e.target.value })}
      />
      {error && (
        <p className="form-error" role="alert">
          {error}
        </p>
      )}
      <div className="comment-composer-controls">
        <Select
          className="input"
          aria-label={t('Priority')}
          value={draft.priority}
          onChange={(chosen) => setDraft({ priority: chosen as ReviewCommentPriority })}
        >
          {PRIORITY_OPTIONS.map((o) => (
            <option key={o.value} value={o.value}>
              {o.label}
            </option>
          ))}
        </Select>
        <button type="submit" className="btn btn-sm btn-primary" disabled={!written || busy}>
          {t('Add comment')}
        </button>
        <button
          type="button"
          className="btn btn-sm btn-ghost"
          onClick={() => {
            saveCommentDraft(runId, place, null);
            onClose();
          }}
        >
          {written ? t('Discard') : t('Cancel')}
        </button>
      </div>
    </form>
  );
}
