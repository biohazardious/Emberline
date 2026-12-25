import { describe, expect, it } from 'vitest';
import { diffHunks, firstLines, isAt, placeOf } from './diffLines';

const patch = `diff --git a/a.sql b/a.sql
index 1..2 100644
--- a/a.sql
+++ b/a.sql
@@ -1,3 +1,3 @@
 one
--- an old remark
+++ a new one
 three
@@ -10 +10,2 @@ create
 ten
+eleven
\\ No newline at end of file
`;

describe('diffHunks', () => {
  it('numbers the lines of both versions, also those that look like a file header', () => {
    const hunks = diffHunks({ patch, original: 'x', modified: 'y' });
    expect(hunks.map((h) => [h.from, h.lines.length])).toEqual([
      [1, 4],
      [10, 2],
    ]);
    expect(hunks[0]!.lines).toEqual([
      { kind: 'context', original: 1, modified: 1, text: 'one' },
      { kind: 'deleted', original: 2, modified: null, text: '-- an old remark' },
      { kind: 'added', original: null, modified: 2, text: '++ a new one' },
      { kind: 'context', original: 3, modified: 3, text: 'three' },
    ]);
    const [, gone, added] = hunks[0]!.lines;
    expect(placeOf(gone!)).toEqual({ line: 2, side: 'original' });
    expect(placeOf(added!)).toEqual({ line: 2, side: 'modified' });
    expect(isAt(gone!, { line: 2, side: 'modified' })).toBe(false);
    expect(firstLines(hunks, 5).map((h) => h.lines.length)).toEqual([4, 1]);
  });

  it('shows a file git does not track yet, or one that is gone, as a whole', () => {
    expect(diffHunks({ patch: '', original: '', modified: 'a\n\nb\n' })[0]!.lines.map((l) => l.text)).toEqual(
      ['a', '', 'b'],
    );
    expect(diffHunks({ patch: '', original: 'a', modified: '' })[0]!.lines[0]!.kind).toBe('deleted');
    expect(diffHunks({ patch: '', original: 'a', modified: 'a' })).toEqual([]);
  });
});
