import { type PermissionPrompt, stripAnsi } from '@emberline/adapter-sdk';

const BORDER = /^[\s│┃|]+|[\s│┃|]+$/g;
const RULE = /^[─━═╭╮╰╯┌┐└┘╌-]{3,}/;
/** What Claude Code writes right below the choices: the keys, and that the screen goes on. */
const FOOTER = /^(?:[↑↓]\s*\d+ more lines?|(?:esc|enter|ctrl|shift)\b.* to )/i;
const CHOICE = /^(❯\s*)?(\d)\.\s+(\S.*)$/;
/** Lines of the command shown above the choices. */
const MAX_TEXT_LINES = 30;

/**
 * The permission prompt open at the end of Claude Code's screen: what it asks, and its numbered
 * choices, whose number selects them. Undefined unless the choices run 1, 2, … with the cursor on
 * one of them: a numbered list in the agent's text is not a prompt.
 */
export function permissionFromScreen(ansi: string): PermissionPrompt | undefined {
  // A snapshot writes empty cells as cursor moves.
  // eslint-disable-next-line no-control-regex
  const spaced = ansi.replace(/\x1b\[(\d{0,3})C/g, (_, n: string) => ' '.repeat(Number(n) || 1));
  const lines = stripAnsi(spaced)
    .split('\n')
    .map((line) => line.replace(BORDER, ''));
  const cursor = lines.findLastIndex((line) => /^❯\s*\d\.\s/.test(line));
  if (cursor < 0) return undefined;
  let first = cursor;
  while (first >= 0 && CHOICE.exec(lines[first]!)?.[2] !== '1') first--;
  if (first < 0 || cursor - first > 12) return undefined;

  const options: string[] = [];
  let selected = 0;
  for (const line of lines.slice(first)) {
    const choice = CHOICE.exec(line);
    if (choice) {
      if (Number(choice[2]) !== options.length + 1) return undefined;
      if (choice[1]) selected = options.length;
      options.push(choice[3]!);
    } else if (!line || RULE.test(line) || FOOTER.test(line)) break;
    // A long choice goes on in the next line.
    else options.push(`${options.pop()!} ${line}`);
  }
  if (options.length < 2 || options.length > 6) return undefined;

  const above: string[] = [];
  for (let i = first - 1; i >= 0 && above.length < MAX_TEXT_LINES && !RULE.test(lines[i]!); i--)
    above.unshift(lines[i]!);
  const text = above
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
  return text ? { text, options, selected } : undefined;
}
