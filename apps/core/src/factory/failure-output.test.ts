import { describe, expect, it } from 'vitest';
import { failureExcerpt, failureLine } from './failure-output.js';

describe('failureLine', () => {
  it.each([
    [
      'node',
      '$ npm run test\n\n> app@1.0.0 test\n> node check.js\n\n/w/check.js:1\nTypeError: no total\n    at x (y.js:1)\nThe command exited with code 1.',
      'TypeError: no total',
    ],
    [
      'tsc',
      "src/a.ts(3,1): error TS2304: Cannot find name 'x'.\nFound 1 error.\nThe command exited with code 2.",
      "src/a.ts(3,1): error TS2304: Cannot find name 'x'.",
    ],
    [
      'gcc',
      'main.c: In function f:\nmain.c:3:1: error: expected ; before }\nmake: *** [all] Error 1',
      'main.c:3:1: error: expected ; before }',
    ],
    [
      'npm',
      'npm error code ELIFECYCLE\nThe tax is missing\nnpm error path /w\nThe command exited with code 1.',
      'The tax is missing',
    ],
    [
      'vitest',
      ' \u001b[31mFAIL\u001b[39m  a.test.ts > adds\nAssertionError: expected 1 to be 2\n0 errors',
      'AssertionError: expected 1 to be 2',
    ],
    ['only an exit code', 'The command exited with code 1.', 'The command exited with code 1.'],
  ])('%s', (_name, output, line) => {
    expect(failureLine(output)).toBe(line);
  });

  it('is null for no output', () => {
    expect(failureLine('\n \n')).toBeNull();
  });
});

describe('failureExcerpt', () => {
  it('keeps a short output as it is', () => {
    expect(failureExcerpt('a\nb', 10)).toBe('a\nb');
  });

  it('keeps an early error of a long output, and whole lines at its end', () => {
    const noise = Array.from({ length: 400 }, (_, i) => `compiled module number ${i}`).join('\n');
    const cut = failureExcerpt(
      `a.c:1:2: error: no such field\n${noise}\nThe command exited with code 1.`,
      1_000,
    );
    expect(cut.length).toBeLessThanOrEqual(1_000);
    expect(cut.split('\n').slice(0, 2)).toEqual(['a.c:1:2: error: no such field', '[…]']);
    expect(cut.split('\n')[2]).toMatch(/^compiled module number \d+$/);
    expect(cut.endsWith('The command exited with code 1.')).toBe(true);
    expect(failureLine(cut)).toBe('a.c:1:2: error: no such field');
  });

  it('cuts one endless line where it has to', () => {
    expect(failureExcerpt('x'.repeat(5_000), 1_000).length).toBeLessThanOrEqual(1_000);
  });
});
