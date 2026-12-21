import type { AgentPersona, PermissionMode, Ticket } from '@emberline/protocol';
import { overlapWaitingFor, overlapWaitingLabel } from '../../ticketDeps';
import { modeHint, PermissionModePicker } from '../PermissionModePicker';
import { PersonaPicker } from '../PersonaBadge';
import { Disclosure } from '../ui/Disclosure';

/** Starting the task: who works on it, and what it still waits for. */
export function DrawerStartSection({
  ticket,
  again,
  persona,
  onPersona,
  permissionMode,
  onPermissionMode,
  confirming,
  busy,
  disabled,
  onStart,
}: {
  ticket: Ticket;
  /** The task has a run already. */
  again: boolean;
  persona: AgentPersona;
  onPersona: (value: AgentPersona) => void;
  permissionMode: PermissionMode;
  onPermissionMode: (value: PermissionMode) => void;
  /** Start was asked for while the task waits for others. */
  confirming: boolean;
  busy: boolean;
  disabled: boolean;
  onStart: () => void;
}) {
  const blocked = ticket.blockedBy.length > 0;
  const overlap = overlapWaitingFor(ticket);
  return (
    <section className="drawer-section" aria-label="Start">
      <Disclosure label="Options">
        <div className="drawer-advanced">
          <span className="drawer-label">Persona</span>
          <PersonaPicker value={persona} onChange={onPersona} />
          <span className="drawer-label">Permission mode</span>
          <PermissionModePicker value={permissionMode} onChange={onPermissionMode} />
          <p className="muted small">{modeHint(permissionMode)}</p>
        </div>
      </Disclosure>
      <div className="run-form-foot">
        {blocked ? (
          <span className="muted small" role={confirming ? 'alert' : undefined}>
            {confirming ? 'Still waiting for ' : 'Waiting for '}
            {ticket.blockedBy.map((b) => b.key).join(', ')}.
          </span>
        ) : overlap ? (
          <span className="muted small">{overlapWaitingLabel(overlap)}.</span>
        ) : (
          <span />
        )}
        <button
          id="drawer-start"
          type="button"
          className={`btn btn-sm${again ? '' : ' btn-primary'}`}
          disabled={disabled}
          onClick={onStart}
        >
          {busy ? 'Starting…' : confirming && blocked ? 'Start anyway' : again ? 'Start a new run' : 'Start'}
        </button>
      </div>
    </section>
  );
}
