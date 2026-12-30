import {
  activePersonas,
  type AgentPersona,
  type FactorySettings,
  type PersonaRouteMap,
  type Project,
  type ProjectRoutesBody,
  PROVIDER_REGISTRY,
  readyAgents,
} from '@emberline/protocol';
import { type FormEvent, useMemo, useState } from 'react';
import { api, errorMessage } from '../../api';
import { useApi } from '../../hooks/useApi';
import { useToolchainStatus } from '../../hooks/useSettingsQueries';
import { t } from '../../i18n';
import { useKeptForm } from '../../keptDrafts';
import { saySaved } from '../../savedNotice';
import { personaMeta } from '../PersonaBadge';
import { RouteChainEditor } from '../RouteChainEditor';
import { routeModel } from '../settings/personas/ChainSummary';
import { samePersonaRoutes } from '../settings/settingsDraft';
import { Disclosure } from '../ui/Disclosure';
import { SaveBar } from '../ui/SaveBar';
import { Select } from '../ui/Select';
import { SettingRow } from '../ui/SettingRow';

/** Which agents work for a persona in this project, where they are not the ones of all projects. */
export function ProjectAgentsSection({ project }: { project: Project }) {
  const url = `/api/projects/${project.id}/persona-routes`;
  const own = useApi<ProjectRoutesBody>(url, 60_000);
  const settings = useApi<FactorySettings>('/api/factory/settings', 60_000);
  const loadError = own.error ?? settings.error;
  return (
    <section className="project-settings-section" aria-label={t('Agents of this project')}>
      {own.data && settings.data ? (
        <ProjectAgents
          url={url}
          projectId={project.id}
          saved={own.data.routes}
          settings={settings.data}
          onSaved={own.setData}
        />
      ) : (
        loadError !== undefined &&
        loadError !== null && (
          <p className="form-error" role="alert">
            {errorMessage(loadError)}
          </p>
        )
      )}
    </section>
  );
}

function ProjectAgents({
  url,
  projectId,
  saved,
  settings,
  onSaved,
}: {
  url: string;
  projectId: string;
  saved: PersonaRouteMap;
  settings: FactorySettings;
  onSaved: (body: ProjectRoutesBody) => void;
}) {
  const form = useKeptForm(`project/${projectId}/agents/routes`, { routes: saved });
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string>();
  const { data: toolchain } = useToolchainStatus(false);
  const ready = useMemo(
    () =>
      readyAgents(
        settings,
        (agent) => toolchain?.tools.find((tool) => tool.provider === agent)?.installed ?? true,
      ),
    [settings, toolchain],
  );
  const { routes } = form.values;
  // Both ways: a persona that goes back to the general agents is no longer in the list.
  const dirty = !samePersonaRoutes(routes, saved) || !samePersonaRoutes(saved, routes);
  const count = Object.keys(saved).length;

  const change = (persona: AgentPersona, chain: PersonaRouteMap[string] | null) => {
    const next = { ...routes };
    if (chain) next[persona] = chain;
    else delete next[persona];
    form.set({ routes: next });
  };
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (!dirty) return;
    setSaving(true);
    setError(undefined);
    try {
      onSaved(await api<ProjectRoutesBody>(url, 'PUT', { routes }));
      form.forget();
      saySaved();
    } catch (e) {
      setError(errorMessage(e));
    }
    setSaving(false);
  };

  return (
    <Disclosure
      label={
        count === 0 ? t('Agents of this project') : t('Agents of this project: {count} of its own', { count })
      }
      defaultOpen={dirty}
    >
      <form onSubmit={(event) => void submit(event)}>
        <p className="muted small">
          {t(
            'Every persona works with the agents from Settings, under Agent per persona. Give one others here, and they are used in this project only. A task that is started already keeps its agent.',
          )}
        </p>
        {activePersonas().map(({ id }) => {
          const chain = routes[id];
          const { label } = personaMeta(id);
          return (
            <div key={id} data-project-persona={id}>
              <SettingRow
                htmlFor={`project-agents-${id}`}
                label={label}
                summary={(chain ?? settings.personaRoutes[id] ?? [])
                  .map((route) => `${PROVIDER_REGISTRY[route.agent].shortLabel} ${routeModel(route)}`)
                  .join(', ')}
                control={
                  <Select
                    id={`project-agents-${id}`}
                    className="input"
                    value={chain ? 'own' : 'general'}
                    disabled={saving}
                    onChange={(chosen) =>
                      change(id, chosen === 'own' ? (settings.personaRoutes[id] ?? []) : null)
                    }
                  >
                    <option value="general">{t('As in all projects')}</option>
                    <option value="own">{t('Only for this project')}</option>
                  </Select>
                }
              />
              {chain && (
                <RouteChainEditor
                  persona={id}
                  value={chain}
                  onChange={(next) => change(id, next)}
                  enabledProviders={settings.enabledProviders}
                  readyAgents={ready}
                  keyConfigured={{
                    claude: settings.anthropicKeyStored,
                    codex: settings.openaiKeyStored,
                    antigravity: settings.geminiKeyStored,
                    aider:
                      settings.anthropicKeyStored || settings.openaiKeyStored || settings.geminiKeyStored,
                  }}
                />
              )}
            </div>
          );
        })}
        {error && (
          <p className="form-error" role="alert">
            {error}
          </p>
        )}
        <SaveBar dirty={dirty} saving={saving} onDiscard={() => form.forget()} />
      </form>
    </Disclosure>
  );
}
