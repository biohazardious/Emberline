import {
  type AgentPersona,
  BULK_TICKET_LIMIT,
  type BulkTicketBody,
  type BulkTicketFailure,
  type BulkTicketResult,
  type TicketStatus,
} from '@emberline/protocol';
import { Trash2, X } from 'lucide-react';
import { useEffect, useState } from 'react';
import { api, errorMessage } from '../api';
import type { BoardSelection } from '../boardSelection';
import { PRIORITY_LABELS } from '../boardFilter';
import { personaList } from './PersonaBadge';
import { t, tServer, tx } from '../i18n';

interface Props {
  projectId: string;
  columns: readonly { status: TicketStatus; label: string }[];
  selection: BoardSelection;
  onApplied: (result: BulkTicketResult) => void;
  onExit: () => void;
}

type BarState =
  | { kind: 'idle' }
  | { kind: 'confirm_delete' }
  | { kind: 'busy' }
  | { kind: 'error'; message: string }
  | { kind: 'skipped'; failed: readonly BulkTicketFailure[] };

/**
 * The board's selection toolbar: move, reprioritise, reassign or delete every picked ticket in one
 * request. Escape leaves selection mode; tickets the server refused stay picked with their reason.
 */
export function BoardBulkBar({ projectId, columns, selection, onApplied, onExit }: Props) {
  const [state, setState] = useState<BarState>({ kind: 'idle' });
  const count = selection.length;
  const busy = state.kind === 'busy';
  const disabled = busy || count === 0;

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented) return;
      const target = event.target;
      if (target instanceof HTMLElement && target.closest('[role="dialog"]')) return;
      if (state.kind === 'confirm_delete') setState({ kind: 'idle' });
      else onExit();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [onExit, state.kind]);

  const apply = async (body: BulkTicketBody) => {
    setState({ kind: 'busy' });
    try {
      const result = await api<BulkTicketResult>(`/api/projects/${projectId}/tickets/bulk`, 'POST', body);
      setState(result.failed.length > 0 ? { kind: 'skipped', failed: result.failed } : { kind: 'idle' });
      onApplied(result);
    } catch (e) {
      setState({ kind: 'error', message: errorMessage(e) });
    }
  };

  const ids = [...selection];

  return (
    <section className="bulk-bar" aria-label={t('Bulk ticket actions')}>
      <div className="bulk-bar-row">
        <span className="bulk-bar-count" aria-live="polite">
          {tx('{count} selected', { count: <strong>{count}</strong> })}
          {count >= BULK_TICKET_LIMIT && (
            <span className="bulk-bar-hint"> {t('(limit {BULK_TICKET_LIMIT})', { BULK_TICKET_LIMIT })}</span>
          )}
        </span>

        <label className="bulk-bar-field">
          <span>{t('Move to')}</span>
          <select
            className="input"
            value=""
            disabled={disabled}
            onChange={(e) => {
              const status = columns.find((c) => c.status === e.target.value)?.status;
              if (status) void apply({ action: 'move', ids, status });
            }}
          >
            <option value="" disabled>
              {t('Column…')}
            </option>
            {columns.map((c) => (
              <option key={c.status} value={c.status}>
                {c.label}
              </option>
            ))}
          </select>
        </label>

        <label className="bulk-bar-field">
          <span>{t('Priority')}</span>
          <select
            className="input"
            value=""
            disabled={disabled}
            onChange={(e) => {
              const priority = PRIORITY_LABELS.findIndex((p) => p === e.target.value);
              if (priority !== -1) void apply({ action: 'priority', ids, priority });
            }}
          >
            <option value="" disabled>
              {t('Set…')}
            </option>
            {PRIORITY_LABELS.map((p) => (
              <option key={p} value={p}>
                {p}
              </option>
            ))}
          </select>
        </label>

        <label className="bulk-bar-field">
          <span>{t('Persona')}</span>
          <select
            className="input"
            value=""
            disabled={disabled}
            onChange={(e) => {
              const persona: AgentPersona | undefined = personaList().find(
                (p) => p.id === e.target.value,
              )?.id;
              if (persona) void apply({ action: 'persona', ids, persona });
            }}
          >
            <option value="" disabled>
              {t('Assign…')}
            </option>
            {personaList().map((p) => (
              <option key={p.id} value={p.id}>
                {p.label}
              </option>
            ))}
          </select>
        </label>

        {state.kind === 'confirm_delete' ? (
          <span className="bulk-bar-confirm" role="group" aria-label={t('Confirm delete')}>
            <span>
              {count === 1 ? t('Delete {count} ticket?', { count }) : t('Delete {count} tickets?', { count })}
            </span>
            <button
              type="button"
              className="btn btn-sm danger"
              autoFocus
              onClick={() => void apply({ action: 'delete', ids })}
            >
              {t('Delete')}
            </button>
            <button type="button" className="btn btn-sm btn-ghost" onClick={() => setState({ kind: 'idle' })}>
              {t('Cancel')}
            </button>
          </span>
        ) : (
          <button
            type="button"
            className="btn btn-sm"
            disabled={disabled}
            onClick={() => setState({ kind: 'confirm_delete' })}
          >
            <Trash2 className="icon" aria-hidden /> {t('Delete')}
          </button>
        )}

        {busy && (
          <span className="bulk-bar-hint" role="status">
            {t('Applying…')}
          </span>
        )}

        <button
          type="button"
          className="btn btn-sm btn-ghost bulk-bar-exit"
          onClick={onExit}
          aria-label={t('Leave selection mode')}
        >
          <X className="icon" aria-hidden /> {t('Done')}
        </button>
      </div>

      {state.kind === 'error' && (
        <p className="bulk-bar-error" role="alert">
          {t('Nothing changed: {message}', { message: state.message })}
        </p>
      )}
      {state.kind === 'skipped' && (
        <div className="bulk-bar-skipped" role="alert">
          <p>{t('{count} skipped (still selected):', { count: state.failed.length })}</p>
          <ul>
            {state.failed.map((f) => (
              <li key={f.id}>
                <span className="mono">{f.key ?? f.id}</span> {tServer(f.message)}
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  );
}
