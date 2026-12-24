import { Copy, CopyPlus, FolderInput, PencilLine, Trash2, X } from 'lucide-react';
import type { ReactNode } from 'react';
import { t, tx } from '../../i18n';

/** What can be done with the picked files. On a phone it stays at the bottom, where the thumb is. */
export function FileSelectBar({
  count,
  busy,
  onSelectAll,
  onCopy,
  onMove,
  onDuplicate,
  onRename,
  onDelete,
  onDone,
}: {
  count: number;
  busy: boolean;
  onSelectAll: () => void;
  onCopy: () => void;
  onMove: () => void;
  onDuplicate: () => void;
  onRename: () => void;
  onDelete: () => void;
  onDone: () => void;
}) {
  const action = (label: string, name: string, icon: ReactNode, run: () => void, off = false) => (
    <button
      type="button"
      className="btn btn-sm btn-ghost code-select-action"
      aria-label={name}
      title={name}
      disabled={busy || count === 0 || off}
      onClick={run}
    >
      {icon}
      <span>{label}</span>
    </button>
  );
  return (
    <section className="code-select-bar" aria-label={t('Selected files')}>
      <div className="code-select-head">
        <span aria-live="polite">{tx('{count} selected', { count: <strong>{count}</strong> })}</span>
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
      <div className="code-select-actions">
        {action(t('Copy'), t('Copy to…'), <Copy className="icon" aria-hidden />, onCopy)}
        {action(t('Move'), t('Move to…'), <FolderInput className="icon" aria-hidden />, onMove)}
        {action(t('Duplicate'), t('Duplicate'), <CopyPlus className="icon" aria-hidden />, onDuplicate)}
        {action(t('Rename'), t('Rename'), <PencilLine className="icon" aria-hidden />, onRename, count > 1)}
        {action(t('Delete'), t('Delete'), <Trash2 className="icon" aria-hidden />, onDelete)}
      </div>
    </section>
  );
}
