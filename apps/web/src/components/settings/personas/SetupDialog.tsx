import {
  activePersonas,
  buildPersonaSetup,
  PERSONA_SETUPS,
  type PersonaRouteMap,
  type PersonaSetup,
  type ReadyAgent,
  type Route,
  setupAvailable,
  type SuggestedSetup,
} from '@emberline/protocol';
import { Gauge, Layers, type LucideIcon, PiggyBank, Rocket, Server, Sparkles, Split } from 'lucide-react';
import { useId, useState } from 'react';
import { api, errorMessage } from '../../../api';
import { t } from '../../../i18n';
import { personaMeta } from '../../PersonaBadge';
import { Modal } from '../../ui/Modal';
import { sameRouteChain } from '../settingsDraft';
import { ChainSummary } from './ChainSummary';
import { PersonaMark } from './PersonaMark';
import { RadioGroup } from '../../ui/RadioGroup';

const SETUPS: Record<PersonaSetup, { label: string; hint: string; icon: LucideIcon }> = {
  balanced: {
    label: t('Balanced'),
    hint: t('Each persona gets a model as strong as its work needs.'),
    icon: Gauge,
  },
  quality: {
    label: t('Best quality'),
    hint: t('One step stronger everywhere. Reaches limits sooner.'),
    icon: Rocket,
  },
  saving: {
    label: t('Save usage'),
    hint: t('One step lighter everywhere. Your limits last longer.'),
    icon: PiggyBank,
  },
  split: {
    label: t('Split the work'),
    hint: t('Checks and design go to other agents than the code.'),
    icon: Split,
  },
  local: {
    label: t('My own models'),
    hint: t('Everything runs on your own servers.'),
    icon: Server,
  },
  fallbacks: {
    label: t('Add fallbacks'),
    hint: t('First agents stay. The other ones take over behind them.'),
    icon: Layers,
  },
};

const WISHES = [
  t('Use Claude for code and other agents for the rest'),
  t('Keep usage low, quality only where it matters'),
  t('Always have a fallback on another agent'),
];

interface Proposal {
  routes: PersonaRouteMap;
  reasons: Record<string, string>;
  /** The model that suggested it. */
  by?: string;
}

/** Sets the agents of all personas at once: from a preset or an AI's suggestion, shown before it is used. */
export function SetupDialog({
  start,
  routes,
  ready,
  onUse,
  onClose,
}: {
  /** `ai`, or the preset that is open first. */
  start: 'ai' | PersonaSetup;
  routes: PersonaRouteMap;
  ready: readonly ReadyAgent[];
  onUse: (routes: PersonaRouteMap) => void;
  onClose: () => void;
}) {
  const ai = start === 'ai';
  const wishId = useId();
  const preset = (setup: PersonaSetup): Proposal => ({
    routes: buildPersonaSetup(setup, { personas: activePersonas(), routes, agents: ready }),
    reasons: {},
  });
  const [picked, setPicked] = useState<PersonaSetup | undefined>(
    !ai && setupAvailable(start, ready) ? start : undefined,
  );
  const [proposal, setProposal] = useState<Proposal | undefined>(() => (picked ? preset(picked) : undefined));
  const [skipped, setSkipped] = useState<ReadonlySet<string>>(() => new Set());
  const [wish, setWish] = useState('');
  const [asking, setAsking] = useState(false);
  const [error, setError] = useState<string>();

  const show = (next: Proposal) => {
    setSkipped(new Set());
    setProposal(next);
  };
  const ask = async () => {
    setAsking(true);
    setError(undefined);
    try {
      const said = await api<SuggestedSetup>('/api/personas/suggest-setup', 'POST', { wish });
      show({
        by: said.by,
        routes: Object.fromEntries(said.choices.map((c) => [c.persona, c.chain])),
        reasons: Object.fromEntries(said.choices.map((c) => [c.persona, c.reason])),
      });
    } catch (e) {
      setError(errorMessage(e));
    }
    setAsking(false);
  };

  const personas = activePersonas();
  const chainNow = (id: string): Route[] => routes[id] ?? [];
  const changes = proposal
    ? personas.flatMap(({ id }) => {
        const next = proposal.routes[id];
        return next && !sameRouteChain(next, chainNow(id)) ? [{ id, next }] : [];
      })
    : [];
  const same = proposal ? personas.filter((p) => !changes.some((c) => c.id === p.id)) : [];
  const chosen = changes.filter((c) => !skipped.has(c.id));
  const toggle = (id: string) =>
    setSkipped((prev) => {
      const next = new Set(prev);
      if (!next.delete(id)) next.add(id);
      return next;
    });

  return (
    <Modal id="persona-setup" title={ai ? t('Suggest with AI') : t('Presets')} onClose={onClose}>
      {ai ? (
        <form
          className="persona-wish"
          onSubmit={(e) => {
            e.preventDefault();
            void ask();
          }}
        >
          <p className="muted">
            {t('An AI looks at your personas, your agents and their limits, and picks who does what.')}
          </p>
          <div className="persona-field">
            <label htmlFor={wishId}>{t('What matters to you? You can leave this empty.')}</label>
            <textarea
              id={wishId}
              className="input"
              rows={2}
              maxLength={500}
              value={wish}
              disabled={asking}
              onChange={(e) => setWish(e.target.value)}
            />
          </div>
          <div className="persona-wishes">
            {WISHES.map((text) => (
              <button key={text} type="button" disabled={asking} onClick={() => setWish(text)}>
                {text}
              </button>
            ))}
          </div>
          <div className="modal-actions">
            <button type="submit" className={`btn${proposal ? '' : ' btn-primary'}`} disabled={asking}>
              <Sparkles className={`icon${asking ? ' persona-thinking' : ''}`} aria-hidden="true" />
              {asking ? t('Thinking…') : proposal ? t('Suggest again') : t('Suggest')}
            </button>
            {asking && (
              <span className="muted" role="status">
                {t('This can take a minute or two.')}
              </span>
            )}
          </div>
        </form>
      ) : (
        <RadioGroup className="persona-setups" aria-label={t('Presets')}>
          {PERSONA_SETUPS.map((setup) => {
            const { label, hint, icon: Icon } = SETUPS[setup];
            const available = setupAvailable(setup, ready);
            return (
              <button
                key={setup}
                type="button"
                role="radio"
                aria-checked={picked === setup}
                disabled={!available}
                className="persona-setup"
                data-setup={setup}
                onClick={() => {
                  setPicked(setup);
                  show(preset(setup));
                }}
              >
                <Icon className="persona-setup-icon" aria-hidden="true" />
                <strong>{label}</strong>
                <span className="muted">
                  {available
                    ? hint
                    : setup === 'local'
                      ? t('Needs a model under Local models.')
                      : setup === 'split'
                        ? t('Needs a second agent that is signed in.')
                        : t('Needs an agent that is signed in.')}
                </span>
              </button>
            );
          })}
        </RadioGroup>
      )}
      {error && (
        <p className="form-error" role="alert">
          {error}
        </p>
      )}
      {proposal && !asking && (
        <section className="persona-preview" aria-label={t('What changes')}>
          <h3>
            {t('What changes')}
            {proposal.by && <span className="muted">{t('Suggested by {name}', { name: proposal.by })}</span>}
          </h3>
          {changes.length === 0 ? (
            <p className="muted">{t('Nothing: your personas are already set up like this.')}</p>
          ) : (
            <ul>
              {changes.map(({ id, next }) => (
                <li key={id} className={skipped.has(id) ? 'persona-skipped' : undefined}>
                  <label>
                    <input type="checkbox" checked={!skipped.has(id)} onChange={() => toggle(id)} />
                    <PersonaMark id={id} />
                    <strong>{personaMeta(id).label}</strong>
                  </label>
                  <ChainSummary chain={next} ready={ready} />
                  {proposal.reasons[id] && <p className="muted">{proposal.reasons[id]}</p>}
                </li>
              ))}
            </ul>
          )}
          {changes.length > 0 && same.length > 0 && (
            <p className="muted">
              {t('Stays as it is: {names}', { names: same.map((p) => personaMeta(p.id).label).join(', ') })}
            </p>
          )}
          {changes.length > 0 && (
            <div className="modal-actions persona-preview-actions">
              <button
                type="button"
                className="btn btn-primary"
                disabled={chosen.length === 0}
                onClick={() => {
                  onUse({ ...routes, ...Object.fromEntries(chosen.map((c) => [c.id, c.next])) });
                  onClose();
                }}
              >
                {t('Use this setup')}
              </button>
              <span className="muted">{t('You can still change it before you save.')}</span>
            </div>
          )}
        </section>
      )}
    </Modal>
  );
}
