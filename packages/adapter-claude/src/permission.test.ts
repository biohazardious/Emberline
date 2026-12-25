import { describe, expect, it } from 'vitest';
import { permissionFromScreen } from './permission.js';

const screen = (choices: string) => `● I'll run the tests now.

\x1b[34m────────────────────────────────────\x1b[0m
 \x1b[1mBash command\x1b[0m

   pnpm test --filter cart
   Run the cart's tests

 Do you want to proceed?
${choices}

 Esc to cancel
`;

describe('permissionFromScreen', () => {
  it('reads what is asked and every choice, a wrapped one too', () => {
    expect(
      permissionFromScreen(
        screen(
          ' \x1b[36m❯\x1b[1C1. Yes\x1b[0m\n   2. Yes, and don’t ask again for pnpm test commands in\n      /workspaces/shop\n   3. No, and tell Claude what to do differently (esc)',
        ),
      ),
    ).toEqual({
      text: "Bash command\n\npnpm test --filter cart\nRun the cart's tests\n\nDo you want to proceed?",
      options: [
        'Yes',
        'Yes, and don’t ask again for pnpm test commands in /workspaces/shop',
        'No, and tell Claude what to do differently (esc)',
      ],
      selected: 0,
    });
  });

  it('reads one drawn in a box, with the cursor on another choice', () => {
    const boxed = '╭──────────╮\n│ Edit a.ts │\n│ Make this edit? │\n│   1. Yes │\n│ ❯ 2. No │\n╰──────────╯';
    expect(permissionFromScreen(boxed)).toEqual({
      text: 'Edit a.ts\nMake this edit?',
      options: ['Yes', 'No'],
      selected: 1,
    });
  });

  // Claude Code 2.1.358 asking for a plan: its footer follows the choices without an empty line.
  it('leaves the footer out of the last choice', () => {
    const plan =
      ' Would you like to proceed?\n\n ❯ 1. Yes, and use auto mode\n   2. Yes, manually approve edits\n   3. Tell Claude what to change\n      shift+tab to approve with this feedback\n ↑ 6 more lines\n esc to cancel';
    expect(permissionFromScreen(plan)).toEqual({
      text: 'Would you like to proceed?',
      options: ['Yes, and use auto mode', 'Yes, manually approve edits', 'Tell Claude what to change'],
      selected: 0,
    });
  });

  it.each([
    ['a numbered list in an answer', 'Next steps:\n1. Test\n2. Ship\n\n❯ '],
    ['choices that do not start at 1', 'Proceed?\n❯ 2. Yes\n  3. No'],
    ['a gap in the numbers', 'Proceed?\n❯ 1. Yes\n  3. No'],
    ['one choice', 'Proceed?\n❯ 1. Yes\n'],
    ['nothing', ''],
  ])('finds no prompt in %s', (_name, text) => {
    expect(permissionFromScreen(text)).toBeUndefined();
  });
});
