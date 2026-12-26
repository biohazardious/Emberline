import { type AgentId, PROVIDER_REGISTRY, type ToolchainStatusResponse } from '@emberline/protocol';
import { useState } from 'react';
import { api, errorMessage } from '../../api';
import { SettingRow } from '../ui/SettingRow';
import { SettingsGroup } from './fields';
import { AgentsView } from './providers/AgentsView';
import { useAgentActions } from './providers/useAgentActions';
import type { SettingsForm } from './useSettingsForm';
import { Select } from '../ui/Select';
import { t } from '../../i18n';

/** Which agents work here: on or off, installed, signed in, and which one takes new tasks. */
export function AgentsSection({ form }: { form: SettingsForm }) {
  const { settings, save, setNotice, setError } = form;
  const { enabledProviders } = settings;
  const {
    toolchainQuery,
    busyToolProvider,
    launchingLoginProvider,
    handleToolchainAction,
    handleStartProviderLogin,
  } = useAgentActions(form);
  const toolchain = toolchainQuery.data;
  const [updatingAllTools, setUpdatingAllTools] = useState(false);

  const handleUpdateAllTools = async () => {
    setUpdatingAllTools(true);
    setNotice(null);
    setError(null);
    try {
      const res = await api<{
        updated: AgentId[];
        errors: Record<string, string>;
        status: ToolchainStatusResponse;
      }>('/api/toolchain/update-all', 'POST', {});
      toolchainQuery.setData(res.status);
      const errCount = Object.keys(res.errors).length;
      if (errCount > 0) {
        setError(t('Updated {count} CLI(s), {errCount} failed.', { count: res.updated.length, errCount }));
      } else {
        setNotice(
          t('Updated {count} active/installed AI CLI(s) in {toolsDir}.', {
            count: res.updated.length,
            toolsDir: res.status.toolsDir,
          }),
        );
      }
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setUpdatingAllTools(false);
    }
  };

  return (
    <>
      <SettingsGroup title={t('New tasks')}>
        <SettingRow
          label={t('Agent for new tasks')}
          htmlFor="setting-default-agent"
          summary={t('You can pick another one on each task.')}
          control={
            <Select
              id="setting-default-agent"
              className="input"
              value={settings.defaultAgent}
              onChange={(chosen) => void save({ defaultAgent: chosen as AgentId })}
            >
              {enabledProviders.map((id) => (
                <option key={id} value={id}>
                  {PROVIDER_REGISTRY[id].shortLabel}
                </option>
              ))}
            </Select>
          }
        />
      </SettingsGroup>
      <AgentsView
        form={form}
        settings={settings}
        toolchain={toolchain}
        toolchainError={toolchainQuery.error}
        busyToolProvider={busyToolProvider}
        updatingAllTools={updatingAllTools}
        launchingLoginProvider={launchingLoginProvider}
        onRefreshToolchain={toolchainQuery.refresh}
        onUpdateAllTools={handleUpdateAllTools}
        onToggleProviderEnabled={(id) =>
          void save({
            enabledProviders: enabledProviders.includes(id)
              ? enabledProviders.filter((other) => other !== id)
              : [...enabledProviders, id],
          })
        }
        onToolchainAction={(id, action, spawnTerminal) =>
          void handleToolchainAction(id, action, spawnTerminal)
        }
        onStartLogin={(id) => void handleStartProviderLogin(id)}
      />
    </>
  );
}
