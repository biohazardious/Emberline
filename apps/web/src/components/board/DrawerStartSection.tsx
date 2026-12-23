import {
  type AgentPersona,
  isBrowserCheck,
  type PermissionMode,
  type TestAccountChoice,
  type Ticket,
  type TwoAgentsChoice,
} from '@emberline/protocol';
import { blockerName, overlapWaitingFor, overlapWaitingLabel } from '../../ticketDeps';
import { StartNotice, useStartCheck } from '../composer/StartNotice';
import { TestAccountField } from '../composer/TestAccountField';
import { modeHint, PermissionModePicker } from '../PermissionModePicker';
import { PersonaPicker } from '../PersonaBadge';
import { Disclosure } from '../ui/Disclosure';
import { TwoAgentsStart } from './TwoAgentsStart';
import { t } from '../../i18n';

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
  busyTwo,
  onStartTwo,
  onTestAccount,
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
  busyTwo: boolean;
  onStartTwo: (agents: [TwoAgentsChoice, TwoAgentsChoice]) => void;
  /** Saves which test account a check of the app signs in with. */
  onTestAccount: (choice: TestAccountChoice) => void;
}) {
  const check = useStartCheck({ persona, ticketId: ticket.id, projectId: ticket.projectId });
  const blocked = ticket.blockedBy.length > 0;
  const overlap = overlapWaitingFor(ticket);
  // A plan's result is a list of tasks and a check's is a report: there are no two versions to choose from.
  const checksApp = isBrowserCheck({ title: ticket.title, prompt: ticket.body });
  const suitsTwo = persona !== 'product_owner' && !ticket.title.startsWith('[Factory]') && !checksApp;
  return (
    <section className="drawer-section" aria-label={t('Start')}>
      <Disclosure label={t('Options')}>
        <div className="drawer-advanced">
          <span className="drawer-label">{t('Persona')}</span>
          <PersonaPicker value={persona} onChange={onPersona} />
          <span className="drawer-label">{t('Permission mode')}</span>
          <PermissionModePicker value={permissionMode} onChange={onPermissionMode} />
          <p className="muted small">{modeHint(permissionMode)}</p>
        </div>
      </Disclosure>
      {checksApp && (
        <TestAccountField
          projectId={ticket.projectId}
          value={ticket.testAccount}
          onChange={onTestAccount}
          disabled={disabled}
        />
      )}
      {suitsTwo && !blocked && (
        <TwoAgentsStart
          ticket={ticket}
          persona={persona}
          busy={busyTwo}
          disabled={disabled}
          onStart={onStartTwo}
        />
      )}
      {check.data && !blocked && <StartNotice check={check.data} onRefresh={check.refresh} />}
      <div className="run-form-foot">
        {blocked ? (
          <span className="muted small" role={confirming ? 'alert' : undefined}>
            {confirming ? t('Still waiting for ') : t('Waiting for ')}
            {ticket.blockedBy.map(blockerName).join(', ')}.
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
          {busy
            ? t('Starting…')
            : confirming && blocked
              ? t('Start anyway')
              : again
                ? t('Start a new run')
                : t('Start')}
        </button>
      </div>
    </section>
  );
}
