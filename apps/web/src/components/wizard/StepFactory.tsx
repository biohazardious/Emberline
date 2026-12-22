import {
  type AgentId,
  type AgentPersona,
  type FactorySettings,
  PROJECT_GATE_KEYS,
  PROVIDER_REGISTRY,
  type Route,
} from '@emberline/protocol';
import type { Dispatch, MouseEvent } from 'react';
import { Link } from 'wouter';
import { GATE_LABELS, gateChoice } from '../../projectSettings';
import { GateRadios } from '../ProjectSettingsPanel';
import { Disclosure } from '../ui/Disclosure';
import { choiceLabel, gateOptions, isImport, type WizardAction, type WizardState } from './wizardLogic';
import { t, tx } from '../../i18n';

/** The personas the created tickets start with. */
const CHAIN_PERSONAS: { id: AgentPersona; label: string; runs: string }[] = [
  { id: 'architect', label: t('Architect'), runs: t('Bootstrap and Deploy tickets') },
  { id: 'product_owner', label: t('Product owner'), runs: '[Factory] ticket' },
  { id: 'coder', label: t('Coder'), runs: t('the tickets the product owner writes') },
];

const routeLabel = (r: Route) =>
  `${PROVIDER_REGISTRY[r.agent as AgentId]?.shortLabel ?? r.agent}, ${r.model}${r.credential === 'login' ? '' : ` (${r.credential})`}`;

export function StepFactory({
  state,
  dispatch,
  factory,
  factoryError,
  onEditDeploy,
  onSettings,
}: {
  state: WizardState;
  dispatch: Dispatch<WizardAction>;
  factory: FactorySettings | undefined;
  factoryError: string | null;
  /** Jumps to the Stack step with the deploy row focused. */
  onEditDeploy: () => void;
  /** Leaving for Settings closes the wizard, after the same confirm as Close; the draft stays to restore. */
  onSettings: (e: MouseEvent) => void;
}) {
  const imported = isImport(state.source);
  const verb = imported ? t('Import') : t('Create');
  const startOptions = [
    {
      value: true,
      label: t('{verb} and start factory', { verb }),
      hint: imported
        ? t('Starts a [Factory] ticket from the vision.')
        : t('Starts the Bootstrap ticket now.'),
    },
    {
      value: false,
      label: imported ? t('Import only') : t('Create only'),
      hint: imported
        ? t('Adopts the project without starting a run.')
        : t('Creates tickets without starting.'),
    },
  ];

  return (
    <div className="wizard-step">
      <section className="wizard-section" aria-labelledby="wizard-gates-title">
        <h4 id="wizard-gates-title" className="wizard-legend">
          {t('Gates')}
        </h4>
        {factoryError && (
          <p className="muted small" role="alert">
            {t("Couldn't load the global gate values ({factoryError}).", { factoryError })}
          </p>
        )}
        <ul className="gate-list">
          {PROJECT_GATE_KEYS.map((key, i) => (
            <li key={key} className="gate-row">
              <div>
                <span id={`wizard-gate-${key}`}>{GATE_LABELS[key].label}</span>
                <p className="muted small">{GATE_LABELS[key].hint}</p>
              </div>
              <span data-autofocus={i === 0 ? '' : undefined} className="wizard-gate-radios">
                <GateRadios
                  name={`wizard-gate-${key}`}
                  labelledBy={`wizard-gate-${key}`}
                  options={gateOptions(factory, key)}
                  value={gateChoice(state.gates, key)}
                  disabled={false}
                  onChange={(choice) => dispatch({ type: 'gate', key, choice })}
                />
              </span>
            </li>
          ))}
        </ul>
        <Disclosure label={t('Details')}>
          <p>
            {t(
              'Inherit follows the global setting in Settings, including later changes to it. Gates are stored in Emberline, never in the repository.',
            )}
          </p>
        </Disclosure>
      </section>

      <section className="wizard-section" aria-labelledby="wizard-deploy-title">
        <h4 id="wizard-deploy-title" className="wizard-legend">
          {t('Deploy target')}
        </h4>
        <div className="wizard-readonly">
          <span>{choiceLabel('deploy', state.choices.deploy)}</span>
          <button
            type="button"
            className="btn btn-sm btn-ghost"
            onClick={onEditDeploy}
            aria-label={t('Edit the deploy target')}
          >
            {t('Edit')}
          </button>
        </div>
        <Disclosure label={t('Details')}>
          <p>
            {state.choices.deploy === 'none'
              ? t('No deploy ticket.')
              : imported
                ? t('Recorded in the project files; the agent prepares it when you ask.')
                : t(
                    'A Deploy ticket after Bootstrap prepares config and docs for it, with no credentials in the repository.',
                  )}
          </p>
        </Disclosure>
      </section>

      <fieldset className="wizard-fieldset">
        <legend className="wizard-legend">{t('Start mode')}</legend>
        <div className="wizard-cards wizard-cards-2">
          {startOptions.map((o) => (
            <label key={String(o.value)} className="wizard-card">
              <input
                type="radio"
                name="wizard-start"
                checked={state.startFactory === o.value}
                onChange={() => dispatch({ type: 'field', field: 'startFactory', value: o.value })}
              />
              <span className="wizard-card-title">{o.label}</span>
              <span className="wizard-card-hint">{o.hint}</span>
            </label>
          ))}
        </div>
      </fieldset>

      {imported ? (
        <div className="field">
          <label htmlFor="wizard-import-vision">
            {state.startFactory ? t('Vision') : t('Vision (optional)')}
          </label>
          <textarea
            id="wizard-import-vision"
            className="input wizard-textarea"
            rows={4}
            maxLength={4000}
            aria-describedby="wizard-import-vision-hint"
            value={state.vision}
            onChange={(e) => dispatch({ type: 'field', field: 'vision', value: e.target.value })}
          />
          <p id="wizard-import-vision-hint" className="muted small">
            {t('What to build next in this repository (required to start the factory).')}
          </p>
        </div>
      ) : (
        state.startFactory &&
        !state.vision.trim() && (
          <p className="muted small">
            {t(
              'Without a vision only the Bootstrap ticket runs; add one on the Type step to get a [Factory] ticket.',
            )}
          </p>
        )
      )}

      <section className="wizard-section" aria-labelledby="wizard-routes-title">
        <h4 id="wizard-routes-title" className="wizard-legend">
          {t('Routes')}
        </h4>
        <p className="muted small">
          {tx('Global persona routing, <link>Change them in Settings</link>', {
            link: <Link href="/settings" onClick={onSettings} />,
          })}
        </p>
        <Disclosure label={t('Details')}>
          {factory ? (
            <dl className="wizard-routes">
              {CHAIN_PERSONAS.filter((p) => !imported || p.id !== 'architect').map((p) => (
                <div key={p.id}>
                  <dt>
                    {p.label} <span className="muted">{p.runs}</span>
                  </dt>
                  <dd className="mono">
                    {(factory.personaRoutes[p.id] ?? []).map(routeLabel).join(' → ') || t('Not set')}
                  </dd>
                </div>
              ))}
            </dl>
          ) : (
            !factoryError && <p className="muted small">{t('Loading the routes…')}</p>
          )}
        </Disclosure>
      </section>
    </div>
  );
}
