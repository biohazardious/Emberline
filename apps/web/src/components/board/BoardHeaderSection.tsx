import type { Ticket, TicketExportFormat } from '@emberline/protocol';
import { Download, FolderGit2, ListChecks, Sparkles } from 'lucide-react';
import { useState } from 'react';
import { Link } from 'wouter';
import { api, errorMessage } from '../../api';
import { useAutoStart } from '../../hooks/useAutoStart';
import { useNewTask } from '../../newTask';
import { BOARD_COLUMNS } from '../BoardCard';
import { BoardExportMenu } from '../BoardExportMenu';
import { MoreMenu, type MoreMenuItem } from '../ui/MoreMenu';
import { PageHeader } from '../ui/PageHeader';
import { SearchInput } from '../ui/SearchInput';
import { Switch } from '../ui/Switch';
import type { BoardCtx } from './boardMeta';

export function BoardHeaderSection({ ctx }: { ctx: BoardCtx }) {
  const { projectId, project, tickets, canSeed, bulkSelection, patchTicket, setError } = ctx;
  const newTask = useNewTask();
  const [seeding, setSeeding] = useState(false);
  const [exportFormat, setExportFormat] = useState<TicketExportFormat | null>(null);
  const total = tickets?.length ?? 0;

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
      label: bulkSelection.active ? 'Stop selecting' : 'Select tasks',
      description: 'Move, prioritise or delete several at once',
      icon: <ListChecks className="icon" aria-hidden />,
      onSelect: () => bulkSelection.setActive(!bulkSelection.active),
    });
  }
  if (project) {
    items.push(
      {
        id: 'import-issues',
        label: 'Import issues',
        icon: <FolderGit2 className="icon" aria-hidden />,
        onSelect: ctx.openImport,
      },
      ...(['csv', 'json'] as const).map((format) => ({
        id: `export-${format}`,
        label: `Export ${format.toUpperCase()}`,
        icon: <Download className="icon" aria-hidden />,
        onSelect: () => setExportFormat(format),
      })),
    );
  }
  if (canSeed) {
    items.push({
      id: 'seed-backlog',
      label: seeding ? 'Adding…' : 'Add starter tasks',
      icon: <Sparkles className="icon" aria-hidden />,
      disabled: seeding,
      onSelect: () => void seedTickets(),
    });
  }

  return (
    <PageHeader
      className="board-header"
      title="Board"
      actions={
        <>
          <button
            type="button"
            className="btn btn-sm btn-primary phone-only"
            onClick={() => newTask({ projectId })}
          >
            New task
          </button>
          {items.length > 0 && <MoreMenu items={items} ariaLabel="Board actions" />}
        </>
      }
    >
      <div className="board-bar">
        {(total > 0 || ctx.filterActive) && (
          <SearchInput
            id="board-search"
            className="board-search"
            ariaLabel="Filter tasks"
            placeholder="Filter by text, status, persona or priority"
            value={ctx.filter}
            onChange={ctx.updateFilter}
          />
        )}
        {tickets && (
          <span className="muted board-total" role="status">
            {ctx.filterActive
              ? `${ctx.filteredCount} of ${total} tasks`
              : `${total} ${total === 1 ? 'task' : 'tasks'}`}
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
        Automatic starts are off in <Link href="/settings?tab=automation">Settings</Link>.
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
        label="Start ready tasks automatically"
      />
    </div>
  );
}
