import {
  type AgentPersona,
  isBrowserCheck,
  type PermissionMode,
  type TestAccountChoice,
  type Ticket,
  type TwoAgentsChoice,
} from '@emberline/protocol';
import { useState } from 'react';
import { clockTime } from '../../runStatus';
import { blockerName, overlapWaitingFor, overlapWaitingLabel } from '../../ticketDeps';
import { type AgentModel, AgentModelFields } from '../composer/AgentModelFields';
import { StartNotice, useStartCheck } from '../composer/StartNotice';
import { TestAccountField } from '../composer/TestAccountField';
import { modeHint, PermissionModePicker } from '../PermissionModePicker';
import { personaMeta, PersonaPicker } from '../PersonaBadge';
import { fieldTime, nextNight, startMoment, StartTimeField } from '../StartTime';
import { Disclosure } from '../ui/Disclosure';
import { TwoAgentsStart } from './TwoAgentsStart';
import { t } from '../../i18n';

/** Starting the task: who works on it, and what it still waits for. */
export function DrawerStartSection({
  ticket,
  again,
  route,
  routeSaved,
  onRoute,
  persona,
  onPersona,
  permissionMode,
  onPermissionMode,
  confirming,
  busy,
  disabled,
  onStart,
  onStartAt,
  busyTwo,
  onStartTwo,
  onTestAccount,
}: {
  ticket: Ticket;
  /** The task has a run already. */
  again: boolean;
  /** The agent and model for this task only. */
  route: AgentModel;
  routeSaved: boolean;
  onRoute: (route: AgentModel) => void;
  persona: AgentPersona;
  onPersona: (value: AgentPersona) => void;
  permissionMode: PermissionMode;
  onPermissionMode: (value: PermissionMode) => void;
  /** Start was asked for while the task waits for others. */
  confirming: boolean;
  busy: boolean;
  disabled: boolean;
  onStart: () => void;
  /** Sets when it starts by itself, or takes that back. */
  onStartAt: (at: string | null) => void;
  busyTwo: boolean;
  onStartTwo: (agents: [TwoAgentsChoice, TwoAgentsChoice]) => void;
  /** Saves which test account a check of the app signs in with. */
  onTestAccount: (choice: TestAccountChoice) => void;
}) {
  const check = useStartCheck({
    persona,
    ...(routeSaved ? { ticketId: ticket.id } : route),
    projectId: ticket.projectId,
  });
  const [time, setTime] = useState<string>();
  const moment = time === undefined ? null : startMoment(time);
  const waits = ticket.status === 'backlog' || ticket.status === 'ready';
  const blocked = ticket.blockedBy.length > 0;
  const overlap = overlapWaitingFor(ticket);
  // A plan's result is a list of tasks and a check's is a report: there are no two versions to choose from.
  const checksApp = isBrowserCheck({ title: ticket.title, prompt: ticket.body });
  const suitsTwo = persona !== 'product_owner' && !ticket.title.startsWith('[Factory]') && !checksApp;
  return (
    <section className="drawer-section" aria-label={t('Start')}>
      <Disclosure label={t('Options')}>
        <div className="drawer-advanced">
          <div className="task-options">
            <AgentModelFields value={route} onChange={onRoute} />
          </div>
          <span className="drawer-label">{t('Persona')}</span>
          <PersonaPicker value={persona} onChange={onPersona} />
          <p className="muted small">{personaMeta(persona).hint}</p>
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
      {ticket.startAt && time === undefined && (
        <p className="start-time" role="status">
          <span>{t('Starts by itself: {time}.', { time: clockTime(ticket.startAt) })}</span>
          <button
            type="button"
            className="btn btn-sm"
            disabled={disabled}
            onClick={() => setTime(fieldTime(new Date(ticket.startAt!)))}
          >
            {t('Change')}
          </button>
          <button
            id="drawer-start-at-clear"
            type="button"
            className="btn btn-sm"
            disabled={disabled}
            onClick={() => onStartAt(null)}
          >
            {t('Do not start it by itself')}
          </button>
        </p>
      )}
      {time !== undefined && (
        <div className="start-time">
          <StartTimeField id="drawer-start-at" value={time} onChange={setTime} disabled={disabled} />
          <button
            type="button"
            className="btn btn-sm btn-primary"
            disabled={disabled || !moment}
            onClick={() => {
              onStartAt(moment);
              setTime(undefined);
            }}
          >
            {t('Start at this time')}
          </button>
          <button type="button" className="btn btn-sm" onClick={() => setTime(undefined)}>
            {t('Cancel')}
          </button>
        </div>
      )}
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
        {waits && !ticket.startAt && time === undefined && (
          <button
            id="drawer-start-later"
            type="button"
            className="btn btn-sm btn-ghost"
            disabled={disabled}
            onClick={() => setTime(nextNight())}
          >
            {t('Start at a time…')}
          </button>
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
