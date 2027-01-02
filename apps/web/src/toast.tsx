import { useEffect, useState } from 'react';
import { t } from './i18n';
import { inDialog, isTyping } from './newTask';

export interface Toast {
  id: number;
  kind: 'error' | 'info';
  text: string;
  /** A way back, such as Undo; pressing it closes the message. */
  action?: { label: string; run: () => void };
  /** Called once the message is gone without that. */
  gone?: () => void;
}

const UNDO_KEY = /Mac|iPhone|iPad/.test(globalThis.navigator?.platform ?? '') ? '⌘Z' : 'Ctrl+Z';

type Listener = (toasts: Toast[]) => void;

let toasts: Toast[] = [];
let nextId = 1;
const listeners = new Set<Listener>();
/** The pointer or the focus is on the messages. */
let held = false;

function publish(): void {
  for (const listener of listeners) listener(toasts);
}

function dismiss(id: number, acted = false): void {
  const toast = toasts.find((t) => t.id === id);
  if (!toast) return;
  toasts = toasts.filter((t) => t !== toast);
  publish();
  if (acted) toast.action?.run();
  else toast.gone?.();
}

/** Ctrl+Z or ⌘Z while the message is there, unless it is meant for a text. */
function undoByKey(e: KeyboardEvent): void {
  if (e.key.toLowerCase() !== 'z' || !(e.ctrlKey || e.metaKey) || e.shiftKey || e.altKey) return;
  if (e.defaultPrevented || isTyping(e.target) || inDialog()) return;
  const last = toasts.findLast((toast) => toast.action);
  if (!last) return;
  e.preventDefault();
  dismiss(last.id, true);
}

function push(
  kind: Toast['kind'],
  text: string,
  { ms, ...more }: Pick<Toast, 'action' | 'gone'> & { ms?: number } = {},
): () => void {
  // The same error again is the one that is still there.
  if (kind === 'error') toasts = toasts.filter((toast) => toast.kind !== 'error' || toast.text !== text);
  const id = nextId++;
  const dropped = toasts.slice(0, -3);
  toasts = [...toasts.slice(-3), { id, kind, text, ...more }];
  publish();
  for (const { gone } of dropped) gone?.();
  const close = () => dismiss(id);
  const expire = () => {
    // Someone reads it or is about to press its button.
    if (held) setTimeout(expire, 1_000);
    else close();
  };
  // An error stays until it is closed: nobody else says what went wrong.
  if (kind !== 'error') setTimeout(expire, ms ?? 4_000);
  return close;
}

/** Surfaces a failed user action instead of swallowing it. */
export const toastError = (text: string) => push('error', text);
export const toastInfo = (text: string) => push('info', text);
/** So long what was done can be taken back; longer while the pointer or the focus is on the message. */
const UNDO_MS = 15_000;
/**
 * Says what was done and offers to take it back for as long as the message stays; the answer closes it.
 * `gone` is called when it is too late for that.
 */
export const toastUndo = (text: string, undo: () => void, gone?: () => void): (() => void) =>
  push('info', text, { action: { label: t('Undo'), run: undo }, gone, ms: UNDO_MS });

/** Renders the toast stack; mount once in the shell. */
export function Toasts() {
  const [list, setList] = useState<Toast[]>(toasts);
  useEffect(() => {
    listeners.add(setList);
    window.addEventListener('keydown', undoByKey);
    return () => {
      listeners.delete(setList);
      window.removeEventListener('keydown', undoByKey);
    };
  }, []);
  const empty = list.length === 0;
  useEffect(() => {
    // A message that goes under the pointer tells nobody that the pointer left.
    if (empty) held = false;
  }, [empty]);
  // Also there without a message: a screen reader reads only what comes into a region it knows.
  return (
    <div
      className="toast-stack"
      aria-live="polite"
      onPointerEnter={() => (held = true)}
      onPointerLeave={() => (held = false)}
      onFocus={() => (held = true)}
      onBlur={() => (held = false)}
    >
      {list.map((toast) => (
        <div
          key={toast.id}
          className={`toast toast-${toast.kind}`}
          role={toast.kind === 'error' ? 'alert' : undefined}
        >
          <span>{toast.text}</span>
          {toast.action && (
            <button
              type="button"
              className="btn btn-sm"
              aria-keyshortcuts="Control+Z Meta+Z"
              onClick={() => dismiss(toast.id, true)}
            >
              {toast.action.label}
            </button>
          )}
          {toast.action && (
            <kbd className="kbd" aria-hidden="true">
              {UNDO_KEY}
            </kbd>
          )}
          <button
            type="button"
            className="toast-close"
            aria-label={t('Dismiss')}
            onClick={() => dismiss(toast.id)}
          >
            ×
          </button>
        </div>
      ))}
    </div>
  );
}
