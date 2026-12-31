/** Whether the rule for TypeScript means anything in a project. */
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { execGitFile } from '../git-exec.js';

export const TYPESCRIPT_SKILL = 'strict-typescript-zod';

const TYPESCRIPT = ['*.ts', '*.tsx', '*.mts', '*.cts', '*.vue', '*.svelte', 'tsconfig*.json'];

/** From its files, or from its description while there are none yet. */
export async function usesTypeScript(worktree: string): Promise<boolean> {
  const patterns = TYPESCRIPT.map((name) => `:(glob)**/${name}`);
  const { stdout } = await execGitFile(['-C', worktree, 'ls-files', '-z', '--', ...patterns]);
  if (stdout) return true;
  const said = await readFile(path.join(worktree, 'PROJECT.md'), 'utf8').catch(() => '');
  return /typescript/i.test(said);
}
