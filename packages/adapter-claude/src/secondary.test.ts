import { describe, expect, it } from 'vitest';
import { buildSecondaryCliLaunchSpec } from './secondary.js';

const base = { runId: 'r1234567', hookToken: 't', coreUrl: 'http://core:7420', prompt: 'do it' };
const script = (spec: { args: string[] }) => spec.args[1] ?? '';

describe('secondary CLIs are launched with their own model id', () => {
  it("Antigravity gets agy's id; without one, agy's own default (no invented --model argon)", () => {
    const spec = buildSecondaryCliLaunchSpec({
      ...base,
      agent: 'antigravity',
      model: 'gemini-4-argon-high',
    });
    expect(script(spec)).toContain('agy --model gemini-4-argon-high -p "$EMBERLINE_PROMPT"');
    const unresolved = script(buildSecondaryCliLaunchSpec({ ...base, agent: 'antigravity' }));
    expect(unresolved).toContain('agy -p "$EMBERLINE_PROMPT"');
    expect(unresolved).not.toContain('--model argon');
  });

  it('Copilot gains --model', () => {
    const spec = buildSecondaryCliLaunchSpec({
      ...base,
      agent: 'copilot',
      model: 'gpt-5.4',
      permissionMode: 'auto',
    });
    expect(script(spec)).toContain(
      'copilot --allow-all --no-ask-user --model gpt-5.4 -p "$EMBERLINE_PROMPT"',
    );
    expect(script(buildSecondaryCliLaunchSpec({ ...base, agent: 'copilot' }))).not.toContain(
      'copilot --model',
    );
  });

  it.each([
    ['antigravity', 'Antigravity'],
    ['copilot', 'Copilot'],
  ] as const)('%s that is not installed says so; no Claude stands in for it', (agent, name) => {
    const text = script(buildSecondaryCliLaunchSpec({ ...base, agent }));
    expect(text).toContain(`${name} is not installed`);
    expect(text).not.toMatch(/\bclaude\b/);
  });
});
