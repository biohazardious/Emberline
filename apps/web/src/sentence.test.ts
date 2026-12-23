import { describe, expect, it } from 'vitest';
import { asSentence } from './sentence';

describe('asSentence', () => {
  it('capitalises and ends with one stop', () => {
    expect(asSentence('the forge did not answer within 30 seconds')).toBe(
      'The forge did not answer within 30 seconds.',
    );
    expect(asSentence('Already fine.')).toBe('Already fine.');
    expect(asSentence('could not compare?')).toBe('Could not compare?');
    expect(asSentence('  ')).toBe('');
  });

  it('writes a branch, a host or a path it opens with as it is', () => {
    expect(asSentence('main moved on', 'main')).toBe('main moved on.');
    expect(asSentence('main ilerledi', 'main')).toBe('main ilerledi.');
    expect(asSentence('mainly the same', 'main')).toBe('Mainly the same.');
    expect(asSentence('the merge into main failed', 'main')).toBe('The merge into main failed.');
    expect(asSentence('feature/login moved on')).toBe('feature/login moved on.');
    expect(asSentence('github.com stopped answering.')).toBe('github.com stopped answering.');
  });
});
