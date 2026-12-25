import {
  type CreateModelEndpointBody,
  ENDPOINT_KINDS,
  type EndpointKind,
  type ModelEndpoint,
  type UpdateModelEndpointBody,
} from '@emberline/protocol';
import { useKeptForm } from '../../../keptDrafts';
import { type FormEvent, useState } from 'react';
import { api, errorMessage } from '../../../api';
import { Select } from '../../ui/Select';
import { t } from '../../../i18n';

const KINDS = Object.entries(ENDPOINT_KINDS) as [EndpointKind, (typeof ENDPOINT_KINDS)[EndpointKind]][];

/**
 * A name beside a password looks like a sign-in, and browsers put Emberline's own password there.
 * They leave a `new-password` field empty; password managers need these to stay away.
 */
const NOT_A_SIGN_IN = {
  'data-1p-ignore': true,
  'data-bwignore': true,
  'data-lpignore': 'true',
  'data-form-type': 'other',
};

/** Where what is typed for a server, or for a new one, is kept. */
export const endpointForm = (id = 'new') => `settings/local-models/${id}`;

/** Adds a server, or changes one. Its saved key is never shown: an empty field keeps it. */
export function EndpointForm({
  endpoint,
  onDone,
  onCancel,
}: {
  endpoint?: ModelEndpoint;
  onDone: (saved: ModelEndpoint) => void;
  onCancel?: () => void;
}) {
  const form = useKeptForm(endpointForm(endpoint?.id), {
    kind: endpoint?.kind ?? ('ollama' as EndpointKind),
    name: endpoint?.name ?? '',
    baseUrl: endpoint?.baseUrl ?? '',
    removeKey: false,
    maxParallel: endpoint?.maxParallel ?? 1,
  });
  const { kind, name, baseUrl, removeKey, maxParallel } = form.values;
  const [apiKey, setApiKey] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setBusy(true);
    setError(undefined);
    const label = name.trim() || ENDPOINT_KINDS[kind].label;
    try {
      if (endpoint) {
        const body: UpdateModelEndpointBody = {
          name: label,
          baseUrl,
          maxParallel,
          ...(removeKey ? { apiKey: '' } : apiKey ? { apiKey } : {}),
        };
        const saved = await api<ModelEndpoint>(`/api/model-endpoints/${endpoint.id}`, 'PATCH', body);
        form.forget();
        onDone(saved);
      } else {
        const body: CreateModelEndpointBody = {
          name: label,
          kind,
          baseUrl,
          maxParallel,
          ...(apiKey ? { apiKey } : {}),
        };
        const added = await api<ModelEndpoint>('/api/model-endpoints', 'POST', body);
        form.forget();
        onDone(added);
      }
    } catch (e) {
      setError(errorMessage(e));
      setBusy(false);
    }
  };

  return (
    <form className="form local-form" onSubmit={(e) => void submit(e)}>
      {!endpoint && (
        <label className="field">
          {t('Server software')}
          <Select
            className="input"
            value={kind}
            onChange={(chosen) => form.set({ kind: chosen as EndpointKind })}
          >
            {KINDS.map(([id, { label }]) => (
              <option key={id} value={id}>
                {label}
              </option>
            ))}
          </Select>
        </label>
      )}
      <label className="field">
        {t('Address')}
        <input
          className="input mono"
          required
          inputMode="url"
          autoComplete="off"
          autoCapitalize="none"
          spellCheck={false}
          placeholder={ENDPOINT_KINDS[kind].exampleUrl}
          value={baseUrl}
          onChange={(e) => form.set({ baseUrl: e.target.value })}
        />
        <span className="muted">
          {t(
            "Use the computer's address on your network. Agents run in a container, where localhost is the container itself.",
          )}
        </span>
      </label>
      <label className="field">
        {t('Name')}
        <input
          className="input"
          name="model-server-name"
          maxLength={40}
          {...NOT_A_SIGN_IN}
          autoComplete="off"
          placeholder={ENDPOINT_KINDS[kind].label}
          value={name}
          onChange={(e) => form.set({ name: e.target.value })}
        />
      </label>
      <label className="field">
        {t('Key, if the server asks for one')}
        <input
          className="input"
          type="password"
          name="model-server-key"
          {...NOT_A_SIGN_IN}
          autoComplete="new-password"
          disabled={removeKey}
          placeholder={endpoint?.keyConfigured ? t('Saved. Type to replace it.') : ''}
          value={apiKey}
          onChange={(e) => setApiKey(e.target.value)}
        />
      </label>
      {endpoint?.keyConfigured && (
        <label className="local-check">
          <input
            type="checkbox"
            checked={removeKey}
            onChange={(e) => form.set({ removeKey: e.target.checked })}
          />
          {t('Remove the saved key')}
        </label>
      )}
      <label className="field">
        {t('Tasks at the same time')}
        <input
          className="input local-number"
          type="number"
          min={1}
          max={8}
          value={maxParallel}
          onChange={(e) => form.set({ maxParallel: Number(e.target.value) })}
        />
        <span className="muted">
          {t('Most home computers manage one. These tasks take none of the places for cloud agents.')}
        </span>
      </label>
      {error && (
        <p className="form-error" role="alert">
          {error}
        </p>
      )}
      <div className="form-actions">
        <button type="submit" className="btn btn-sm btn-primary" disabled={busy || !baseUrl.trim()}>
          {endpoint ? t('Save server') : busy ? t('Adding…') : t('Add and test')}
        </button>
        {onCancel && (
          <button
            type="button"
            className="btn btn-sm btn-ghost"
            onClick={() => {
              form.forget();
              onCancel();
            }}
          >
            {t('Cancel')}
          </button>
        )}
      </div>
    </form>
  );
}
