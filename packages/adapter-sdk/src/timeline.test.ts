import { describe, expect, it } from 'vitest';
import { checkKindOf, decorateWithPersona, withoutPersona } from './index.js';

describe('checkKindOf', () => {
  it.each([
    ['pnpm test', 'test'],
    ['cd app && npx vitest run src/a.test.ts', 'test'],
    ['go test ./...', 'test'],
    ['cargo build --release', 'build'],
    ['make', 'build'],
    ['npm run build', 'build'],
    ['node_modules/.bin/eslint .', 'lint'],
    ['cat test.txt', null],
    ['git commit -m "make it nice"', null],
    ['ls build', null],
    ['npm test && git commit -m "a; b"', 'test'],
    ['npm test 2>&1', 'test'],
    ['set -o pipefail; npm test 2>&1 | tail -20', 'test'],
    ['npm run build; npm test;', 'test'],
    ['npm test; npx eslint .', 'lint'],
    // The command ends well whatever the check did.
    ['pio run -d app > /tmp/build.log 2>&1; echo "exit $?"', null],
    ['npm test 2>&1 | tail -20', null],
    ['npm test || true', null],
    ['npm test\necho done', null],
  ])('%s is %s', (command, kind) => {
    expect(checkKindOf(command)).toBe(kind);
  });
});

it('withoutPersona undoes decorateWithPersona and leaves other prompts alone', () => {
  const persona = { roleTitle: 'Architect', systemPrompt: 'Design.', rules: 'Be brief.' };
  expect(withoutPersona(decorateWithPersona('Plan it', persona))).toBe('Plan it');
  expect(withoutPersona('Plan it\n\n---\nTask:\nno')).toBe('Plan it\n\n---\nTask:\nno');
});
