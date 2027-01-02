import { closeSync, existsSync, openSync, readSync } from 'node:fs';
import path from 'node:path';
import type { Confine } from '@emberline/protocol';

/**
 * Where pnpm keeps the packages of all projects here: it puts its store at the top of the volume, as
 * the runner's home is on another one. It looks for that place by trying what it may write to, so a
 * confined session has to be told ({@link pnpmStoreEnv}); else it makes a store in the project's own
 * folder and refuses every `node_modules` that came from this one.
 */
export const pnpmStore = (root: string) => path.join(root, '.pnpm-store');

/** Whether the packages in this folder came from the store of all projects (pnpm notes which it was). */
function fromShared(root: string, folder: string): boolean {
  let fd: number | undefined;
  try {
    fd = openSync(path.join(folder, 'node_modules/.modules.yaml'), 'r');
    const start = Buffer.alloc(256 * 1024);
    return start.toString('utf8', 0, readSync(fd, start, 0, start.length, 0)).includes(pnpmStore(root));
  } catch {
    return false;
  } finally {
    if (fd !== undefined) closeSync(fd);
  }
}

/**
 * The store of a project with a home of its own: in that home, so that no other project can change a
 * package it installs. One whose packages came from the store of all projects stays with that, since
 * pnpm takes no other for them, until its `node_modules` is deleted.
 */
export const storeOf = (root: string, home: string | undefined, folders: readonly string[]): string =>
  !home || folders.some((folder) => fromShared(root, folder))
    ? pnpmStore(root)
    : path.join(home, path.basename(pnpmStore(root)));

/** The variables that name the store to pnpm, for a process that may open it. */
export function pnpmStoreEnv({ write }: Confine, cwd: string): Record<string, string> {
  const store = write.find((folder) => path.basename(folder) === '.pnpm-store');
  if (!store) return {};
  // Up to version 10 pnpm knows only npm's name for it, which npm itself warns of in every command.
  const usesPnpm = [cwd, ...write].some((dir) => existsSync(path.join(dir, 'pnpm-lock.yaml')));
  return { pnpm_config_store_dir: store, ...(usesPnpm ? { npm_config_store_dir: store } : {}) };
}
