import { X } from 'lucide-react';
import { type ReactNode, useEffect, useRef } from 'react';
import './modal.css';
import { t } from '../../i18n';

/** A dialog over the page with a title and a close button. Escape closes it; the browser keeps the focus in. */
export function Modal({
  id,
  title,
  onClose,
  children,
}: {
  id: string;
  title: string;
  onClose: () => void;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const dialog = ref.current;
    if (dialog && !dialog.open) dialog.showModal();
    return () => opener?.focus();
  }, []);
  return (
    <dialog ref={ref} id={id} className="modal" aria-labelledby={`${id}-title`} onClose={onClose}>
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
