import {
  type AgentPersona,
  BULK_TICKET_LIMIT,
  type BulkTicketBody,
  type BulkTicketFailure,
  type BulkTicketResult,
  labelKey,
  type Ticket,
  TICKET_LABEL_LENGTH_MAX,
  type TicketStatus,
} from '@emberline/protocol';
import { Trash2, X } from 'lucide-react';
import { useEffect, useState } from 'react';
import { api, errorMessage } from '../api';
import type { BoardSelection } from '../boardSelection';
import { labelsOf } from '../boardFilter';
import { PRIORITY_LABELS, sortedLabels } from '../taskFilter';
import { personaList } from './PersonaBadge';
import { Select } from './ui/Select';
import { t, tServer, tx } from '../i18n';

interface Props {
  projectId: string;
  columns: readonly { status: TicketStatus; label: string }[];
  selection: BoardSelection;
  /** The whole board: its labels are what can be given. */
  tickets: readonly Ticket[];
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
export function BoardBulkBar({ projectId, columns, selection, tickets, onApplied, onExit }: Props) {
  const [state, setState] = useState<BarState>({ kind: 'idle' });
  /** The text of a label that is not on the board yet, while it is typed. */
  const [newLabel, setNewLabel] = useState<string>();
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
  const picked = tickets.filter((ticket) => selection.includes(ticket.id));
  const worn = sortedLabels(picked.flatMap((ticket) => ticket.labels));
  const missing = sortedLabels(tickets.flatMap(labelsOf)).filter(
    (label) => !picked.every((ticket) => ticket.labels.some((l) => labelKey(l) === labelKey(label))),
  );
  const addNew = () => {
    const label = newLabel?.replace(/[\s,]+/g, ' ').trim();
    if (!label || disabled) return;
    setNewLabel(undefined);
    void apply({ action: 'add_label', ids, label });
  };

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
          <Select
            className="input"
            value=""
            disabled={disabled}
            onChange={(chosen) => {
              const status = columns.find((c) => c.status === chosen)?.status;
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
          </Select>
        </label>

        <label className="bulk-bar-field">
          <span>{t('Priority')}</span>
          <Select
            className="input"
            value=""
            disabled={disabled}
            onChange={(chosen) => {
              const priority = PRIORITY_LABELS.findIndex((p) => p === chosen);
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
          </Select>
        </label>

        <label className="bulk-bar-field">
          <span>{t('Persona')}</span>
          <Select
            className="input"
            value=""
            disabled={disabled}
            onChange={(chosen) => {
              const persona: AgentPersona | undefined = personaList().find((p) => p.id === chosen)?.id;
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
          </Select>
        </label>

        {newLabel === undefined ? (
          <label className="bulk-bar-field">
            <span>{t('Label')}</span>
            <Select
              className="input"
              value=""
              disabled={disabled}
              onChange={(chosen) => {
                if (chosen === 'new') setNewLabel('');
                const [action, label] = [
                  chosen.slice(0, chosen.indexOf(':')),
                  chosen.slice(chosen.indexOf(':') + 1),
                ];
                if (action === 'add_label' || action === 'remove_label') void apply({ action, ids, label });
              }}
            >
              <option value="" disabled>
                {t('Set…')}
              </option>
              <option value="new">{t('New label…')}</option>
              {missing.length > 0 && (
                <optgroup label={t('Add')}>
                  {missing.map((label) => (
                    <option key={label} value={`add_label:${label}`}>
                      {label}
                    </option>
                  ))}
                </optgroup>
              )}
              {worn.length > 0 && (
                <optgroup label={t('Remove')}>
                  {worn.map((label) => (
                    <option key={label} value={`remove_label:${label}`}>
                      {label}
                    </option>
                  ))}
                </optgroup>
              )}
            </Select>
          </label>
        ) : (
          <span className="bulk-bar-field">
            <input
              className="input"
              aria-label={t('New label')}
              placeholder={t('New label')}
              maxLength={TICKET_LABEL_LENGTH_MAX}
              enterKeyHint="done"
              autoFocus
              value={newLabel}
              onChange={(e) => setNewLabel(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') addNew();
                if (e.key !== 'Escape') return;
                // Only this field closes, not the selection.
                e.preventDefault();
                setNewLabel(undefined);
              }}
            />
            <button
              type="button"
              className="btn btn-sm"
              disabled={disabled || !newLabel.trim()}
              onClick={addNew}
            >
              {t('Add')}
            </button>
            <button type="button" className="btn btn-sm btn-ghost" onClick={() => setNewLabel(undefined)}>
              {t('Cancel')}
            </button>
          </span>
        )}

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
