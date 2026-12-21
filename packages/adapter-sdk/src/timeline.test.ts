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
  ])('%s is %s', (command, kind) => {
    expect(checkKindOf(command)).toBe(kind);
  });
});

it('withoutPersona undoes decorateWithPersona and leaves other prompts alone', () => {
  const persona = { roleTitle: 'Architect', systemPrompt: 'Design.', rules: 'Be brief.' };
  expect(withoutPersona(decorateWithPersona('Plan it', persona))).toBe('Plan it');
  expect(withoutPersona('Plan it\n\n---\nTask:\nno')).toBe('Plan it\n\n---\nTask:\nno');
});
