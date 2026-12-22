import type { ReviewCommentIntent, ReviewCommentPriority } from '@emberline/protocol';

/** Where a comment being written belongs. */
export interface DraftPlace {
  filePath: string;
  target: { line: number; side: 'modified' | 'original' } | 'file';
}
export interface CommentDraft {
  body: string;
  intent: ReviewCommentIntent;
  priority: ReviewCommentPriority;
}
interface StoredDraft extends CommentDraft {
  place: DraftPlace;
  savedAt: number;
}
interface RunDrafts {
  comments: StoredDraft[];
  note: string;
  savedAt: number;
}

const PREFIX = 'emberline:review-draft:';
const MAX_AGE_MS = 14 * 24 * 3_600_000;

const store = (): Storage | undefined => {
  try {
    return globalThis.localStorage;
  } catch {
    return undefined;
  }
};

function read(runId: string, now = Date.now()): RunDrafts {
  const empty: RunDrafts = { comments: [], note: '', savedAt: now };
  try {
    const value = JSON.parse(store()?.getItem(PREFIX + runId) ?? 'null') as Partial<RunDrafts> | null;
    if (!value || !Array.isArray(value.comments) || now - (value.savedAt ?? 0) > MAX_AGE_MS) return empty;
    return { ...empty, ...value };
  } catch {
    return empty;
  }
}

function write(runId: string, drafts: RunDrafts, now = Date.now()): void {
  try {
    if (drafts.comments.length === 0 && !drafts.note.trim()) store()?.removeItem(PREFIX + runId);
    else store()?.setItem(PREFIX + runId, JSON.stringify({ ...drafts, savedAt: now }));
  } catch {
    // the draft is a convenience
  }
}

const same = (a: DraftPlace, b: DraftPlace): boolean =>
  a.filePath === b.filePath && JSON.stringify(a.target) === JSON.stringify(b.target);

/** The unsent comment of a place, if one was begun there. */
export function loadCommentDraft(runId: string, place: DraftPlace): CommentDraft | null {
  return read(runId).comments.find((c) => same(c.place, place)) ?? null;
}

/** Keeps what is being written across reloads; an empty text forgets it. */
export function saveCommentDraft(runId: string, place: DraftPlace, draft: CommentDraft | null): void {
  const drafts = read(runId);
  const comments = drafts.comments.filter((c) => !same(c.place, place));
  if (draft?.body.trim()) comments.push({ ...draft, place, savedAt: Date.now() });
  write(runId, { ...drafts, comments });
}

/** The comment last worked on, to open again after a reload. */
export function lastDraftPlace(runId: string): DraftPlace | null {
  return read(runId).comments.at(-1)?.place ?? null;
}

export const loadNoteDraft = (runId: string): string => read(runId).note;
export const saveNoteDraft = (runId: string, note: string): void => write(runId, { ...read(runId), note });

/** The place of the comment begun in a file, to show it again with the file. */
export const draftPlaceIn = (runId: string, filePath: string): DraftPlace | null =>
  read(runId).comments.findLast((c) => c.place.filePath === filePath)?.place ?? null;
