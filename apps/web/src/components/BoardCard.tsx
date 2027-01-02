import type { Run, Ticket } from '@emberline/protocol';
import { Check } from 'lucide-react';
import { type DragEvent } from 'react';
import { issueHref } from '../issueImport';
import {
  overlapWaitingFor,
  overlapWaitingLabel,
  overlapWaitingTitle,
  waitingLabel,
  waitingTitle,
} from '../ticketDeps';
import { clockTime, statusName } from '../runStatus';
import { PRIORITY_LABELS } from '../taskFilter';
import { personaMeta } from './PersonaBadge';
import { StatusLabel } from './RunStatus';
import './board/board.css';
import './label-field.css';
import { t } from '../i18n';

function conflictCardLabel(lastEvent: string | null | undefined): string | null {
  if (lastEvent === 'conflict_auto_resolved') return t('conflict solved');
  if (lastEvent === 'conflict_resolver_started') return t('resolving conflicts');
  if (lastEvent === 'conflict_heal_failed') return t('conflict');
  return null;
}

/** The issue a ticket was imported from: `#123` linking to it, its labels, whether it is closed or needs triage. */
export function IssueChips({ external }: { external: Ticket['external'] }) {
  if (!external) return null;
  const href = issueHref(external.url);
  return (
    <div className="card-issue">
      {href ? (
        <a
          className="badge badge-soft mono issue-chip"
          href={href}
          target="_blank"
          rel="noopener noreferrer"
          onClick={(e) => e.stopPropagation()}
          onKeyDown={(e) => e.stopPropagation()}
        >
          #{external.number}
        </a>
      ) : (
        <span className="badge badge-soft mono">#{external.number}</span>
      )}
      {external.triage && <span className="badge badge-warn">{t('needs triage')}</span>}
      {external.changed && <span className="badge badge-warn">{t('issue edited')}</span>}
      {external.state === 'closed' && <span className="badge badge-soft">{t('closed')}</span>}
      {external.labels.map((l) => (
        <span key={l} className="badge badge-soft card-issue-label">
          {l}
        </span>
      ))}
    </div>
  );
}

/** Selection mode: a click (shift-click for a range) or Enter/Space picks the card instead of opening it. */
export interface CardSelection {
  selected: boolean;
  onToggle: (range: boolean) => void;
}

export function TicketCard({
  ticket,
  run,
  dragging,
  dropBefore,
  selection,
  onOpen,
  onDragStart,
  onDragOver,
}: {
  ticket: Ticket;
  run: Run | undefined;
  dragging: boolean;
  dropBefore: boolean;
  selection?: CardSelection;
  onOpen: () => void;
  onDragStart: (e: DragEvent<HTMLLIElement>) => void;
  onDragOver: (e: DragEvent<HTMLLIElement>) => void;
}) {
  const overlapWait = overlapWaitingFor(ticket);
  // In Done the column says so already.
  const finished = ticket.status === 'done' && run?.status.kind === 'done';
  const conflictNote = conflictCardLabel(run?.lastEvent);
  // What the rest of the card shows, for whoever hears it.
  const spoken = [
    `${ticket.key} ${ticket.title}`,
    ticket.priority !== 1 && t('Priority: {level}', { level: PRIORITY_LABELS[ticket.priority] ?? '' }),
    run && !finished && statusName(run.status),
    conflictNote,
    ticket.labels.length > 0 && t('Labels: {list}', { list: ticket.labels.join(', ') }),
    waitingLabel(ticket.blockedBy),
    ticket.startAt && t('Starts by itself: {time}', { time: clockTime(ticket.startAt) }),
    overlapWait && overlapWaitingLabel(overlapWait),
  ]
    .filter(Boolean)
    .join(', ');
  const activate = (range: boolean) => (selection ? selection.onToggle(range) : onOpen());
  return (
    <>
      {dropBefore && <li className="drop-marker" aria-hidden="true" />}
      <li
        id={`ticket-${ticket.key}`}
        className={`card prio-${ticket.priority}${dragging ? ' dragging' : ''}${run?.status.kind === 'needs_you' ? ' card-needs-you' : ''}${selection ? ' card-selectable' : ''}${selection?.selected ? ' card-selected' : ''}`}
        draggable={!selection}
        onClick={(e) => activate(e.shiftKey)}
        onDragStart={onDragStart}
        onDragOver={onDragOver}
      >
        <div className="card-top">
          {selection && (
            <span className="card-check" aria-hidden="true">
              {selection.selected && <Check className="icon" />}
            </span>
          )}
          <span className="card-key mono">{ticket.key}</span>
          {ticket.persona !== 'coder' && (
            <span className="card-persona">{personaMeta(ticket.persona).label}</span>
          )}
          {/* Normal is what a task is; only the others are worth a word. */}
          {ticket.priority !== 1 && <span className="card-prio">{PRIORITY_LABELS[ticket.priority]}</span>}
        </div>
        {/* Its press goes up to the card, all of which can be pressed. */}
        <button
          type="button"
          className="card-title"
          role={selection ? 'checkbox' : undefined}
          aria-checked={selection ? selection.selected : undefined}
          aria-label={spoken}
        >
          {ticket.title}
        </button>
        {ticket.labels.length > 0 && (
          <ul className="card-labels" aria-hidden="true">
            {ticket.labels.map((label) => (
              <li key={label} className="badge">
                {label}
              </li>
            ))}
          </ul>
        )}
        <IssueChips external={ticket.external} />
        {waitingLabel(ticket.blockedBy) && (
          <span className="card-waiting" title={waitingTitle(ticket.blockedBy)}>
            {waitingLabel(ticket.blockedBy)}
          </span>
        )}
        {ticket.startAt && (
          <span className="card-waiting">
            {t('Starts by itself: {time}', { time: clockTime(ticket.startAt) })}
          </span>
        )}
        {overlapWait && (
          <span
            className="card-waiting card-overlap-wait"
            tabIndex={0}
            title={overlapWaitingTitle(overlapWait)}
            aria-label={overlapWaitingTitle(overlapWait).replace(/\n/g, ', ')}
          >
            {overlapWaitingLabel(overlapWait)}
          </span>
        )}
        {run && (conflictNote || !finished) && (
          <div className="card-foot">
            {!finished && <StatusLabel status={run.status} />}
            {conflictNote && <span className="card-conflict-note">{conflictNote}</span>}
          </div>
        )}
      </li>
    </>
  );
}
