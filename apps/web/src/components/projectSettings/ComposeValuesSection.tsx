import type { ComposeValuesResponse, MissingComposeValue, Project } from '@emberline/protocol';
import { useQueryClient } from '@tanstack/react-query';
import { type FormEvent, useEffect, useRef, useState } from 'react';
import { useSearch } from 'wouter';
import { api, errorMessage } from '../../api';
import { askedValues, looksSecret, randomValue, valuesToEnter } from '../../composeValues';
import { useApi } from '../../hooks/useApi';
import { t } from '../../i18n';
import { saySaved } from '../../savedNotice';
import { SettingRow } from '../ui/SettingRow';

function ValuesForm({
  fields,
  onSave,
  onCancel,
}: {
  /** The variables to fill in; none: the person names one. */
  fields: readonly MissingComposeValue[];
  onSave: (values: { name: string; value: string }[]) => Promise<void>;
  onCancel?: () => void;
}) {
  const [typed, setTyped] = useState<Record<string, string>>({});
  const [ownName, setOwnName] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const own = fields.length === 0;
  const shown = own ? [{ name: '', hint: null }] : fields;

  const save = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(undefined);
    try {
      await onSave(shown.map(({ name }) => ({ name: name || ownName.trim(), value: typed[name] ?? '' })));
    } catch (err) {
      setError(errorMessage(err));
    }
    setBusy(false);
  };

  return (
    <form className="test-account-form compose-values-form" autoComplete="off" onSubmit={(e) => void save(e)}>
      {own && (
        <label>
          {t('Name of the variable')}
          <input
            className="input mono"
            autoFocus
            required
            maxLength={100}
            placeholder="API_TOKEN"
            autoCapitalize="none"
            spellCheck={false}
            value={ownName}
            onChange={(e) => setOwnName(e.target.value)}
          />
        </label>
      )}
      {shown.map(({ name, hint }) => (
        <div key={name} className="compose-value-field">
          <label>
            {own ? t('Value') : <span className="mono">{name}</span>}
            <input
              className="input mono"
              required
              maxLength={4000}
              autoComplete="off"
              autoCapitalize="none"
              spellCheck={false}
              value={typed[name] ?? ''}
              onChange={(e) => setTyped((v) => ({ ...v, [name]: e.target.value }))}
            />
          </label>
          {hint && <p className="muted small">{t('The file says: {text}', { text: hint })}</p>}
          {looksSecret(name || ownName) && (
            <button
              type="button"
              className="btn btn-sm"
              disabled={busy}
              onClick={() => setTyped((v) => ({ ...v, [name]: randomValue() }))}
            >
              {t('Create a random value')}
            </button>
          )}
        </div>
      ))}
      <p className="muted small">
        {t(
          'Emberline keeps it encrypted, outside Git, and gives it to the containers of the preview. You cannot see it here again. Agents can reach those containers, so use values made for testing.',
        )}
      </p>
      {error && (
        <p className="form-error" role="alert">
          {error}
        </p>
      )}
      <div className="test-account-actions">
        <button type="submit" className="btn btn-sm btn-primary" disabled={busy}>
          {busy ? t('Saving…') : t('Save')}
        </button>
        {onCancel && (
          <button type="button" className="btn btn-sm btn-ghost" disabled={busy} onClick={onCancel}>
            {t('Cancel')}
          </button>
        )}
      </div>
    </form>
  );
}

/** What the project's compose file needs to know before its containers can start. */
export function ComposeValuesSection({ project }: { project: Project }) {
  const optionsUrl = `/api/projects/${project.id}/container-preview`;
  const url = `${optionsUrl}/values`;
  const { data, refresh } = useApi<ComposeValuesResponse>(url, 30_000);
  const queryClient = useQueryClient();
  const asked = askedValues(useSearch());
  /** The saved value being replaced; without a name, a new one. */
  const [editing, setEditing] = useState<{ name: string | null } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const section = useRef<HTMLElement>(null);
  const loaded = data !== undefined;
  const sentHere = asked.length > 0;
  useEffect(() => {
    if (sentHere && loaded) section.current?.scrollIntoView?.({ block: 'start' });
  }, [sentHere, loaded]);

  if (!data || (!data.file && data.saved.length === 0 && !sentHere)) return null;
  const needed = valuesToEnter(data, asked);

  const show = async (next: ComposeValuesResponse) => {
    queryClient.setQueryData(['api', url], next);
    // The preview box above reads the file with these values.
    await queryClient.invalidateQueries({ queryKey: ['api', optionsUrl] });
  };
  const save = async (values: { name: string; value: string }[]) => {
    await show(await api<ComposeValuesResponse>(url, 'PUT', { values }));
    saySaved();
    setEditing(null);
  };
  const remove = async (name: string) => {
    setBusy(true);
    setError(undefined);
    try {
      await show(await api<ComposeValuesResponse>(`${url}/${encodeURIComponent(name)}`, 'DELETE'));
    } catch (err) {
      setError(errorMessage(err));
      await refresh().catch(() => undefined);
    }
    setBusy(false);
  };

  return (
    <section ref={section} className="project-settings-section" aria-labelledby="compose-values-title">
      <div className="project-settings-section-head">
        <h3 id="compose-values-title" className="project-settings-section-title">
          {t('Values for the containers')}
        </h3>
        {needed.length === 0 && !editing && (
          <button type="button" className="btn btn-sm" onClick={() => setEditing({ name: null })}>
            {t('Add a value')}
          </button>
        )}
      </div>
      {needed.length > 0 ? (
        <>
          <p className="banner banner-warn" role="alert">
            {needed.length === 1
              ? t('The containers cannot start yet: the project asks for a value that nobody has entered.')
              : t(
                  'The containers cannot start yet: the project asks for {n} values that nobody has entered.',
                  {
                    n: needed.length,
                  },
                )}
          </p>
          <ValuesForm key={needed.map((m) => m.name).join(' ')} fields={needed} onSave={save} />
        </>
      ) : (
        <p className="muted small">
          {t(
            'Passwords, tokens and other values that the compose file asks for and that do not belong in Git.',
          )}
        </p>
      )}
      {editing && (
        <ValuesForm
          key={editing.name}
          fields={editing.name ? [{ name: editing.name, hint: null }] : []}
          onSave={save}
          onCancel={() => setEditing(null)}
        />
      )}
      {data.saved
        .filter((v) => v.hasValue && v.name !== editing?.name)
        .map(({ name }) => (
          <SettingRow
            key={name}
            className="test-account-row"
            label={<span className="mono">{name}</span>}
            summary={t('Saved')}
            control={
              <>
                <button
                  type="button"
                  className="btn btn-sm"
                  aria-label={t('Replace the value of {name}', { name })}
                  disabled={busy}
                  onClick={() => setEditing({ name })}
                >
                  {t('Replace')}
                </button>
                <button
                  type="button"
                  className="btn btn-sm btn-ghost"
                  aria-label={t('Remove the value of {name}', { name })}
                  disabled={busy}
                  onClick={() => void remove(name)}
                >
                  {t('Remove')}
                </button>
              </>
            }
          />
        ))}
      {error && (
        <p className="form-error" role="alert">
          {error}
        </p>
      )}
    </section>
  );
}
