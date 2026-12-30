import { X } from 'lucide-react';
import { type ReactNode, useEffect, useRef, useState } from 'react';
import './modal.css';
import { t } from '../../i18n';

/** A dialog over the page with a title and a close button. Escape closes it; the browser keeps the focus in. */
export function Modal({
  id,
  title,
  wide = false,
  onClose,
  children,
}: {
  id: string;
  title: string;
  /** As large as the page allows, for something to look at. */
  wide?: boolean;
  onClose: () => void;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  /** The page was asked about an Escape that the browser closes the dialog for in any case. */
  const asked = useRef(false);
  // Read before the content is there: a field with autoFocus has the focus once it is.
  const [opener] = useState(() => document.activeElement);
  useEffect(() => {
    const dialog = ref.current;
    const field = document.activeElement;
    if (dialog && !dialog.open) {
      dialog.showModal();
      // The browser puts the focus on the first button, which is Close.
      if (field instanceof HTMLElement && dialog.contains(field)) field.focus();
    }
    return () => {
      if (opener instanceof HTMLElement) opener.focus();
    };
  }, [opener]);
  return (
    <dialog
      ref={ref}
      id={id}
      className={wide ? 'modal modal-wide' : 'modal'}
      aria-labelledby={`${id}-title`}
      // Escape asks first: the page may keep it open.
      onCancel={(e) => {
        if (e.target !== e.currentTarget) return;
        e.preventDefault();
        asked.current = !e.nativeEvent.cancelable;
        onClose();
      }}
      onClose={() => {
        if (!asked.current) onClose();
        asked.current = false;
        // A browser closes it at a second Escape whatever is said: still wanted, it opens again.
        setTimeout(() => {
          if (ref.current && !ref.current.open) ref.current.showModal();
        });
      }}
    >
      <header className="modal-head">
        <h2 id={`${id}-title`}>{title}</h2>
        <button type="button" className="icon-btn" aria-label={t('Close')} onClick={onClose}>
          <X className="icon" aria-hidden />
        </button>
      </header>
      {children}
    </dialog>
  );
}
