import type { DiffFile, DiffScope, ReviewComment, RunFileDiff } from '@emberline/protocol';
import { useQuery } from '@tanstack/react-query';
import { MessageSquarePlus } from 'lucide-react';
import { Fragment, type MouseEvent, type ReactNode, useEffect, useMemo, useRef, useState } from 'react';
import { api, errorMessage } from '../../api';
import {
  commentPlace,
  type DiffLine,
  diffHunks,
  firstLines,
  isAt,
  type LinePlace,
  placeOf,
} from '../../diffLines';
import { t } from '../../i18n';
import type { CommentDraft } from '../../reviewDrafts';
import { commentChipId } from './CommentChip';
import { CommentComposer } from './CommentComposer';
import { DrawingDiff, DrawingSwitch, isDrawing, PictureDiff } from './PictureDiff';
import './phone-changes.css';

/** More lines than this wait for a tap, so that one generated file does not bury the others. */
const LINES_SHOWN = 300;
/** A file is loaded when it comes this near to the screen. */
const NEAR = '800px';

interface Shared {
  runId: string;
  scope: DiffScope;
  /** The place of the comment being written, in the selected file. */
  draft: LinePlace | 'file' | null;
  onCloseDraft: () => void;
  onPick: (path: string, target: LinePlace | 'file') => void;
  commentBusy: boolean;
  /** Why the comment being written was not saved. */
  addError?: string;
  onAddComment: (input: CommentDraft) => void;
  renderChip: (c: ReviewComment) => ReactNode;
  focusedId: string | null;
  onToggleViewed: (file: DiffFile, viewed: boolean) => void;
}

function Line({
  line,
  onPick,
  children,
}: {
  line: DiffLine;
  onPick: () => void;
  /** Its comments, and the one being written. */
  children: ReactNode;
}) {
  const place = placeOf(line);
  const tap = (e: MouseEvent) => {
    // Marking text to copy it is not a tap on the line.
    if (window.getSelection()?.toString() || (e.target as Element).closest('button')) return;
    onPick();
  };
  return (
    <>
      <div className="phone-line" data-kind={line.kind} onClick={tap}>
        <button
          type="button"
          aria-label={
            place.side === 'original'
              ? t('Comment on line {line} of the old version', { line: place.line })
              : t('Comment on line {line}', { line: place.line })
          }
          onClick={onPick}
        >
          {place.line}
        </button>
        <code>
          {line.kind !== 'context' && (
            <>
              <span className="sr-only">{line.kind === 'added' ? t('Added:') : t('Deleted:')} </span>
              <span className="phone-line-mark" aria-hidden="true">
                {line.kind === 'added' ? '+' : '−'}
              </span>
            </>
          )}
          {line.text || ' '}
        </code>
      </div>
      {children}
    </>
  );
}

function File({
  file,
  viewed,
  selected,
  jump,
  comments,
  runId,
  scope,
  draft,
  onCloseDraft,
  onPick,
  commentBusy,
  addError,
  onAddComment,
  renderChip,
  focusedId,
  onToggleViewed,
}: Shared & {
  file: DiffFile;
  viewed: boolean;
  selected: boolean;
  /** Changes when the reader is to be brought here. */
  jump: number | null;
  comments: readonly ReviewComment[];
}) {
  const section = useRef<HTMLElement>(null);
  const [near, setNear] = useState(false);
  const [open, setOpen] = useState(!viewed);
  const [all, setAll] = useState(false);
  const [asLines, setAsLines] = useState(false);
  const writing = selected ? draft : null;
  const { path } = file;

  useEffect(() => {
    if (near || !section.current) return;
    if (typeof IntersectionObserver === 'undefined') return setNear(true);
    const watch = new IntersectionObserver((seen) => seen.some((e) => e.isIntersecting) && setNear(true), {
      rootMargin: NEAR,
    });
    watch.observe(section.current);
    return () => watch.disconnect();
  }, [near]);

  const { data, error, isFetching, refetch } = useQuery({
    // The hash: a file that changed since is another one.
    queryKey: ['run-file-diff', runId, scope, path, file.hash],
    queryFn: () =>
      api<RunFileDiff>(
        `/api/runs/${runId}/diff/file?path=${encodeURIComponent(path)}&scope=${encodeURIComponent(scope)}`,
      ),
    enabled: open && (near || selected),
  });

  const hunks = useMemo(() => (data && !data.binary ? diffHunks(data) : []), [data]);
  const count = hunks.reduce((n, h) => n + h.lines.length, 0);
  const shown = useMemo(() => (all ? hunks : firstLines(hunks, LINES_SHOWN)), [all, hunks]);
  const drawing = data !== undefined && !data.binary && isDrawing(path);
  const linesShow = data !== undefined && !data.binary && (!drawing || asLines);

  // Under its line where that is on the screen, else above them all: no comment is ever out of sight.
  const under = useMemo(() => {
    const map = new Map<DiffLine, ReviewComment[]>();
    if (!linesShow) return map;
    for (const c of comments) {
      const place = commentPlace(c);
      const line = place && shown.flatMap((h) => h.lines).find((l) => isAt(l, place));
      if (line) map.set(line, [...(map.get(line) ?? []), c]);
    }
    return map;
  }, [comments, linesShow, shown]);
  const placed = new Set([...under.values()].flat().map((c) => c.id));
  const above = comments.filter((c) => !placed.has(c.id));

  const lineOfDraft =
    writing && writing !== 'file' && linesShow
      ? shown.flatMap((h) => h.lines).find((l) => isAt(l, writing))
      : undefined;
  const composer = writing && (
    <CommentComposer
      key={JSON.stringify(writing)}
      runId={runId}
      place={{ filePath: path, target: writing }}
      busy={commentBusy}
      error={addError}
      onSubmit={onAddComment}
      onClose={onCloseDraft}
    />
  );

  // A jump opens the file, and goes to the comment once its line is there.
  const jumped = useRef<number | null>(null);
  useEffect(() => {
    if (jump === null || jumped.current === jump) return;
    if (!open) return setOpen(true);
    const chip = focusedId ? document.getElementById(commentChipId(focusedId)) : null;
    const target = chip && section.current?.contains(chip) ? chip : section.current;
    target?.scrollIntoView({ block: target === chip ? 'center' : 'start' });
    if (data || error) jumped.current = jump;
  }, [jump, open, data, error, focusedId]);

  return (
    <section ref={section} className="phone-file" aria-label={path} data-file={path}>
      <header>
        <button type="button" className="phone-file-name" aria-expanded={open} onClick={() => setOpen(!open)}>
          <code>{path}</code>
          <span className="files-stats">
            <span className="diff-added">+{file.additions}</span>{' '}
            <span className="diff-deleted">−{file.deletions}</span>
          </span>
        </button>
        <label className="phone-file-viewed">
          <input
            type="checkbox"
            checked={viewed}
            onChange={(e) => {
              setOpen(!e.target.checked);
              onToggleViewed(file, e.target.checked);
            }}
          />
          {t('Viewed')}
        </label>
        <button
          type="button"
          className="icon-btn"
          aria-label={t('Comment on {path}', { path })}
          onClick={() => {
            setOpen(true);
            onPick(path, 'file');
          }}
        >
          <MessageSquarePlus className="icon" aria-hidden />
        </button>
      </header>
      {open && (
        <>
          {composer && !lineOfDraft && composer}
          {above.length > 0 && <div className="phone-comments">{above.map(renderChip)}</div>}
          {drawing && <DrawingSwitch lines={asLines} onChange={setAsLines} />}
          {drawing && !asLines && <DrawingDiff {...data} />}
          {data?.picture ? (
            <PictureDiff path={path} picture={data.picture} />
          ) : data?.binary ? (
            <p className="changes-none muted">
              {t('This is not a text file, so there are no lines to compare.')}
            </p>
          ) : null}
          {linesShow && count === 0 && <p className="changes-none muted">{t('No line changed.')}</p>}
          {linesShow &&
            shown.map((hunk, i) => (
              <div key={`${hunk.from}:${i}`} className="phone-hunk">
                {i > 0 && <p className="muted">{t('Line {line}', { line: hunk.from })}</p>}
                {hunk.lines.map((line, at) => {
                  const chips = under.get(line);
                  return (
                    <Line key={at} line={line} onPick={() => onPick(path, placeOf(line))}>
                      {(chips || line === lineOfDraft) && (
                        <Fragment>
                          {chips && <div className="phone-comments">{chips.map(renderChip)}</div>}
                          {line === lineOfDraft && composer}
                        </Fragment>
                      )}
                    </Line>
                  );
                })}
              </div>
            ))}
          {linesShow && !all && count > LINES_SHOWN && (
            <button type="button" className="btn btn-sm phone-more" onClick={() => setAll(true)}>
              {t('Show all {count} lines', { count })}
            </button>
          )}
          {!data &&
            (error && !isFetching ? (
              <p className="changes-none" role="alert">
                {errorMessage(error)}{' '}
                <button type="button" className="link-btn" onClick={() => void refetch()}>
                  {t('Try again')}
                </button>
              </p>
            ) : (
              <p className="changes-none muted">{t('Loading the file…')}</p>
            ))}
        </>
      )}
    </section>
  );
}

/** Every changed file under the other in one list to scroll, as a phone reads best. A tap on a line comments on it. */
export function PhoneChanges({
  files,
  comments,
  viewedByPath,
  selectedFile,
  jump,
  ...shared
}: Shared & {
  /** In the order of the file list. */
  files: readonly DiffFile[];
  /** Those that still matter, of every file. */
  comments: readonly ReviewComment[];
  viewedByPath: ReadonlyMap<string, string>;
  selectedFile: string | null;
  jump: { path: string; nonce: number } | null;
}) {
  return (
    <div className="phone-changes">
      <p className="muted small">{t('Tap a line to comment on it.')}</p>
      {files.map((file) => (
        <File
          key={`${shared.scope}:${file.path}`}
          file={file}
          viewed={viewedByPath.get(file.path) === file.hash}
          selected={file.path === selectedFile}
          jump={jump?.path === file.path ? jump.nonce : null}
          comments={comments.filter((c) => c.filePath === file.path)}
          {...shared}
        />
      ))}
    </div>
  );
}
