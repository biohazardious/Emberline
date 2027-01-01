import type { ReviewComment, RunFileDiff } from '@emberline/protocol';
import { MessageSquarePlus } from 'lucide-react';
import { type ReactNode, useState } from 'react';
import { detectLanguage } from '../../diffLanguage';
import type { CommentDraft } from '../../reviewDrafts';
import { ViewErrorBanner } from '../ErrorBoundary';
import { MonacoDiff } from '../MonacoDiff';
import { CommentComposer } from './CommentComposer';
import { DrawingDiff, DrawingSwitch, isDrawing, PictureDiff } from './PictureDiff';
import { t } from '../../i18n';

const NO_COMMENTS: ReviewComment[] = [];
const noop = () => undefined;
type Line = { line: number; side: 'modified' | 'original' };

interface Props {
  runId: string;
  selectedFile: string | null;
  activeFileDiff: RunFileDiff | null;
  loadingFile: boolean;
  /** Why the file's changes could not be read. */
  fileError: string | null;
  onRetryFile: () => Promise<void>;
  renderSideBySide: boolean;
  draft: Line | 'file' | null;
  onDraftChange: (next: Line | 'file' | null) => void;
  commentBusy: boolean;
  /** Why the comment being written was not saved. */
  addError?: string;
  onAddComment: (input: CommentDraft) => void;
  fileComments: ReviewComment[];
  fileChips: ReviewComment[];
  renderChip: (c: ReviewComment) => ReactNode;
  onFocusComment: (id: string) => void;
  onActiveLineChange: (target: Line | null) => void;
  revealTarget: (Line & { nonce: number }) | null;
}

export function ReviewDiffPane({
  runId,
  selectedFile,
  activeFileDiff,
  loadingFile,
  fileError,
  onRetryFile,
  renderSideBySide,
  draft,
  onDraftChange,
  commentBusy,
  addError,
  onAddComment,
  fileComments,
  fileChips,
  renderChip,
  onFocusComment,
  onActiveLineChange,
  revealTarget,
}: Props) {
  // One Monaco diff editor lives for the whole pane: a file switch swaps its models (pooled in
  // MonacoDiff) instead of rebuilding it. While the next diff loads, or while the selected file is
  // binary, the editor keeps the last text diff it showed, covered or hidden.
  const [lines, setLines] = useState(false);
  const drawing = activeFileDiff && !activeFileDiff.binary && isDrawing(activeFileDiff.path);
  const textDiff = selectedFile && activeFileDiff && !activeFileDiff.binary ? activeFileDiff : null;
  const [editorDiff, setEditorDiff] = useState<RunFileDiff | null>(textDiff);
  if (textDiff && textDiff !== editorDiff) setEditorDiff(textDiff);
  else if (!selectedFile && editorDiff) setEditorDiff(null);
  const showsSelected = editorDiff !== null && editorDiff === textDiff;

  if (!selectedFile)
    return <p className="diff-pane changes-none muted">{t('Pick a file to see its changes.')}</p>;
  return (
    <div className="diff-pane">
      <div className="diff-head">
        <code data-testid="active-diff-path">{selectedFile}</code>
        {drawing && <DrawingSwitch lines={lines} onChange={setLines} />}
        <button
          type="button"
          className="btn btn-sm btn-ghost"
          onClick={() => onDraftChange('file')}
          disabled={draft === 'file'}
        >
          <MessageSquarePlus className="icon" aria-hidden /> {t('Comment on file')}
        </button>
      </div>
      {draft && (
        <CommentComposer
          key={`${selectedFile}:${JSON.stringify(draft)}`}
          runId={runId}
          place={{ filePath: selectedFile, target: draft }}
          busy={commentBusy}
          error={addError}
          onSubmit={onAddComment}
          onClose={() => onDraftChange(null)}
        />
      )}
      {fileChips.length > 0 && <div className="diff-comments">{fileChips.map(renderChip)}</div>}
      {activeFileDiff?.cut && (
        <p className="banner banner-warn" role="status">
          {t(
            'This file is too large to show in full. What you see is only its beginning, so more may have changed.',
          )}
        </p>
      )}
      {editorDiff && (
        <MonacoDiff
          filePath={editorDiff.path}
          language={detectLanguage(editorDiff.path)}
          original={editorDiff.original}
          modified={editorDiff.modified}
          patch={editorDiff.patch}
          // A new or a deleted file has nothing to stand beside.
          renderSideBySide={renderSideBySide && !!editorDiff.original && !!editorDiff.modified}
          comments={showsSelected ? fileComments : NO_COMMENTS}
          onLineClick={
            showsSelected
              ? (line, side) => {
                  onActiveLineChange({ line, side });
                  onDraftChange({ line, side });
                }
              : noop
          }
          onFocusComment={showsSelected ? onFocusComment : noop}
          onActiveLineChange={showsSelected ? onActiveLineChange : undefined}
          revealTarget={showsSelected ? revealTarget : null}
          pending={!showsSelected && loadingFile}
          hidden={(!showsSelected && !loadingFile) || Boolean(drawing && !lines)}
        />
      )}
      {drawing && !lines && <DrawingDiff {...activeFileDiff} />}
      {activeFileDiff?.picture ? (
        <PictureDiff path={activeFileDiff.path} picture={activeFileDiff.picture} />
      ) : activeFileDiff?.binary ? (
        <p className="changes-none muted">
          {t('This is not a text file, so there are no lines to compare.')}
        </p>
      ) : activeFileDiff ? null : loadingFile ? (
        !editorDiff && <p className="changes-none muted">{t('Loading the file…')}</p>
      ) : (
        <ViewErrorBanner
          label={t("This file's changes could not be loaded")}
          error={fileError}
          onRetry={onRetryFile}
        />
      )}
    </div>
  );
}
