import { appendFileSync, mkdirSync, mkdtempSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { openDb } from './db/index.js';
import { projects, runs } from './db/schema.js';
import {
  isAcceptableTranscriptPath,
  readLastAssistantText,
  readTranscriptUsage,
  transcriptsRead,
  transcriptUsage,
} from './runs/transcript-usage.js';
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
  it('reads a long transcript in the background, and only what is new after a restart', async () => {
    const { db, close } = openDb(':memory:');
    const now = new Date();
    db.insert(projects).values({ id: 'p', name: 'P', slug: 'p', path: dir, createdAt: now }).run();
    const run = { projectId: 'p', agent: 'claude', worktreePath: dir, hookTokenHash: 'h' } as const;
    db.insert(runs)
      .values({ id: 'r', state: 'done', createdAt: now, stateChangedAt: now, ...run })
      .run();
    const keep = { db, runId: 'r', ended: true };
    const file = path.join(root, 'proj', 'long.jsonl');
    writeFileSync(file, line(1, 1).repeat(12_000));
    expect(transcriptUsage(file, root, keep)).toEqual({ usage: null, behind: true });
    await transcriptsRead();
    const usage = { inputTokens: 12_000, outputTokens: 12_000, cachedTokens: 12_000 };
    expect(transcriptUsage(file, root, keep)).toEqual({ usage, behind: false });

    // A process that starts anew remembers nothing; the figures are there at once all the same.
    vi.resetModules();
    const fresh = await import('./runs/transcript-usage.js');
    appendFileSync(file, line(5, 5));
    expect(fresh.transcriptUsage(file, root, keep)).toEqual({
      usage: { inputTokens: 12_005, outputTokens: 12_005, cachedTokens: 12_001 },
      behind: false,
    });
    close();
  });
});

describe('the last answer in a transcript', () => {
  const said = (text: string) =>
    `${JSON.stringify({ type: 'assistant', message: { content: [{ type: 'text', text }] } })}\n`;

  it('is found behind much else, and remembered while nothing newer was said', () => {
    const file = path.join(root, 'proj', 'said.jsonl');
    writeFileSync(file, said('first') + said('second ü') + line(1, 1).repeat(8_000));
    expect(readLastAssistantText(file, root)).toBe('second ü');
    appendFileSync(file, line(1, 1));
    expect(readLastAssistantText(file, root)).toBe('second ü');
    const half = said('third');
    appendFileSync(file, half.slice(0, 20));
    expect(readLastAssistantText(file, root)).toBe('second ü');
    appendFileSync(file, half.slice(20));
    expect(readLastAssistantText(file, root)).toBe('third');
  });
});
