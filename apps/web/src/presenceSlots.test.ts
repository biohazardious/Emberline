import { describe, expect, it } from 'vitest';
import { clearSlotIfOwner, presentRunId, type PresenceSource } from './presenceSlots';

describe('presence slots', () => {
  it('reports by priority', () => {
    const slots = new Map<PresenceSource, string>([['watch', 'w']]);
    expect(presentRunId(slots)).toBe('w');
    slots.set('run', 'x');
    expect(presentRunId(slots)).toBe('x');
    expect(presentRunId(new Map())).toBeNull();
  });
  it('clears only for the owner', () => {
    const slots = new Map<PresenceSource, string>([['run', 'b']]);
    expect(clearSlotIfOwner(slots, 'a', 'run')).toBe(false);
    expect(slots.get('run')).toBe('b');
    expect(clearSlotIfOwner(slots, 'b', 'run')).toBe(true);
    expect(slots.has('run')).toBe(false);
  });
});
