/** Which files and folders were open on a project's Code page, kept in this browser. */
import { readStorage, writeStorage } from './components/sidebar/shellHelpers';

export interface CodeMemory {
  tabs: string[];
  active: string | null;
  folders: string[];
}

/** Enough to go on where one was, without loading a whole project again. */
const TABS_KEPT = 8;
const FOLDERS_KEPT = 200;
const key = (projectId: string) => `emberline.code.${projectId}`;
const texts = (value: unknown): string[] =>
  Array.isArray(value) ? value.filter((x): x is string => typeof x === 'string') : [];

export function readCodeMemory(projectId: string): CodeMemory {
  try {
    const saved = JSON.parse(readStorage(key(projectId)) ?? '{}') as Partial<
      Record<keyof CodeMemory, unknown>
    >;
    return {
      tabs: texts(saved.tabs).slice(0, TABS_KEPT),
      active: typeof saved.active === 'string' ? saved.active : null,
      folders: texts(saved.folders),
    };
  } catch {
    return { tabs: [], active: null, folders: [] };
  }
}

export function writeCodeMemory(projectId: string, { tabs, active, folders }: CodeMemory): void {
  // The newest ones, and the open file whatever its place.
  const kept = tabs.slice(-TABS_KEPT);
  if (active && tabs.includes(active) && !kept.includes(active)) kept[0] = active;
  writeStorage(key(projectId), JSON.stringify({ tabs: kept, active, folders: folders.slice(-FOLDERS_KEPT) }));
}

/** The folders a path lies in, the outermost first. */
export const foldersOf = (path: string): string[] =>
  path
    .split('/')
    .slice(0, -1)
    .map((_, i, parts) => parts.slice(0, i + 1).join('/'));

/** Files whose name begins with the words come first, then names that hold them, then paths. */
export function rankFiles<T extends { path: string }>(files: readonly T[], query: string): T[] {
  const q = query.trim().toLowerCase();
  if (!q) return [...files];
  const rank = ({ path }: T) => {
    const name = path.slice(path.lastIndexOf('/') + 1).toLowerCase();
    return name.startsWith(q) ? 0 : name.includes(q) ? 1 : 2;
  };
  return files
    .filter((f) => f.path.toLowerCase().includes(q))
    .sort((a, b) => rank(a) - rank(b) || a.path.length - b.path.length);
}

/** A tab says the file's name, and its folder too where two open files have the same one. */
export function tabName(path: string, open: readonly string[]): string {
  const name = path.slice(path.lastIndexOf('/') + 1);
  const twin = open.some((other) => other !== path && other.slice(other.lastIndexOf('/') + 1) === name);
  return twin ? path.split('/').slice(-2).join('/') : name;
}
