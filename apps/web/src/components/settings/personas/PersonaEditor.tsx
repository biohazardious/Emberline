import {
  activePersonas,
  type CreatePersonaBody,
  type FactorySettings,
  type Persona,
  PersonaBase,
  type UpdatePersonaBody,
} from '@emberline/protocol';
import { type FormEvent, useState } from 'react';
import { api, errorMessage } from '../../../api';
import { t } from '../../../i18n';
import { useKeptForm } from '../../../keptDrafts';
import { personaMeta } from '../../PersonaBadge';
import { Select } from '../../ui/Select';
import { Modal } from '../../ui/Modal';
import { RadioGroup } from '../../ui/RadioGroup';

interface Fields {
  label: string;
  shortLabel: string;
  hint: string;
  instructions: string;
  strength: number;
  basedOn: PersonaBase;
}

const STRENGTHS = [1, 2, 3, 4, 5] as const;

const asBase = (persona: Persona): PersonaBase =>
  persona.basedOn === 'product_owner' ? 'coder' : persona.basedOn;

const BLANK: Fields = {
  label: '',
  shortLabel: '',
  hint: '',
  instructions: '',
  strength: 4,
  basedOn: 'coder',
};

const fieldsOf = (persona: Persona): Fields => ({
  label: persona.label,
  shortLabel: persona.shortLabel,
  hint: persona.hint,
  instructions: persona.instructions,
  strength: persona.strength,
  basedOn: asBase(persona),
});

/** A copy under a name of its own, for the person to change. */
const copyOf = (persona: Persona): Fields => ({
  ...fieldsOf(persona),
  label: t('{name} copy', { name: personaMeta(persona.id).label }).slice(0, 40),
  shortLabel: '',
});

/** Where what is typed for a persona is kept. */
export const personaForm = (id: string) => `settings/routing/${id}`;

/** Adds a persona or changes one. Saved with its own button; the agents on the page stay a draft. */
export function PersonaEditor({
  persona,
  copy,
  onSaved,
  onClose,
}: {
  /** The one to change; absent to add one. */
  persona?: Persona;
  /** What a new one starts from. */
  copy?: Persona;
  onSaved: (settings: FactorySettings) => void;
  onClose: () => void;
}) {
  // Escape and the X keep what was typed; Cancel drops it.
  const form = useKeptForm(personaForm(persona?.id ?? (copy ? `copy-${copy.id}` : 'new')), {
    ...(persona ? fieldsOf(persona) : copy ? copyOf(copy) : BLANK),
    source: copy?.id ?? '',
  });
  const { source, ...fields } = form.values;
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const { set } = form;
  const sources = activePersonas().filter((p) => p.basedOn !== 'product_owner');

  const startFrom = (id: string) => {
    const from = sources.find((p) => p.id === id);
    // A name already typed is the person's; the rest comes from the persona picked.
    const next = from ? copyOf(from) : BLANK;
    set({ ...next, source: id, label: fields.label || next.label, shortLabel: fields.shortLabel });
  };

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setBusy(true);
    setError(undefined);
    const { shortLabel, basedOn, ...rest } = fields;
    try {
      if (persona) {
        const body: UpdatePersonaBody = {
          ...rest,
          ...(shortLabel.trim() && { shortLabel }),
          ...(!persona.builtIn && { basedOn }),
        };
        onSaved(await api<FactorySettings>(`/api/personas/${persona.id}`, 'PATCH', body));
      } else {
        const body: CreatePersonaBody = {
          ...rest,
          basedOn,
          ...(shortLabel.trim() && { shortLabel }),
          ...(source && { copyOf: source }),
        };
        onSaved(await api<FactorySettings>('/api/personas', 'POST', body));
      }
      form.forget();
      onClose();
    } catch (e) {
      setError(errorMessage(e));
      setBusy(false);
    }
  };

  return (
    <Modal
      id="persona-editor"
      title={persona ? t('Edit {name}', { name: personaMeta(persona.id).label }) : t('Add a persona')}
      onClose={onClose}
    >
      <form className="persona-form" onSubmit={(e) => void submit(e)}>
        {!persona && (
          <label className="persona-field">
            <span>{t('Start from')}</span>
            <Select className="input" value={source} onChange={(chosen) => startFrom(chosen)}>
              <option value="">{t('An empty persona')}</option>
              {sources.map((p) => (
                <option key={p.id} value={p.id}>
                  {personaMeta(p.id).label}
                </option>
              ))}
            </Select>
          </label>
        )}
        <div className="persona-form-names">
          <label className="persona-field">
            <span>{t('Name')}</span>
            <input
              className="input"
              value={fields.label}
              maxLength={40}
              required
              autoFocus
              placeholder={t('Docs writer')}
              onChange={(e) => set({ label: e.target.value })}
            />
          </label>
          <label className="persona-field">
            <span>{t('Short name')}</span>
            <input
              className="input"
              value={fields.shortLabel}
              maxLength={8}
              placeholder={t('From the name')}
              onChange={(e) => set({ shortLabel: e.target.value })}
            />
          </label>
        </div>
        <label className="persona-field">
          <span>{t('What it is for')}</span>
          <input
            className="input"
            value={fields.hint}
            maxLength={200}
            placeholder={t('Writes and updates the documentation')}
            onChange={(e) => set({ hint: e.target.value })}
          />
          <small className="muted">
            {t('Shown when you pick a persona. The agent that plans work reads it too.')}
          </small>
        </label>
        <label className="persona-field">
          <span>{t('Instructions')}</span>
          <textarea
            className="input persona-instructions"
            value={fields.instructions}
            maxLength={10_000}
            rows={7}
            required={!persona?.builtIn}
            placeholder={t('Tell the agent how to work, what to look after and what to leave alone.')}
            onChange={(e) => set({ instructions: e.target.value })}
          />
          <small className="muted">
            {persona?.builtIn
              ? t('Its agent reads this before each task. Empty it to go back to the original text.')
              : t('Its agent reads this before each task.')}
          </small>
        </label>
        <fieldset className="persona-field">
          <legend>{t('Model strength')}</legend>
          <RadioGroup className="segmented" aria-label={t('Model strength')}>
            {STRENGTHS.map((n) => (
              <button
                key={n}
                type="button"
                role="radio"
                aria-checked={fields.strength === n}
                className={fields.strength === n ? 'active' : ''}
                onClick={() => set({ strength: n })}
              >
                {n}
              </button>
            ))}
          </RadioGroup>
          <small className="muted">
            {t('How strong a model presets and AI suggestions pick for it. 5 is the strongest.')}
          </small>
        </fieldset>
        {!persona?.builtIn && (
          <label className="persona-field">
            <span>{t('Works like')}</span>
            <Select
              className="input"
              value={fields.basedOn}
              onChange={(chosen) => set({ basedOn: PersonaBase.parse(chosen) })}
            >
              {PersonaBase.options.map((id) => (
                <option key={id} value={id}>
                  {personaMeta(id).label}
                </option>
              ))}
            </Select>
            <small className="muted">
              {t('Decides when its tasks come in a plan and how they are checked.')}
            </small>
          </label>
        )}
        {error && (
          <p className="form-error" role="alert">
            {error}
          </p>
        )}
        <div className="modal-actions">
          <button type="submit" className="btn btn-primary" disabled={busy}>
            {busy ? t('Saving…') : persona ? t('Save') : t('Add persona')}
          </button>
          <button
            type="button"
            className="btn btn-ghost"
            onClick={() => {
              form.forget();
              onClose();
            }}
          >
            {t('Cancel')}
          </button>
        </div>
      </form>
    </Modal>
  );
}
