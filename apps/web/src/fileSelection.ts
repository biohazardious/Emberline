/** Picking files on Code, and what a change to them means for paths that are open or picked. */
import {
  isEmberlineDirPath,
  isWorktreeYmlPath,
  type WorkspaceFileEntry,
  type WorkspaceFileOperationResponse,
} from '@emberline/protocol';

export type FileChanges = WorkspaceFileOperationResponse['changes'];

export const folderOf = (path: string): string => path.slice(0, Math.max(0, path.lastIndexOf('/')));
export const fileName = (path: string): string => path.slice(path.lastIndexOf('/') + 1);
const isWithin = (path: string, folder: string) => path === folder || path.startsWith(`${folder}/`);

/** Emberline's own file is changed under Project settings. */
export const canChange = (path: string): boolean => !isWorktreeYmlPath(path) && !isEmberlineDirPath(path);

/** Every row between the last picked one and this one, both included. */
export function rangeBetween(rows: readonly string[], anchor: string | null, path: string): string[] {
  const from = anchor === null ? -1 : rows.indexOf(anchor);
  const to = rows.indexOf(path);
  if (from < 0 || to < 0) return [path];
  return rows.slice(Math.min(from, to), Math.max(from, to) + 1);
}

/** Without what lies in a picked folder: that goes along with it. */
export function topmost(paths: Iterable<string>): string[] {
  const all = new Set(paths);
  return [...all].filter((path) => {
    for (let dir = folderOf(path); dir; dir = folderOf(dir)) if (all.has(dir)) return false;
    return true;
  });
}

/** Where a path is after the changes; null when it is gone. */
export function pathAfter(path: string, changes: FileChanges): string | null {
  let now = path;
  for (const { from, to } of changes) {
    if (from === null || !isWithin(now, from)) continue;
    if (to === null) return null;
    now = to + now.slice(from.length);
  }
  return now;
}

/** The folders that `paths` can go to, the top of the project first as ''. */
export function targetFolders(
  entries: readonly WorkspaceFileEntry[],
  paths: readonly string[],
  action: 'copy' | 'move',
): string[] {
  const folders = entries.filter((e) => e.kind === 'directory' && canChange(e.path)).map((e) => e.path);
  return ['', ...folders].filter(
    (folder) =>
      !paths.some((path) => folder && isWithin(folder, path)) &&
      !(action === 'move' && paths.every((path) => folderOf(path) === folder)),
  );
}
