import { X } from 'lucide-react';
import type { ReactNode } from 'react';
import { t, tx } from '../../i18n';
import './select-bar.css';

/** What can be done with the picked files. On a phone it stays at the bottom, where the thumb is. */
export function SelectBar({
  count,
  label = t('Selected files'),
  note,
  onSelectAll,
  onDone,
  children,
}: {
  count: number;
  /** What is picked. */
  label?: string;
  note?: ReactNode;
  onSelectAll: () => void;
  onDone: () => void;
  /** A {@link SelectAction} for each thing to do. */
  children: ReactNode;
}) {
  return (
    <section className="select-bar" aria-label={label}>
      <div className="select-bar-head">
        <span aria-live="polite">
          {tx('{count} selected', { count: <strong>{count}</strong> })}
          {note}
        </span>
        <button type="button" className="btn btn-sm btn-ghost" onClick={onSelectAll}>
          {t('Select all')}
        </button>
        <button
          type="button"
          className="icon-btn"
          aria-label={t('Leave selection mode')}
          title={t('Leave selection mode')}
          onClick={onDone}
        >
          <X className="icon" aria-hidden />
        </button>
      </div>
      <div className="select-bar-actions">{children}</div>
    </section>
  );
}

export function SelectAction({
  label,
  name = label,
  icon,
  disabled,
  onClick,
}: {
  label: string;
  /** Where the label alone says too little. */
  name?: string;
  icon: ReactNode;
  disabled: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      className="btn btn-sm btn-ghost select-bar-action"
      aria-label={name}
      title={name}
      disabled={disabled}
      onClick={onClick}
    >
      {icon}
      <span>{label}</span>
    </button>
  );
}
