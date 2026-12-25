/** The lines of a file's changes, for a view that lists them without an editor. */
import type { ReviewComment, RunFileDiff } from '@emberline/protocol';

export interface DiffLine {
  kind: 'context' | 'added' | 'deleted';
  /** Where it is in the old and in the new version. */
  original: number | null;
  modified: number | null;
  text: string;
}
/** Lines that stand together; `from` is its first line in the new version. */
export interface DiffHunk {
  from: number;
  lines: DiffLine[];
}

const whole = (text: string, kind: 'added' | 'deleted'): DiffHunk[] => {
  if (!text) return [];
  const lines = (text.endsWith('\n') ? text.slice(0, -1) : text).split('\n');
  return [
    {
      from: 1,
      lines: lines.map((line, i) => ({
        kind,
        original: kind === 'deleted' ? i + 1 : null,
        modified: kind === 'added' ? i + 1 : null,
        text: line,
      })),
    },
  ];
};

/** The hunks of git's patch. A file git does not track yet has no patch: all of it is new. */
export function diffHunks({
  patch,
  original,
  modified,
}: Pick<RunFileDiff, 'patch' | 'original' | 'modified'>): DiffHunk[] {
  const hunks: DiffHunk[] = [];
  let before = 0;
  let after = 0;
  let left = { before: 0, after: 0 };
  for (const line of patch.split('\n')) {
    const head = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/.exec(line);
    if (head) {
      before = Number(head[1]);
      after = Number(head[3]);
      left = { before: Number(head[2] ?? 1), after: Number(head[4] ?? 1) };
      hunks.push({ from: after, lines: [] });
      continue;
    }
    // Between two hunks, and before the first, are git's own lines.
    const lines = left.before > 0 || left.after > 0 ? hunks.at(-1)?.lines : undefined;
    if (!lines) continue;
    const text = line.slice(1);
    if (line.startsWith('+')) {
      lines.push({ kind: 'added', original: null, modified: after++, text });
      left.after--;
    } else if (line.startsWith('-')) {
      lines.push({ kind: 'deleted', original: before++, modified: null, text });
      left.before--;
    } else if (line.startsWith(' ')) {
      lines.push({ kind: 'context', original: before++, modified: after++, text });
      left.before--;
      left.after--;
    }
  }
  if (hunks.length > 0) return hunks;
  if (!original) return whole(modified, 'added');
  return modified ? [] : whole(original, 'deleted');
}

/** The first `max` lines of the hunks. */
export function firstLines(hunks: readonly DiffHunk[], max: number): DiffHunk[] {
  const shown: DiffHunk[] = [];
  let room = max;
  for (const hunk of hunks) {
    if (room <= 0) break;
    shown.push({ ...hunk, lines: hunk.lines.slice(0, room) });
    room -= hunk.lines.length;
  }
  return shown;
}

export type LinePlace = { line: number; side: 'modified' | 'original' };

/** Where a comment on this line belongs: a deleted line is only in the old version. */
export const placeOf = (line: DiffLine): LinePlace =>
  line.modified === null
    ? { line: line.original!, side: 'original' }
    : { line: line.modified, side: 'modified' };

export const isAt = (line: DiffLine, { side, line: at }: LinePlace): boolean => line[side] === at;

/** Where a comment stands now; null when it is about the file, or its line is gone. */
export const commentPlace = (c: ReviewComment): LinePlace | null =>
  c.currentLine === null ? null : { line: c.currentLine, side: c.side };
