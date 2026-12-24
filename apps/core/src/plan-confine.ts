import { mkdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import type { Confine } from '@emberline/protocol';

/**
 * `confine` without the right to change anything of the project, for a session that only plans. All it
 * may still write there is what a CLI on a local model keeps in the worktree's git folder, and outside
 * it the folder of its own sign-in, where it logs the session.
 */
export function confineToReading(confine: Confine, worktree: string): Confine {
  const { root, closed } = confine;
  const signIns = confine.write.filter((dir) => closed?.some((c) => dir.startsWith(`${c}/`)));
  const write = [...signIns];
  try {
    const gitDir = /^gitdir: (.+)$/m.exec(readFileSync(path.join(worktree, '.git'), 'utf8'))![1]!;
    const own = path.join(path.resolve(worktree, gitDir), 'emberline-local');
    mkdirSync(own, { recursive: true });
    write.push(own);
  } catch {
    // Not a worktree of its own: nothing there may be written.
  }
  const read = [...confine.write.filter((dir) => !signIns.includes(dir)), ...confine.read];
  return { root, write, read, ...(closed ? { closed } : {}) };
}
