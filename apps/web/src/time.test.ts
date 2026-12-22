import { describe, expect, it } from 'vitest';
import { resetText } from './time';

describe('resetText', () => {
  const now = Date.parse('2026-12-22T12:00:00Z');

  it('counts down to a reset that is still to come', () => {
    expect(resetText('2026-12-22T14:30:00Z', now)).toBe('resets in 2h 30m');
  });

  it('does not count down to a reset that is over', () => {
    expect(resetText('2026-12-22T11:59:00Z', now)).toBe('has reset since');
    expect(resetText('2026-12-22T12:00:00Z', now)).toBe('has reset since');
  });
});
