/** Files on Code with edits that are not saved yet, for each worktree. */
import type { OpenTab } from './components/codeExplorer/fileTypes';
import { keep, readKept } from './keptDrafts';

const key = (projectId: string, targetId: string) => `code\n${projectId}\n${targetId}`;

export const isDirty = (tab: OpenTab): boolean => !tab.binary && tab.content !== tab.savedContent;

export const readCodeDrafts = (projectId: string, targetId: string): OpenTab[] =>
  readKept<OpenTab[]>(key(projectId, targetId)) ?? [];

export function keepCodeDrafts(projectId: string, targetId: string, tabs: readonly OpenTab[]): void {
  const dirty = tabs.filter(isDirty);
  keep(key(projectId, targetId), dirty.length > 0 ? dirty : null);
}
