import { describe, expect, it } from 'vitest';
import { resetText, shortResetText } from './time';

describe('resetText', () => {
  const now = Date.parse('2026-12-22T12:00:00Z');

  it('counts down to a reset that is still to come', () => {
    expect(resetText('2026-12-22T14:30:00Z', now)).toBe('resets in 2h 30m');
  });

  it('does not count down to a reset that is over', () => {
    expect(resetText('2026-12-22T11:59:00Z', now)).toBe('has reset');
    expect(resetText('2026-12-22T12:00:00Z', now)).toBe('has reset');
  });

  it('leaves out the hours when it is days off and there is little room', () => {
    expect(shortResetText('2026-12-28T13:00:00Z', now)).toBe('resets in 6d');
    expect(shortResetText('2026-12-23T14:00:00Z', now)).toBe('resets in 26h');
    expect(shortResetText('2026-12-22T12:19:32Z', now)).toBe('resets in 19m');
    expect(shortResetText('2026-12-22T12:00:40Z', now)).toBe('resets in 40s');
  });
});
