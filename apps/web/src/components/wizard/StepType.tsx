import { PROJECT_TYPES, presetsForType, VISION_MIN_LENGTH, visionRequired } from '@emberline/protocol';
import {
  Bot,
  Building,
  Cpu,
  FileText,
  Gamepad2,
  Globe,
  Layers,
  type LucideIcon,
  Package,
  Paperclip,
  Smartphone,
  Terminal,
  Zap,
} from 'lucide-react';
import { type ChangeEvent, type Dispatch, useState } from 'react';
import { errorMessage } from '../../api';
import { Disclosure } from '../ui/Disclosure';
import { ReferenceMaterial } from './ReferenceMaterial';
import { nameProblem, type WizardAction, type WizardState } from './wizardLogic';
import { dateLocale, t } from '../../i18n';

const ICONS: Record<string, LucideIcon> = {
  Bot,
  Building,
  Cpu,
  FileText,
  Gamepad2,
  Globe,
  Layers,
  Package,
  Smartphone,
  Terminal,
  Zap,
};

/** Shared by the type step and the import repository step. */
export function NameField({
  state,
  dispatch,
  autoFocus,
}: {
  state: WizardState;
  dispatch: Dispatch<WizardAction>;
  autoFocus?: boolean;
}) {
  const [touched, setTouched] = useState(false);
  const local = touched ? nameProblem(state.name) : null;
  const problem = state.nameError ?? local;
  return (
    <div className="field">
      <label htmlFor="wizard-name">{t('Project name')}</label>
      <input
        id="wizard-name"
        className="input"
        maxLength={80}
        autoComplete="off"
        value={state.name}
        aria-invalid={problem ? true : undefined}
        aria-describedby={problem ? 'wizard-name-error' : undefined}
        data-autofocus={autoFocus ? '' : undefined}
        onBlur={() => setTouched(true)}
        onChange={(e) => dispatch({ type: 'field', field: 'name', value: e.target.value })}
      />
      {problem && (
        <p id="wizard-name-error" className="form-error" role="alert">
          {problem}
        </p>
      )}
    </div>
  );
}

const REFERENCE_DOCS_MAX = 40_000;

const VISION_EXAMPLE = t(
  'A booking site for a small yoga studio: the weekly class schedule, sign-up for a class, and a simple admin page for the teacher.',
);

export function StepType({ state, dispatch }: { state: WizardState; dispatch: Dispatch<WizardAction> }) {
  const presets = state.appType ? presetsForType(state.appType) : [];
  const required = visionRequired(state.presetId, state.choices);
  const visionLength = state.vision.trim().length;
  const [fileError, setFileError] = useState<string | null>(null);
  const hasMaterial =
    state.referenceDocs.trim() !== '' ||
    state.materials.length > 0 ||
    state.referenceUrlsText.trim() !== '' ||
    state.materialsError !== null ||
    state.linksError !== null ||
    state.materialsNotKept.length > 0;
  const [materialOpen, setMaterialOpen] = useState(hasMaterial);

  const attach = async (e: ChangeEvent<HTMLInputElement>) => {
    const files = [...(e.target.files ?? [])];
    e.target.value = '';
    setFileError(null);
    try {
      const parts = await Promise.all(
        files.map(async (f) => `### Reference file: ${f.name}\n\n${(await f.text()).slice(0, 12_000)}`),
      );
      const joined = [state.referenceDocs.trim(), ...parts].filter(Boolean).join('\n\n');
      if (joined.length > REFERENCE_DOCS_MAX)
        setFileError(
          t('Reference docs are limited to {REFERENCE_DOCS_MAX} characters; the end was cut.', {
            REFERENCE_DOCS_MAX: REFERENCE_DOCS_MAX.toLocaleString(dateLocale),
          }),
        );
      dispatch({ type: 'field', field: 'referenceDocs', value: joined.slice(0, REFERENCE_DOCS_MAX) });
    } catch (err) {
      setFileError(t("Couldn't read the file: {error}", { error: errorMessage(err) }));
    }
  };

  return (
    <div className="wizard-step">
      <NameField state={state} dispatch={dispatch} autoFocus={!state.name} />

      <fieldset className="wizard-fieldset">
        <legend className="wizard-legend">{t('Project type')}</legend>
        <div className="wizard-cards wizard-cards-3">
          {PROJECT_TYPES.map((type, i) => {
            const Icon = ICONS[type.icon] ?? Layers;
            const checked = state.appType === type.id;
            return (
              <label key={type.id} className="wizard-card">
                <input
                  type="radio"
                  name="wizard-type"
                  value={type.id}
                  checked={checked}
                  data-autofocus={state.name && (checked || (!state.appType && i === 0)) ? '' : undefined}
                  onChange={() => dispatch({ type: 'appType', appType: type.id })}
                />
                <span className="wizard-card-title">
                  <Icon className="icon" aria-hidden />
                  {t(type.label)}
                </span>
              </label>
            );
          })}
        </div>
        <Disclosure label={t('Details')}>
          <dl className="wizard-preset-details">
            {PROJECT_TYPES.map((type) => (
              <div key={type.id}>
                <dt>{t(type.label)}</dt>
                <dd>{t(type.description)}</dd>
              </div>
            ))}
          </dl>
        </Disclosure>
      </fieldset>

      {state.appType && (
        <fieldset className="wizard-fieldset">
          <legend className="wizard-legend">{t('Preset')}</legend>
          <div className="wizard-cards wizard-cards-2">
            {presets.map((p) => (
              <label key={p.id} className="wizard-card">
                <input
                  type="radio"
                  name="wizard-preset"
                  value={p.id}
                  checked={state.presetId === p.id}
                  onChange={() => dispatch({ type: 'preset', presetId: p.id })}
                />
                <span className="wizard-card-title">{t(p.label)}</span>
                <span className="wizard-card-hint">{t(p.description)}</span>
              </label>
            ))}
          </div>
          <Disclosure label={t('Details')}>
            <dl className="wizard-preset-details">
              {presets.map((p) => (
                <div key={p.id}>
                  <dt>{t(p.label)}</dt>
                  <dd>
                    {t('{bestFor}. Trade-off: {tradeoff}', {
                      bestFor: t(p.bestFor),
                      tradeoff: t(p.tradeoff),
                    })}
                  </dd>
                </div>
              ))}
            </dl>
          </Disclosure>
        </fieldset>
      )}

      <div className="field">
        <label htmlFor="wizard-vision">{required ? t('Vision (required)') : t('Vision')}</label>
        <textarea
          id="wizard-vision"
          className="input wizard-textarea"
          rows={4}
          maxLength={4000}
          aria-required={required || undefined}
          aria-describedby="wizard-vision-hint"
          value={state.vision}
          onChange={(e) => dispatch({ type: 'field', field: 'vision', value: e.target.value })}
        />
        <div id="wizard-vision-hint" className="wizard-vision-hint muted small">
          <p>
            {required
              ? visionLength < VISION_MIN_LENGTH
                ? t(
                    'Describe what the product does and for whom (at least {VISION_MIN_LENGTH} characters, {visionLength} so far).',
                    { VISION_MIN_LENGTH, visionLength },
                  )
                : t(
                    'Describe what the product does and for whom (at least {VISION_MIN_LENGTH} characters).',
                    { VISION_MIN_LENGTH },
                  )
              : t('What the product does and for whom.')}
          </p>
          {required && (
            <Disclosure label={t('Details')}>
              <p>{t('Example: {VISION_EXAMPLE}', { VISION_EXAMPLE })}</p>
            </Disclosure>
          )}
        </div>
      </div>

      <details
        className="wizard-details"
        open={materialOpen}
        onToggle={(e) => setMaterialOpen(e.currentTarget.open)}
      >
        <summary>{t('Reference material (optional)')}</summary>
        <div className="field">
          <label htmlFor="wizard-ref-docs">{t('Reference material for the agents')}</label>
          <textarea
            id="wizard-ref-docs"
            className="input wizard-textarea"
            rows={5}
            maxLength={REFERENCE_DOCS_MAX}
            value={state.referenceDocs}
            onChange={(e) => dispatch({ type: 'field', field: 'referenceDocs', value: e.target.value })}
          />
          <div className="actions">
            <label className="btn btn-sm wizard-file">
              <Paperclip className="icon" aria-hidden />
              {t('Attach .md / .txt / .json / .yaml')}
              <input
                type="file"
                className="wizard-file-input"
                accept=".md,.txt,.json,.yaml,.yml"
                multiple
                onChange={(e) => void attach(e)}
              />
            </label>
            <span className="muted small wizard-char-count">
              {state.referenceDocs.length.toLocaleString(dateLocale)} /{' '}
              {REFERENCE_DOCS_MAX.toLocaleString(dateLocale)}
            </span>
          </div>
          {fileError && (
            <p className="form-error" role="alert">
              {fileError}
            </p>
          )}
        </div>
        <ReferenceMaterial state={state} dispatch={dispatch} />
      </details>
    </div>
  );
}
