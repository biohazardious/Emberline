/** Finding the line that says what went wrong in the output of failed checks. */

/** Colour and cursor codes some tools print whatever they are told. */
// eslint-disable-next-line no-control-regex
const ANSI = /\u001b\[[0-9;?]*[ -/]*[@-~]/g;

/** Lines that only say that a command failed, which package managers and make add after the reason. */
const HOW_IT_ENDED =
  /^(?:The command (?:exited|timed out|was)\b|npm (?:ERR!|error|notice|warn)|ELIFECYCLE|\s*ERR_PNPM|error Command failed|info Visit|make(?:\[\d+\])?: \*\*\*|\[output truncated\]|\$ |> )|\bELIFECYCLE\b|exited with (?:code|status) \d+\.?$/i;

/** A summary without a failure, such as "0 errors" or "no errors found". */
const NOTHING_FAILED = /\b(?:0|no) (?:errors?|failures?|failed|problems?)\b/i;

/** What an error looks like, the most telling first. */
const ERRORS: readonly RegExp[] = [
  /\berror(?: TS\d+|\[E\d+\])/,
  /^\s*(?:\w+\.)*\w*(?:Error|Exception)\b[^:]*: \S/,
  /(?:^|[\s:])(?:fatal )?error\s*:\s*\S/i,
  /^\s*\d+:\d+\s+error\s/,
  /^\s*(?:✗|✕|✖|×|●|not ok\b|FAIL(?:ED)?\b|--- FAIL)/,
  /\b(?:not found|cannot find|undefined reference|panicked at)\b/i,
  /\b(?:failed|failure|error)\b/i,
];

const LINE_MAX = 240;

const clean = (output: string): string[] =>
  output
    .replace(ANSI, '')
    .split('\n')
    .map((line) => line.trimEnd());

const rank = (line: string): number => {
  if (!line.trim() || HOW_IT_ENDED.test(line) || NOTHING_FAILED.test(line)) return -1;
  return ERRORS.findIndex((error) => error.test(line));
};

/** The line that says what went wrong: the first of the most telling kind, else the last that says anything. */
export function failureLine(output: string): string | null {
  const lines = clean(output).filter((line) => line.trim());
  let best: { line: string; rank: number } | null = null;
  for (const line of lines) {
    const at = rank(line);
    if (at !== -1 && (!best || at < best.rank)) best = { line, rank: at };
  }
  const line = (best?.line ?? lines.findLast((l) => !HOW_IT_ENDED.test(l)) ?? lines.at(-1))?.trim();
  if (!line) return null;
  return line.length > LINE_MAX ? `${line.slice(0, LINE_MAX - 1)}…` : line;
}

/** Put where lines were left out of the output. */
const LEFT_OUT = '[…]';

/**
 * Failed output in at most `max` characters: its end, from a whole line on, with the errors that were
 * cut off before it on top. A long build that goes on after its first error keeps the reason.
 */
export function failureExcerpt(output: string, max: number): string {
  const text = output.replace(ANSI, '');
  if (text.length <= max) return text;
  const errorsMax = Math.floor(max / 3);
  const tailFrom = (size: number) => {
    const from = text.length - size;
    const newline = text.indexOf('\n', from - 1);
    // One endless line is cut where it has to be.
    return newline === -1 || newline >= text.length - 1 ? from : newline + 1;
  };
  let start = tailFrom(max - errorsMax - 2 * (LEFT_OUT.length + 1));
  const errors: string[] = [];
  let used = 0;
  for (const line of clean(text.slice(0, start))) {
    const at = rank(line);
    // Only what is surely an error: a loose match on "failed" would fill the room with noise.
    if (at === -1 || at === ERRORS.length - 1 || used + line.length + 1 > errorsMax) continue;
    if (errors.includes(line)) continue;
    errors.push(line);
    used += line.length + 1;
  }
  if (errors.length > 0) return [...errors, LEFT_OUT, text.slice(start)].join('\n');
  start = tailFrom(max - LEFT_OUT.length - 1);
  return `${LEFT_OUT}\n${text.slice(start)}`;
}
