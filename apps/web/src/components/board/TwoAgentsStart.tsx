import type { AgentPersona, Ticket, TwoAgentsChoice } from '@emberline/protocol';
import { useState } from 'react';
import { t } from '../../i18n';
import { type AgentModel, AgentModelFields, useEnabledAgents } from '../composer/AgentModelFields';
import { StartNotice, useStartCheck } from '../composer/StartNotice';
import { Disclosure } from '../ui/Disclosure';

function Side({
  label,
  value,
  onChange,
  persona,
  ticket,
}: {
  label: string;
  value: AgentModel;
  onChange: (value: AgentModel) => void;
  persona: AgentPersona;
  ticket: Ticket;
}) {
  const check = useStartCheck({ persona, ...value, ticketId: ticket.id, projectId: ticket.projectId });
  return (
    <fieldset className="two-agents-side">
      <legend>{label}</legend>
      <div className="task-options">
        <AgentModelFields value={value} onChange={onChange} required />
      </div>
      {check.data && <StartNotice check={check.data} onRefresh={check.refresh} />}
    </fieldset>
  );
}

function Form({
  ticket,
  persona,
  busy,
  disabled,
  onStart,
}: {
  ticket: Ticket;
  persona: AgentPersona;
  busy: boolean;
  disabled: boolean;
  onStart: (agents: [TwoAgentsChoice, TwoAgentsChoice]) => void;
}) {
  const enabled = useEnabledAgents();
  const [picked, setPicked] = useState<[AgentModel?, AgentModel?]>([]);
  const first = picked[0] ?? { agent: enabled[0], model: 'auto' };
  const second = picked[1] ?? { agent: enabled[1] ?? enabled[0], model: 'auto' };
  const same = first.agent === second.agent && first.model === second.model;
  const side = { persona, ticket };
  return (
    <div className="two-agents-start">
      <p className="muted small">
        {t(
          'Both do the whole task, each on a branch of its own, and you keep the better result. This uses about twice the tokens.',
        )}
      </p>
      <Side {...side} label={t('First agent')} value={first} onChange={(v) => setPicked([v, second])} />
      <Side {...side} label={t('Second agent')} value={second} onChange={(v) => setPicked([first, v])} />
      {same && enabled.length > 0 && (
        <p className="muted small">{t('Choose two different agents, or two models of one agent.')}</p>
      )}
      <button
        id="drawer-start-two"
        type="button"
        className="btn btn-sm"
        disabled={disabled || same || !first.agent || !second.agent}
        onClick={() =>
          onStart([
            { agent: first.agent!, model: first.model },
            { agent: second.agent!, model: second.model },
          ])
        }
      >
        {busy ? t('Starting…') : t('Start both agents')}
      </button>
    </div>
  );
}

/** A person's choice for this one task: two agents do it side by side. */
export function TwoAgentsStart(props: Parameters<typeof Form>[0]) {
  return (
    <Disclosure label={t('Let two agents try it')}>
      <Form {...props} />
    </Disclosure>
  );
}
