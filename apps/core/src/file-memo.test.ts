import { mkdtempSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { fileMemo } from './file-memo.js';

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(path.join(tmpdir(), 'memo-'));
  // The file's change time is the real clock's.
  vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 60_000);
});
afterEach(() => {
  vi.restoreAllMocks();
  rmSync(dir, { recursive: true, force: true });
});

it('reads a file again only when it changed, and forgets one that is gone', () => {
  const file = path.join(dir, 'a');
  const read = vi.fn((text: string) => text.toUpperCase());
  const upper = fileMemo(read, 'none');
  expect(upper(file)).toBe('none');
  writeFileSync(file, 'one');
  expect([upper(file), upper(file)]).toEqual(['ONE', 'ONE']);
  expect(read).toHaveBeenCalledTimes(1);
  // The same length and the same time of change as it says, but another file.
  const { atime, mtime } = { atime: new Date(1_000), mtime: new Date(1_000) };
  utimesSync(file, atime, mtime);
  writeFileSync(file, 'two');
  utimesSync(file, atime, mtime);
  expect(upper(file)).toBe('TWO');
  rmSync(file);
  expect(upper(file)).toBe('none');
});

it('does not remember a file that was written just now', () => {
  vi.restoreAllMocks();
  const file = path.join(dir, 'a');
  writeFileSync(file, 'one');
  const read = vi.fn((text: string) => text);
  const of = fileMemo(read, '');
  of(file);
  of(file);
  expect(read).toHaveBeenCalledTimes(2);
});
