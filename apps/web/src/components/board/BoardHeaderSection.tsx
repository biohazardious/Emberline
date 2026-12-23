import type { Ticket, TicketExportFormat } from '@emberline/protocol';
import { Download, FolderGit2, ListChecks, Sparkles } from 'lucide-react';
import { useMemo, useState } from 'react';
import { Link } from 'wouter';
import { api, errorMessage } from '../../api';
import { ticketFacts } from '../../boardFilter';
import { useAutoStart } from '../../hooks/useAutoStart';
import { useNewTask } from '../../newTask';
import { BOARD_COLUMNS } from '../../boardColumns';
import { BoardExportMenu } from '../BoardExportMenu';
import { TaskFilterFields } from '../TaskFilterFields';
import { MoreMenu, type MoreMenuItem } from '../ui/MoreMenu';
import { PageHeader } from '../ui/PageHeader';
import { Switch } from '../ui/Switch';
import type { BoardCtx } from './boardMeta';
import { t, tx } from '../../i18n';

export function BoardHeaderSection({ ctx }: { ctx: BoardCtx }) {
  const { projectId, project, tickets, canSeed, bulkSelection, patchTicket, setError, latestRun } = ctx;
  const newTask = useNewTask();
  const [seeding, setSeeding] = useState(false);
  const [exportFormat, setExportFormat] = useState<TicketExportFormat | null>(null);
  const total = tickets?.length ?? 0;
  const facts = useMemo(
    () => (tickets ?? []).map((ticket) => ticketFacts(ticket, latestRun.get(ticket.id))),
    [tickets, latestRun],
  );

  const seedTickets = async () => {
    setSeeding(true);
    setError(undefined);
    try {
      const res = await api<{ created: Ticket[] }>(`/api/projects/${projectId}/seed-tickets`, 'POST');
      for (const t of res.created) patchTicket(t);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setSeeding(false);
    }
  };

  const items: MoreMenuItem[] = [];
  if (total > 0) {
    items.push({
      id: 'board-select-mode',
      label: bulkSelection.active ? t('Stop selecting') : t('Select tasks'),
      description: t('Move, prioritise or delete several at once'),
      icon: <ListChecks className="icon" aria-hidden />,
      onSelect: () => bulkSelection.setActive(!bulkSelection.active),
    });
  }
  if (project) {
    items.push(
      {
        id: 'import-issues',
        label: t('Import issues'),
        icon: <FolderGit2 className="icon" aria-hidden />,
        onSelect: ctx.openImport,
      },
      ...(['csv', 'json'] as const).map((format) => ({
        id: `export-${format}`,
        label: t('Export {format}', { format: format.toUpperCase() }),
        icon: <Download className="icon" aria-hidden />,
        onSelect: () => setExportFormat(format),
      })),
    );
  }
  if (canSeed) {
    items.push({
      id: 'seed-backlog',
      label: seeding ? t('Adding…') : t('Add starter tasks'),
      icon: <Sparkles className="icon" aria-hidden />,
      disabled: seeding,
      onSelect: () => void seedTickets(),
    });
  }

  return (
    <PageHeader
      className="board-header"
      title={t('Board')}
      actions={
        <>
          <button
            type="button"
            className="btn btn-sm btn-primary phone-only"
            onClick={() => newTask({ projectId })}
          >
            {t('New task')}
          </button>
          {items.length > 0 && <MoreMenu items={items} ariaLabel={t('Board actions')} />}
        </>
      }
    >
      <div className="board-bar">
        {(total > 0 || ctx.filterActive) && (
          <TaskFilterFields
            id="board-search"
            searchLabel={t('Task search')}
            tasks={facts}
            filter={ctx.filter}
            onChange={ctx.updateFilter}
          />
        )}
        {tickets && (
          <span className="muted board-total" role="status">
            {ctx.filterActive
              ? t('{filteredCount} of {total} tasks', { filteredCount: ctx.filteredCount, total })
              : total === 1
                ? t('{total} task', { total })
                : t('{total} tasks', { total })}
          </span>
        )}
        <AutoStartSwitch projectId={projectId} onError={setError} />
      </div>
      {project && (
        <BoardExportMenu
          projectId={project.id}
          columns={BOARD_COLUMNS}
          tickets={tickets}
          openFormat={exportFormat}
          onClose={() => setExportFormat(null)}
          hideTrigger
        />
      )}
    </PageHeader>
  );
}

function AutoStartSwitch({
  projectId,
  onError,
}: {
  projectId: string;
  onError: (message: string | undefined) => void;
}) {
  const { state, set } = useAutoStart(projectId);
  const [busy, setBusy] = useState(false);
  if (!state) return null;
  if (!state.available) {
    return (
      <p className="board-auto-start muted">
        {tx('Automatic starts are off in <link>Settings</link>.', {
          link: <Link href="/settings?tab=checks" />,
        })}
      </p>
    );
  }
  const change = async (enabled: boolean) => {
    setBusy(true);
    onError(undefined);
    try {
      await set(enabled);
    } catch (err) {
      onError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="board-auto-start">
      <Switch
        id="board-auto-start"
        checked={state.enabled}
        disabled={busy}
        onChange={(enabled) => void change(enabled)}
        label={t('Start ready tasks automatically')}
      />
    </div>
  );
}
