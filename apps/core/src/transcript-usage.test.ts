import { appendFileSync, mkdirSync, mkdtempSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { isAcceptableTranscriptPath, readTranscriptUsage } from './runs/transcript-usage.js';
import { rmTemp } from './test-rm.js';

let dir: string;
let root: string;
const line = (input: number, output: number) =>
  `${JSON.stringify({ message: { usage: { input_tokens: input, output_tokens: output, cache_read_input_tokens: 1 } } })}\n`;

beforeEach(() => {
  dir = mkdtempSync(path.join(tmpdir(), 'transcripts-'));
  root = path.join(dir, 'projects');
  mkdirSync(path.join(root, 'proj'), { recursive: true });
});
afterEach(() => rmTemp(dir));

describe('transcript usage', () => {
  it('only accepts .jsonl files under the transcripts root (S9)', () => {
    expect(isAcceptableTranscriptPath(`${root}/proj/a.jsonl`, root)).toBe(true);
    for (const bad of [
      '/dev/zero',
      `${root}/../secret.jsonl`,
      `${root}/proj/a.txt`,
      'relative/a.jsonl',
      `${root}x/a.jsonl`,
    ]) {
      expect(isAcceptableTranscriptPath(bad, root)).toBe(false);
    }
  });

  it('refuses a symlink that leads outside the root', () => {
    const outside = path.join(dir, 'outside.jsonl');
    writeFileSync(outside, line(5, 5));
    const link = path.join(root, 'proj', 'link.jsonl');
    symlinkSync(outside, link);
    expect(readTranscriptUsage(link, root)).toBeNull();
  });

  it('sums usage and reads only what was appended since the last call (B15)', () => {
    const file = path.join(root, 'proj', 'run.jsonl');
    writeFileSync(file, line(10, 2) + '{"type":"text"}\n');
    expect(readTranscriptUsage(file, root)).toEqual({ inputTokens: 10, outputTokens: 2, cachedTokens: 1 });
    // A half-written line is held back until it is complete.
    appendFileSync(file, line(5, 1).slice(0, 20));
    expect(readTranscriptUsage(file, root)).toEqual({ inputTokens: 10, outputTokens: 2, cachedTokens: 1 });
    appendFileSync(file, line(5, 1).slice(20));
    expect(readTranscriptUsage(file, root)).toEqual({ inputTokens: 15, outputTokens: 3, cachedTokens: 2 });
  });

  it('counts a message once that Claude logged on several lines, also across two reads', () => {
    const file = path.join(root, 'proj', 'blocks.jsonl');
    const block = (id: string, output: number) =>
      `${JSON.stringify({ message: { id, usage: { input_tokens: 10, output_tokens: output, cache_read_input_tokens: 100 } } })}\n`;
    writeFileSync(file, block('m1', 1) + block('m1', 1));
    expect(readTranscriptUsage(file, root)).toEqual({ inputTokens: 10, outputTokens: 1, cachedTokens: 100 });
    appendFileSync(file, block('m1', 7) + block('m2', 2));
    expect(readTranscriptUsage(file, root)).toEqual({ inputTokens: 20, outputTokens: 9, cachedTokens: 200 });
  });
});
