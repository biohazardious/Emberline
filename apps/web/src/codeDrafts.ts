/**
 * Files with edits that are not saved yet, kept while another page is open: Code shows them again when
 * it is opened. Only in memory, so the browser asks before the whole window goes.
 */
import type { OpenTab } from './components/codeExplorer/fileTypes';

const drafts = new Map<string, OpenTab[]>();
const key = (projectId: string, targetId: string) => `${projectId}\n${targetId}`;

export const isDirty = (tab: OpenTab): boolean => !tab.binary && tab.content !== tab.savedContent;

const warn = (event: BeforeUnloadEvent) => {
  event.preventDefault();
  event.returnValue = '';
};

export const readCodeDrafts = (projectId: string, targetId: string): OpenTab[] =>
  drafts.get(key(projectId, targetId)) ?? [];

export function keepCodeDrafts(projectId: string, targetId: string, tabs: readonly OpenTab[]): void {
  const dirty = tabs.filter(isDirty);
  if (dirty.length > 0) drafts.set(key(projectId, targetId), dirty);
  else drafts.delete(key(projectId, targetId));
  if (drafts.size > 0) window.addEventListener('beforeunload', warn);
  else window.removeEventListener('beforeunload', warn);
}
