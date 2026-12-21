import { describe, expect, it } from 'vitest';
import { clearSlotIfOwner, presentRunId, type PresenceSource } from './presenceSlots';

describe('presence slots', () => {
  it('reports by priority', () => {
    const slots = new Map<PresenceSource, string>([
      ['watch', 'w'],
      ['home', 'h'],
    ]);
    expect(presentRunId(slots)).toBe('h');
    slots.set('inspector', 'x');
    expect(presentRunId(slots)).toBe('x');
    expect(presentRunId(new Map())).toBeNull();
  });
  it('clears only for the owner', () => {
    const slots = new Map<PresenceSource, string>([['home', 'b']]);
    expect(clearSlotIfOwner(slots, 'a', 'home')).toBe(false);
    expect(slots.get('home')).toBe('b');
    expect(clearSlotIfOwner(slots, 'b', 'home')).toBe(true);
    expect(slots.has('home')).toBe(false);
  });
});
