import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const stream = path.resolve(import.meta.dirname, '../wrappers/agy-stream.mjs');
const read = (lines: string[]) =>
  spawnSync(process.execPath, [stream], { input: `${lines.join('\n')}\n`, encoding: 'utf8' })
    .stdout.trim()
    .split('\n');
const ended = (status: string) => JSON.stringify({ event: 'result', result: { status } });
// agy 1.6.2 with a model it no longer has.
const refused = [
  'error: invalid model selection (--model "gemini-3.8-flash-high" --effort ""): model gemini-3.8-flash-high is not recognized',
  'Available models:',
  '  Claude Opus 5.5 (High)',
];

describe('what agy prints', () => {
  it('ends with the reason when agy lists its models after it', () => {
    expect(read([...refused, ended('ERROR')]).at(-1)).toBe(refused[0]);
  });

  it('fails when agy gave up without an answer, which agy itself does not', () => {
    const status = (line: string) => spawnSync(process.execPath, [stream], { input: `${line}\n` }).status;
    expect(status('agy: no output produced — a tool required the "command" permission')).toBe(1);
    expect(status(ended('SUCCESS'))).toBe(0);
  });

  it('does not repeat an error the agent went on from', () => {
    const step = JSON.stringify({ event: 'step_update', step_update: { step_type: 'agent_response' } });
    expect(read([...refused, step, ended('ERROR')]).at(-1)).toContain('Turn ERROR');
    expect(read([...refused, ended('SUCCESS')]).at(-1)).toContain('Turn SUCCESS');
  });
});
