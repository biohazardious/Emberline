import type { Ticket } from '@emberline/protocol';
import { X } from 'lucide-react';
import { useRef, useState } from 'react';
import { useModalFocus } from '../hooks/useModalFocus';
import { IssueImportTab } from './issueImport/IssueImportTab';
import { IssueSyncTab } from './issueImport/IssueSyncTab';
import './board/board-ux.css';
import { TabList } from './ui/RadioGroup';
import { t } from '../i18n';

type Tab = 'import' | 'sync';

export { IssueImportTab, IssueSyncTab };

export function IssueImportDialog({
  projectId,
  projectName,
  onClose,
  onImported,
}: {
  projectId: string;
  projectName: string;
  onClose: () => void;
  /** Called with the tickets an import created, so the board shows them at once. */
  onImported?: (tickets: Ticket[]) => void;
}) {
  const [tab, setTab] = useState<Tab>('import');

  const dialogRef = useRef<HTMLElement>(null);
  useModalFocus(dialogRef, onClose);

  return (
    <div className="drawer-backdrop" onClick={onClose}>
      <aside
        ref={dialogRef}
        className="drawer drawer-wide issue-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="issue-dialog-title"
        onClick={(e) => e.stopPropagation()}
      >
        <header className="drawer-head">
          <div className="issue-dialog-head-main">
            <h2 id="issue-dialog-title" className="issue-dialog-title">
              {t('Import issues')}
            </h2>
            <span className="badge badge-soft">{projectName}</span>
          </div>
          <button type="button" className="icon-btn" aria-label={t('Close')} onClick={onClose}>
            <X className="icon" aria-hidden />
          </button>
        </header>
        <TabList className="segmented" aria-label={t('Issue import')}>
          {(['import', 'sync'] as const).map((id) => (
            <button
              key={id}
              type="button"
              role="tab"
              aria-selected={tab === id}
              className={tab === id ? 'active' : ''}
              onClick={() => setTab(id)}
            >
              {id === 'import' ? t('Import') : t('Sync')}
            </button>
          ))}
        </TabList>
        {tab === 'import' ? (
          <IssueImportTab projectId={projectId} onImported={onImported} />
        ) : (
          <IssueSyncTab projectId={projectId} />
        )}
      </aside>
    </div>
  );
}
