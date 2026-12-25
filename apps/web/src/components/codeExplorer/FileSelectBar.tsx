import { Copy, CopyPlus, FolderInput, PencilLine, Trash2 } from 'lucide-react';
import { t } from '../../i18n';
import { SelectAction, SelectBar } from '../ui/SelectBar';

/** What can be done with the files picked on Code. */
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
  const off = busy || count === 0;
  return (
    <SelectBar count={count} onSelectAll={onSelectAll} onDone={onDone}>
      <SelectAction
        label={t('Copy')}
        name={t('Copy to…')}
        icon={<Copy className="icon" aria-hidden />}
        disabled={off}
        onClick={onCopy}
      />
      <SelectAction
        label={t('Move')}
        name={t('Move to…')}
        icon={<FolderInput className="icon" aria-hidden />}
        disabled={off}
        onClick={onMove}
      />
      <SelectAction
        label={t('Duplicate')}
        icon={<CopyPlus className="icon" aria-hidden />}
        disabled={off}
        onClick={onDuplicate}
      />
      <SelectAction
        label={t('Rename')}
        icon={<PencilLine className="icon" aria-hidden />}
        disabled={off || count > 1}
        onClick={onRename}
      />
      <SelectAction
        label={t('Delete')}
        icon={<Trash2 className="icon" aria-hidden />}
        disabled={off}
        onClick={onDelete}
      />
    </SelectBar>
  );
}
