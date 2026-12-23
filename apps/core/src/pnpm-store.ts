import { existsSync } from 'node:fs';
import path from 'node:path';
import type { Confine } from '@emberline/protocol';

/**
 * Where pnpm keeps the packages of all projects here: it puts its store at the top of the volume, as
 * the runner's home is on another one. It looks for that place by trying what it may write to, so a
 * confined session has to be told ({@link pnpmStoreEnv}); else it makes a store in the project's own
 * folder and refuses every `node_modules` that came from this one.
 */
export const pnpmStore = (root: string) => path.join(root, '.pnpm-store');

/** The variables that name the store to pnpm, for a process that may open it. */
export function pnpmStoreEnv({ root, write }: Confine, cwd: string): Record<string, string> {
  const store = pnpmStore(root);
  if (!write.includes(store)) return {};
  // Up to version 10 pnpm knows only npm's name for it, which npm itself warns of in every command.
  const usesPnpm = [cwd, ...write].some((dir) => existsSync(path.join(dir, 'pnpm-lock.yaml')));
  return { pnpm_config_store_dir: store, ...(usesPnpm ? { npm_config_store_dir: store } : {}) };
}
