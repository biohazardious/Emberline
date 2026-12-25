import { type FactorySettings, type Persona, type PersonaUse } from '@emberline/protocol';
import { useState } from 'react';
import { api, errorMessage } from '../../../api';
import { useApi } from '../../../hooks/useApi';
import { t } from '../../../i18n';
import { keep } from '../../../keptDrafts';
import { personaList, personaMeta } from '../../PersonaBadge';
import { Select } from '../../ui/Select';
import { Modal } from '../../ui/Modal';
import { personaForm } from './PersonaEditor';

/** Asks who takes over before a persona goes; it can be brought back from the page. */
export function DeletePersona({
  persona,
  onSaved,
  onClose,
}: {
  persona: Persona;
  onSaved: (settings: FactorySettings) => void;
  onClose: () => void;
}) {
  const others = personaList().filter((p) => p.id !== persona.id);
  const [replacement, setReplacement] = useState(
    () =>
      (others.find((p) => p.id === persona.basedOn) ?? others.find((p) => p.id === 'coder'))?.id ?? 'coder',
  );
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const openTasks = useApi<PersonaUse>(`/api/personas/${persona.id}/use`).data?.openTasks ?? 0;
  const { label } = personaMeta(persona.id);

  const remove = async () => {
    setBusy(true);
    setError(undefined);
    try {
      onSaved(await api<FactorySettings>(`/api/personas/${persona.id}`, 'DELETE', { replacement }));
      keep(personaForm(persona.id), null);
      keep(personaForm(`copy-${persona.id}`), null);
      onClose();
    } catch (e) {
      setError(errorMessage(e));
      setBusy(false);
    }
  };

  return (
    <Modal id="delete-persona" title={t('Delete {name}?', { name: label })} onClose={onClose}>
      <p>
        {openTasks === 0
          ? t('No open task uses it. Finished tasks keep its name, and you can restore it later.')
          : openTasks === 1
            ? t(
                '{count} open task moves to the persona you pick. Finished tasks keep its name, and you can restore it later.',
                { count: openTasks },
              )
            : t(
                '{count} open tasks move to the persona you pick. Finished tasks keep its name, and you can restore it later.',
                { count: openTasks },
              )}
      </p>
      <label className="persona-field">
        <span>{t('Who takes over')}</span>
        <Select className="input" value={replacement} onChange={(chosen) => setReplacement(chosen)}>
          {others.map((p) => (
            <option key={p.id} value={p.id}>
              {p.label}
            </option>
          ))}
        </Select>
      </label>
      {error && (
        <p className="form-error" role="alert">
          {error}
        </p>
      )}
      <div className="modal-actions">
        <button type="button" className="btn danger" disabled={busy} onClick={() => void remove()}>
          {busy ? t('Deleting…') : t('Delete persona')}
        </button>
        <button type="button" className="btn btn-ghost" autoFocus onClick={onClose}>
          {t('Cancel')}
        </button>
      </div>
    </Modal>
  );
}
