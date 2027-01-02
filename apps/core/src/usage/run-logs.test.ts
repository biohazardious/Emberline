import { appendFileSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { expect, it } from 'vitest';
import { rmTemp } from '../test-rm.js';
import type { Turn } from './claude-usage.js';
import { RunLogs } from './run-logs.js';

it('adds only the new turns to a figure, and counts anew when the log is another one', async () => {
  const home = mkdtempSync(path.join(tmpdir(), 'run-logs-'));
  const logs = new RunLogs(home);
  try {
    const folder = path.join(home, '.claude/projects/p');
    mkdirSync(folder, { recursive: true });
    const file = path.join(folder, 'a.jsonl');
    const answer = (id: string, output_tokens: number) =>
      `${JSON.stringify({
        type: 'assistant',
        timestamp: new Date().toISOString(),
        message: { id, model: 'm', usage: { input_tokens: 0, output_tokens } },
      })}\n`;
    writeFileSync(file, answer('one', 1) + answer('two', 10));
    const run = {
      id: 'r',
      agent: 'claude',
      model: 'opus',
      worktreePath: '/w',
      transcriptPath: file,
      createdAt: new Date(Date.now() - 1000),
      endedAt: null,
    };
    let steps = 0;
    const make = () => {
      const figure = { sum: 0, add: (t: Turn) => count(t, 1), take: (t: Turn) => count(t, -1) };
      const count = (turn: Turn, sign: number) => {
        steps += 1;
        figure.sum += sign * turn.tokens.output;
      };
      return figure;
    };
    const sum = async () => (await logs.figure(run, 'output', make))?.sum;
    expect(await sum()).toBe(11);
    expect(steps).toBe(2);
    // The second message goes on, and a third comes.
    appendFileSync(file, answer('two', 20) + answer('three', 100));
    expect(await sum()).toBe(121);
    expect(steps).toBe(5);
    writeFileSync(file, answer('other', 7));
    expect(await sum()).toBe(7);
  } finally {
    logs.clear();
    await rmTemp(home);
  }
});
