import { useEffect, useState } from 'react';
import { t } from './i18n';

export interface Toast {
  id: number;
  kind: 'error' | 'info';
  text: string;
  /** A way back, such as Undo; pressing it closes the message. */
  action?: { label: string; run: () => void };
}

type Listener = (toasts: Toast[]) => void;

let toasts: Toast[] = [];
let nextId = 1;
const listeners = new Set<Listener>();
/** The pointer or the focus is on the messages. */
let held = false;

function publish(): void {
  for (const listener of listeners) listener(toasts);
}

function dismiss(id: number): void {
  toasts = toasts.filter((t) => t.id !== id);
  publish();
}

function push(kind: Toast['kind'], text: string, action?: Toast['action'], ms?: number): () => void {
  const id = nextId++;
  toasts = [...toasts.slice(-3), { id, kind, text, action }];
  publish();
  const close = () => dismiss(id);
  const expire = () => {
    // Someone reads it or is about to press its button.
    if (held) setTimeout(expire, 1_000);
    else close();
  };
  setTimeout(expire, ms ?? (kind === 'error' ? 8_000 : 4_000));
  return close;
}

/** Surfaces a failed user action instead of swallowing it. */
export const toastError = (text: string) => push('error', text);
export const toastInfo = (text: string) => push('info', text);
/** Says what was done and offers to take it back for as long as the message stays; the answer closes it. */
export const toastUndo = (text: string, undo: () => void, ms: number): (() => void) =>
  push('info', text, { label: t('Undo'), run: undo }, ms);

/** Renders the toast stack; mount once in the shell. */
export function Toasts() {
  const [list, setList] = useState<Toast[]>(toasts);
  useEffect(() => {
    listeners.add(setList);
    return () => {
      listeners.delete(setList);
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
              onClick={() => {
                toast.action?.run();
                dismiss(toast.id);
              }}
            >
              {toast.action.label}
            </button>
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
