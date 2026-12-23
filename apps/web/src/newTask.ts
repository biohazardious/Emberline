import type { AgentPersona, Run } from '@emberline/protocol';
import { createContext, useContext } from 'react';
import type { MaterialCandidate } from './components/wizard/materials';

/** What a page fills in before it opens the New task box. */
export interface TaskPreset {
  projectId?: string;
  /** Plans the work across this group instead. */
  groupId?: string;
  text?: string;
  /** Attached from the start; the person can take them out. */
  files?: readonly MaterialCandidate[];
  persona?: AgentPersona;
  /** Told the started run instead of opening it: the page that asked shows the work itself. */
  onStarted?: (run: Run) => void;
}

export const NewTaskContext = createContext<(preset?: TaskPreset) => void>(() => undefined);

/** Opens the New task box, the one place where work is started. */
export const useNewTask = () => useContext(NewTaskContext);

const DRAFT_KEY = 'emberline:new-task';

/** What was typed and neither started nor saved; it survives closing the box and a reload. */
export function loadTaskDraft(): string {
  try {
    return localStorage.getItem(DRAFT_KEY) ?? '';
  } catch {
    return '';
  }
}

export function saveTaskDraft(text: string): void {
  try {
    if (text.trim()) localStorage.setItem(DRAFT_KEY, text);
    else localStorage.removeItem(DRAFT_KEY);
  } catch {
    // the draft is a convenience
  }
}

/** Whether a key pressed on `target` is typing, not a shortcut. */
export const isTyping = (target: EventTarget | null): boolean =>
  target instanceof HTMLElement &&
  (target.isContentEditable || target.closest('input, textarea, select, [role="textbox"], .xterm') !== null);
