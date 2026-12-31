import {
  type AgentPersona,
  PermissionMode,
  type Run,
  type TaskTemplate,
  uniqueLabels,
} from '@emberline/protocol';
import { createContext, useContext } from 'react';
import type { TaskChoices } from './components/composer/TaskOptions';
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
export interface TaskDraft {
  text: string;
  permissionMode: PermissionMode;
}

const draftKey = (place: string) => `${DRAFT_KEY}:${place}`;

/** `place`: the project, or the group, the work is for. */
export function loadTaskDraft(place: string): TaskDraft {
  try {
    const kept = localStorage.getItem(draftKey(place));
    if (kept !== null) {
      const { text, permissionMode } = JSON.parse(kept) as Partial<TaskDraft>;
      const mode = PermissionMode.safeParse(permissionMode);
      return {
        text: typeof text === 'string' ? text : '',
        permissionMode: mode.success ? mode.data : 'auto',
      };
    }
    // Before 0.20.0 there was one for all projects: it goes to the first one that is opened.
    const text = localStorage.getItem(DRAFT_KEY) ?? '';
    if (text) {
      saveTaskDraft(place, { text, permissionMode: 'auto' });
      localStorage.removeItem(DRAFT_KEY);
    }
    return { text, permissionMode: 'auto' };
  } catch {
    return { text: '', permissionMode: 'auto' };
  }
}

export function saveTaskDraft(place: string, draft: TaskDraft | null): void {
  try {
    if (draft?.text.trim()) localStorage.setItem(draftKey(place), JSON.stringify(draft));
    else localStorage.removeItem(draftKey(place));
  } catch {
    // the draft is a convenience
  }
}

/** Whether something covers the page: its shortcuts then wait. */
export const inDialog = (): boolean =>
  document.querySelector('dialog[open], [role="dialog"][aria-modal="true"]') !== null;

/** Whether a key pressed on `target` is typing, not a shortcut. */
export const isTyping = (target: EventTarget | null): boolean =>
  target instanceof HTMLElement &&
  (target.isContentEditable || target.closest('input, textarea, select, [role="textbox"], .xterm') !== null);

/** What a template sets beside the text. One of the person's own brings all it was saved with. */
export function withTemplate(choices: TaskChoices, template: TaskTemplate): TaskChoices {
  const { persona, permissionMode } = template;
  return {
    ...choices,
    persona,
    permissionMode,
    ...(template.own
      ? {
          agent: template.agent,
          model: template.model ?? 'auto',
          labels: uniqueLabels([...choices.labels, ...(template.labels ?? [])]),
        }
      : {}),
  };
}
