import { describe, expect, it } from 'vitest';
import { runBrowserMode, type RunToolEvent } from './browser-agents.js';

const NOW = 1_000_000;
const event = (toolName: string, secondsAgo: number, type = 'PostToolUse'): RunToolEvent => ({
  type,
  toolName,
  detail: '',
  at: NOW - secondsAgo * 1000,
});
const CLICK = 'mcp__playwright__browser_click';
const run = { hasTools: true, ended: false, working: true, steps: 3 };

describe('runBrowserMode', () => {
  it.each([
    ['using', [event(CLICK, 3)]],
    // A step that waits for the page may take long.
    ['using', [event(CLICK, 90, 'PreToolUse')]],
    ['using', [event('Read', 1), event(CLICK, 5)]],
    ['thinking', [event(CLICK, 200)]],
    ['elsewhere', [event('Bash', 1, 'PreToolUse'), event(CLICK, 40)]],
    ['preparing', [event('mcp__emberline__preview', 50, 'PreToolUse')]],
  ] as const)('%s', (mode, events) => {
    expect(runBrowserMode(run, events, NOW)).toBe(mode);
  });

  it('tells a run that will not come to the browser from one on its way', () => {
    const none = { ...run, steps: 0 };
    expect(runBrowserMode(none, [event('Read', 1)], NOW)).toBe('not_opened');
    expect(runBrowserMode({ ...none, hasTools: false }, [event('Read', 1)], NOW)).toBe('no_tools');
    expect(runBrowserMode({ ...none, working: false }, [], NOW)).toBe('waiting');
    expect(runBrowserMode({ ...none, ended: true }, [], NOW)).toBe('never_used');
    expect(runBrowserMode({ ...run, ended: true }, [], NOW)).toBe('finished');
  });
});
