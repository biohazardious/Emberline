import { existsSync, lstatSync, mkdirSync, readFileSync, realpathSync } from 'node:fs';
import path from 'node:path';
import type { Confine } from '@emberline/protocol';
import { homeIn } from './project-home.js';

/**
 * `confine` without the right to change anything of the project, for a session that only plans. All it
 * may still write there is what a CLI on a local model keeps in the worktree's git folder, and outside
 * it the project's home and the folder of its own sign-in, where it logs the session.
 */
export function confineToReading(confine: Confine, worktree: string): Confine {
  const { root, closed } = confine;
  const home = homeIn(confine);
  const signIns = confine.write.filter((dir) => dir === home || closed?.some((c) => dir.startsWith(`${c}/`)));
  const write = [...signIns];
  try {
    const pointer = path.join(worktree, '.git');
    const about = lstatSync(pointer);
    // An agent can have written this file, so it only counts when it leads into the project's own Git folder.
    const named = about.isFile() && about.size <= 4096 ? readFileSync(pointer, 'utf8') : '';
    const gitDir = realpathSync(path.resolve(worktree, /^gitdir: (.+)$/m.exec(named)![1]!));
    const own = path.join(gitDir, 'emberline-local');
    const inProject = (dir: string) => gitDir.startsWith(`${realpathSync(dir)}/.git/worktrees/`);
    if (confine.write.filter((dir) => existsSync(dir)).some(inProject)) {
      mkdirSync(own, { recursive: true });
      if (realpathSync(own) === own) write.push(own);
    }
  } catch {
    // Not a worktree of its own: nothing there may be written.
  }
  const read = [...confine.write.filter((dir) => !signIns.includes(dir)), ...confine.read];
  return { root, write, read, ...(closed ? { closed } : {}) };
}
