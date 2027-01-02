/** What changed in a project since an earlier analysis, for an agent that reads only that. */
import { lstat } from 'node:fs/promises';
import path from 'node:path';
import { isRunnerGone } from '../command-exec.js';
import { runGit } from '../git-exec.js';
import { isHeavy } from './reader.js';

/** More changed files than this are read as a whole project. */
export const MAX_CHANGED = 400;
const MAX_PLACES = 12;
const GIT = { timeout: 60_000, maxBuffer: 64 * 1024 * 1024 };

export interface ChangedFile {
  name: string;
  /** The new lines, such as "10-24, 51"; null for a removed file, or when they are not known. */
  lines: string | null;
  removed: boolean;
}

/** The commit the project stands on; null before the first one. */
export async function headOf(cwd: string): Promise<string | null> {
  return orNull(runGit(cwd, ['rev-parse', '--verify', '--quiet', 'HEAD^{commit}']).then((out) => out.trim()));
}

/**
 * Null when nobody can tell, or when it is so much that reading everything is as good. Work that was not
 * committed differs from `commit` also when the analysis at `since` read it already: a file counts only
 * when it was touched after that (its ctime, which a copy or an unpacked archive does not take over).
 */
export async function changedSince(cwd: string, commit: string, since: Date): Promise<ChangedFile[] | null> {
  const differ = await orNull(
    runGit(cwd, ['diff', '--name-status', '--no-renames', '-z', commit, '--'], GIT).then(async (out) => {
      const fields = out.split('\0');
      const tracked = fields.flatMap((name, i) =>
        i % 2 === 1 ? [{ name, lines: null, removed: fields[i - 1] === 'D' }] : [],
      );
      const added = await runGit(cwd, ['ls-files', '-z', '--others', '--exclude-standard'], GIT);
      return [
        ...tracked,
        ...added
          .split('\0')
          .filter(Boolean)
          .map((name) => ({ name, lines: null, removed: false })),
      ].filter(({ name }) => !isHeavy(name));
    }),
  );
  if (!differ) return null;
  const names: typeof differ = [];
  for (const file of differ) {
    const about = file.removed ? null : await lstat(path.join(cwd, file.name)).catch(() => null);
    if (!about || about.ctimeMs >= since.getTime()) names.push(file);
    if (names.length > MAX_CHANGED) return null;
  }
  if (names.length === 0) return names;
  // Without the lines the agent still knows where to look.
  const diff = await orNull(
    runGit(
      cwd,
      ['-c', 'core.quotePath=false', 'diff', '--unified=0', '--no-renames', '--no-color', commit, '--'],
      GIT,
    ),
  );
  const lines = diff === null ? new Map<string, string>() : newLines(diff);
  return names.map((file) => ({ ...file, lines: file.removed ? null : (lines.get(file.name) ?? null) }));
}

/** The new lines of each file in a diff without context. */
export function newLines(diff: string): Map<string, string> {
  const places = new Map<string, string[]>();
  let file: string | null = null;
  // A line of a file may look like a heading of the diff, so the lines of each part are counted.
  let left = 0;
  for (const line of diff.split('\n')) {
    if (left > 0 && /^[-+]/.test(line)) {
      left -= 1;
      continue;
    }
    if (line.startsWith('+++ ')) {
      file = line.startsWith('+++ b/') ? line.slice(6).replace(/\t$/, '') : null;
      continue;
    }
    const part = /^@@ -\d+(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/.exec(line);
    if (!part) continue;
    const from = Number(part[2]);
    const count = Number(part[3] ?? 1);
    left = Number(part[1] ?? 1) + count;
    if (file === null) continue;
    const at =
      count === 0 ? ['after', from].join(' ') : count === 1 ? `${from}` : `${from}-${from + count - 1}`;
    places.set(file, [...(places.get(file) ?? []), at]);
  }
  return new Map(
    [...places].map(([name, all]) => [
      name,
      all.length > MAX_PLACES
        ? [all.slice(0, MAX_PLACES).join(', '), 'and', all.length - MAX_PLACES, 'more places'].join(' ')
        : all.join(', '),
    ]),
  );
}

async function orNull<T>(work: Promise<T>): Promise<T | null> {
  try {
    return await work;
  } catch (error) {
    if (isRunnerGone(error)) throw error;
    return null;
  }
}
