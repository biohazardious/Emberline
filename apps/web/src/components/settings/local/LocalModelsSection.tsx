import {
  agentCanUse,
  ENDPOINT_KINDS,
  type EndpointModel,
  type FactorySettings,
  type ModelEndpoint,
} from '@emberline/protocol';
import { useState } from 'react';
import { api, errorMessage } from '../../../api';
import { TOLD_MS, useApi } from '../../../hooks/useApi';
import { useModelEndpoints } from '../../../hooks/useSettingsQueries';
import { contextText, contextTooSmall, modelSummary } from '../../../localModels';
import { timeAgo } from '../../../time';
import { SectionState } from '../../SectionState';
import { MoreMenu } from '../../ui/MoreMenu';
import { isKept, keep } from '../../../keptDrafts';
import { endpointForm, EndpointForm } from './EndpointForm';
import './local-models.css';
import { t, tServer, tx } from '../../../i18n';

/** Servers with your own models: add one, see whether agents can reach it, and what each model can do. */
export function LocalModelsSection() {
  const list = useModelEndpoints();
  const settings = useApi<FactorySettings>('/api/factory/settings', TOLD_MS);
  const [adding, setAdding] = useState(() => isKept(endpointForm()));
  const [testing, setTesting] = useState<string | null>(null);
  const [error, setError] = useState<string>();

  if (!list.data)
    return (
      <SectionState
        loading={list.loading}
        error={list.error}
        onRetry={list.refresh}
        loadingText={t('Loading your model servers…')}
        emptyText={t('No model server yet.')}
        errorPrefix={t('Could not load your model servers')}
        ariaLabel={t('Local models')}
      />
    );

  const test = async (id: string, model?: string) => {
    setTesting(model ? `${id}/${model}` : id);
    setError(undefined);
    try {
      const tested = await api<ModelEndpoint>(
        `/api/model-endpoints/${id}/test`,
        'POST',
        model ? { model } : {},
      );
      await list.refresh();
      // One model is the one to use: find out at once what it can do.
      const only = tested.models.length === 1 ? tested.models[0] : undefined;
      if (!model && only?.toolApis === null) return await test(id, only.name);
    } catch (e) {
      setError(errorMessage(e));
    }
    setTesting(null);
  };

  const servers = list.data;
  const usable = servers.some((s) => s.models.some((m) => agentCanUse('opencode', s.apis, m)));
  const open = adding || servers.length === 0;
  return (
    <section className="local-models" aria-labelledby="local-models-title">
      <header className="local-models-head">
        <div>
          <h2 id="local-models-title" className="settings-own-title">
            {t('Local models')}
          </h2>
          <p className="muted">
            {t(
              'Let agents work with a model on a computer of your own. Your subscriptions and cloud keys are never sent there.',
            )}
          </p>
        </div>
        {!open && (
          <button type="button" className="btn btn-sm" onClick={() => setAdding(true)}>
            {t('Add a server')}
          </button>
        )}
      </header>
      {error && (
        <div className="said">
          <p className="form-error" role="alert">
            {error}
          </p>
        </div>
      )}
      {open && (
        <EndpointForm
          onDone={(added) => {
            setAdding(false);
            void list.refresh().then(() => test(added.id));
          }}
          onCancel={servers.length > 0 ? () => setAdding(false) : undefined}
        />
      )}
      {servers.length > 0 && (
        <ul className="local-servers">
          {servers.map((server) => (
            <Server
              key={server.id}
              server={server}
              testing={testing}
              onTest={test}
              onChanged={list.refresh}
              onError={setError}
            />
          ))}
        </ul>
      )}
      {usable && settings.data && settings.data.defaultAgent !== 'opencode' && (
        <div className="local-default">
          <p>
            {t(
              'New tasks still go to your cloud agent. Pick a local model per task, or use one for all of them.',
            )}
          </p>
          <button
            type="button"
            className="btn btn-sm"
            onClick={() =>
              void api('/api/factory/settings', 'PATCH', { defaultAgent: 'opencode' })
                .then(settings.refresh)
                .catch((e: unknown) => setError(errorMessage(e)))
            }
          >
            {t('Use local models for new tasks')}
          </button>
        </div>
      )}
    </section>
  );
}

function Server({
  server,
  testing,
  onTest,
  onChanged,
  onError,
}: {
  server: ModelEndpoint;
  /** `<server>` or `<server>/<model>` while a test runs. */
  testing: string | null;
  onTest: (id: string, model?: string) => Promise<void>;
  onChanged: () => Promise<unknown>;
  onError: (message: string | undefined) => void;
}) {
  const [editing, setEditing] = useState(() => isKept(endpointForm(server.id)));
  const check = server.lastCheck;
  const state =
    testing === server.id
      ? t('Testing…')
      : !check
        ? t('Not tested yet')
        : check.reachable
          ? t('Answered {timeAgo}', { timeAgo: timeAgo(check.at) })
          : t('Did not answer {timeAgo}', { timeAgo: timeAgo(check.at) });

  const remove = async () => {
    onError(undefined);
    if (!window.confirm(t('Remove {name}? Agents can no longer use its models.', { name: server.name })))
      return;
    try {
      await api(`/api/model-endpoints/${server.id}`, 'DELETE');
      keep(endpointForm(server.id), null);
      await onChanged();
    } catch (e) {
      onError(errorMessage(e));
    }
  };

  return (
    <li className="local-server">
      <div className="local-server-head">
        <div>
          <h3>{server.name}</h3>
          <p className="muted">
            {tx('{label} at {baseUrl}', {
              label: ENDPOINT_KINDS[server.kind].label,
              baseUrl: <code>{server.baseUrl}</code>,
            })}
          </p>
          <p className="muted" role="status">
            {state}
            {server.busy > 0 &&
              (server.busy === 1
                ? t(', working on one task')
                : t(', working on {busy} tasks', { busy: server.busy }))}
          </p>
        </div>
        <div className="local-server-actions">
          <button
            type="button"
            className="btn btn-sm"
            disabled={testing !== null}
            onClick={() => void onTest(server.id)}
          >
            {t('Test connection')}
          </button>
          <MoreMenu
            compact
            ariaLabel={t('More for {name}', { name: server.name })}
            items={[
              { label: t('Edit'), onSelect: () => setEditing(true) },
              { label: t('Remove'), danger: true, onSelect: () => void remove() },
            ]}
          />
        </div>
      </div>
      {check?.problem && testing !== server.id && (
        <p className="local-problem" role="alert">
          {tServer(check.problem)}
        </p>
      )}
      {editing && (
        <EndpointForm
          endpoint={server}
          onCancel={() => setEditing(false)}
          onDone={(saved) => {
            setEditing(false);
            void onChanged().then(() => onTest(saved.id));
          }}
        />
      )}
      {server.models.length > 0 && (
        <ul className="local-model-list">
          {server.models.map((model) => (
            <Model key={model.name} server={server} model={model} testing={testing} onTest={onTest} />
          ))}
        </ul>
      )}
    </li>
  );
}

function Model({
  server,
  model,
  testing,
  onTest,
}: {
  server: ModelEndpoint;
  model: EndpointModel;
  testing: string | null;
  onTest: (id: string, model?: string) => Promise<void>;
}) {
  const busy = testing === `${server.id}/${model.name}`;
  return (
    <li>
      <div>
        <code className="local-model-name">{model.name}</code>
        <p className="muted">
          {busy
            ? t('Asking it to use a tool. A large model can take minutes to load.')
            : modelSummary(server, model)}
        </p>
        <p className={contextTooSmall(model) ? 'local-warn' : 'muted'}>
          {contextText(model)}
          {contextTooSmall(model) && t(', which is too little: an agent needs at least 64k')}
        </p>
      </div>
      <button
        type="button"
        className="btn btn-sm btn-ghost"
        disabled={testing !== null}
        aria-label={t('Check {name}', { name: model.name })}
        onClick={() => void onTest(server.id, model.name)}
      >
        {busy ? t('Checking…') : model.toolApis === null ? t('Check') : t('Check again')}
      </button>
    </li>
  );
}
