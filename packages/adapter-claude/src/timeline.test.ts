import { TIMELINE_LIMITS } from '@emberline/adapter-sdk';
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { claudeTimeline } from './timeline.js';

/** The entries a real log holds, with invented contents. */
const session = readFileSync(new URL('./fixtures/session.jsonl', import.meta.url), 'utf8').split('\n');

const read = (lines: string[], clean?: (text: string) => string) => {
  const reader = claudeTimeline.createReader({ clean });
  for (const line of lines) reader.push(line);
  return reader;
};
const entry = (type: string, content: unknown, extra: object = {}) =>
  JSON.stringify({ type, timestamp: '2026-12-01T10:00:00Z', message: { role: type, content, ...extra } });

describe("Claude Code's session log as turns", () => {
  it('reads a recorded session: prompts, steps, results, answers', () => {
    const { turns } = read(session);
    expect(turns.map((t) => t.prompt)).toEqual(['Add a discount to the cart', 'Now round it', 'Round down']);
    const [first, second, third] = turns;
    expect(first?.steps.map((s) => [s.kind, s.text.split('/').at(-1), s.state, s.check])).toEqual([
      ['note', "I'll read the cart first.", 'ok', null],
      ['read', 'cart.ts', 'ok', null],
      ['edit', 'cart.ts', 'ok', null],
      ['command', 'pnpm test', 'failed', 'test'],
      ['tool', 'emberline ticket complete', 'ok', null],
    ]);
    expect(first?.steps[3]?.output).toMatch(/^FAIL cart\.test\.ts\n[\s\S]*got 100$/);
    expect(first?.steps[1]?.output).toBeNull();
    expect(first?.answer).toBe('Done. The cart has a **discount**.');
    expect(first?.files).toEqual(['/workspaces/shop/.worktrees/r1/src/cart.ts']);
    expect(first?.endedAt).not.toBeNull();
    // Interrupted while it asked.
    expect(second?.steps).toMatchObject([{ text: 'Asked: Round up or down?', state: 'stopped' }]);
    expect(third).toMatchObject({ answer: null, error: 'API Error: 529 overloaded' });
    expect(JSON.stringify(turns)).not.toMatch(/private thoughts|subagent|Skill text|hidden|Role: Coder/);
  });

  it('keeps a finished plan as the plan, not as an edit and a tool', () => {
    const use = (id: string, name: string, input: object) =>
      entry('assistant', [{ type: 'tool_use', id, name, input }]);
    const plan = '# Plan\n\n1. Add the file';
    const waiting = [
      entry('user', 'Plan it'),
      use('1', 'Read', { file_path: '/w/a.md' }),
      use('2', 'Write', { file_path: '/home/node/.claude/plans/plan-it.md', content: plan }),
      use('3', 'ExitPlanMode', { plan }),
    ];
    expect(read(waiting).turns).toMatchObject([
      { plan, answer: null, endedAt: null, files: [], steps: [{ kind: 'read' }] },
    ]);
    // It stays while the agent carries it out.
    const accepted = [
      ...waiting,
      use('4', 'Write', { file_path: '/w/b.md', content: 'b' }),
      entry('assistant', [{ type: 'text', text: 'Done.' }], { stop_reason: 'end_turn' }),
    ];
    expect(read(accepted).turns).toMatchObject([{ plan, answer: 'Done.', files: ['/w/b.md'] }]);
  });

  it('leaves out what Claude Code writes by itself for a turn that was cut off', () => {
    const cut = [
      entry('user', 'Build it'),
      entry('assistant', [{ type: 'text', text: 'No response requested.' }], { model: '<synthetic>' }),
    ];
    expect(read(cut).turns).toMatchObject([{ prompt: 'Build it', answer: null }]);
  });

  it('gives the same turns when the log arrives in two parts', () => {
    const reader = claudeTimeline.createReader();
    for (const line of session.slice(0, 7)) reader.push(line);
    expect(reader.turns).toHaveLength(1);
    expect(reader.turns[0]?.endedAt).toBeNull();
    for (const line of session.slice(7)) reader.push(line);
    expect(reader.turns).toEqual(read(session).turns);
  });

  it('survives entries of any shape', () => {
    const odd = [
      'null',
      '[]',
      '"type":"user"',
      '{"type":"user"}',
      '{"type":"assistant","message":null}',
      '{"type":"assistant","message":{"content":[null,1,{"type":"tool_use"},{"type":"tool_use","id":"x","name":7,"input":3}]}}',
      '{"type":"user","timestamp":"never","message":{"content":[{"type":"tool_result","tool_use_id":{},"content":{}}]}}',
      '{"type":"attachment","attachment":{"type":"queued_command","prompt":5}}',
      entry('assistant', [{ type: 'tool_use', id: 'c', name: 'constructor', input: { command: {} } }]),
    ];
    expect(() => read(odd)).not.toThrow();
  });

  it('keeps every part within its limit and masks before it cuts', () => {
    const secret = 'S3CRET-VALUE';
    const clean = (text: string) => text.replaceAll(secret, '[secret]');
    const long = `${secret}${'x'.repeat(TIMELINE_LIMITS.output - 6)}`;
    const lines = [entry('user', 'x'.repeat(50_000))];
    for (let i = 0; i < 300; i++) {
      lines.push(
        entry('assistant', [{ type: 'tool_use', id: `t${i}`, name: 'Bash', input: { command: 'ls' } }]),
      );
      lines.push(entry('user', [{ type: 'tool_result', tool_use_id: `t${i}`, content: long }]));
    }
    const [turn] = read(lines, clean).turns;
    expect(turn?.prompt?.length).toBeLessThanOrEqual(TIMELINE_LIMITS.prompt + 1);
    expect(turn?.steps).toHaveLength(TIMELINE_LIMITS.steps);
    expect(turn?.stepsOmitted).toBe(100);
    expect(turn?.counts.command).toBe(300);
    // Cut first, the output would start inside the secret and no pattern would match the rest.
    expect(turn?.steps.at(-1)?.output).not.toContain('VALUE');
    const many = read(Array.from({ length: 60 }, (_, i) => entry('user', `prompt ${i}`)));
    expect(many.turns).toHaveLength(TIMELINE_LIMITS.turns);
    expect(many.turnsOmitted).toBe(10);
  });
});
