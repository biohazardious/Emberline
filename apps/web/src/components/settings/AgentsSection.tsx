import {
  type AgentId,
  type FactorySettings,
  PROVIDER_REGISTRY,
  type ProviderLoginResponse,
  type ToolchainActionResponse,
  type ToolchainStatusResponse,
} from '@emberline/protocol';
import { useState } from 'react';
import { useLocation } from 'wouter';
import { api, errorMessage } from '../../api';
import { useToolchainStatus } from '../../hooks/useSettingsQueries';
import { SettingRow } from '../ui/SettingRow';
import { SettingsGroup } from './fields';
import { AgentsView } from './providers/AgentsView';
import type { SettingsForm } from './useSettingsForm';
import { Select } from '../ui/Select';
import { t } from '../../i18n';

/** Which agents work here: on or off, installed, signed in, and which one takes new tasks. */
export function AgentsSection({ form }: { form: SettingsForm }) {
  const { settings, save, setSettings, setNotice, setError } = form;
  const { enabledProviders } = settings;
  const [, setLocation] = useLocation();
  const toolchainQuery = useToolchainStatus(true);
  const toolchain = toolchainQuery.data;
  const [busyToolProvider, setBusyToolProvider] = useState<AgentId | null>(null);
  const [updatingAllTools, setUpdatingAllTools] = useState(false);
  const [launchingLoginProvider, setLaunchingLoginProvider] = useState<AgentId | null>(null);

  const handleToolchainAction = async (
    providerId: AgentId,
    action: 'install' | 'update' | 'uninstall',
    spawnTerminal = false,
  ) => {
    setBusyToolProvider(providerId);
    setNotice(null);
    setError(null);
    try {
      const res = await api<ToolchainActionResponse>(`/api/toolchain/${providerId}/action`, 'POST', {
        action,
        spawnTerminal,
      });
      await toolchainQuery.refresh();
      if (res.terminal) {
        setLocation(`/terminals/${res.terminal.id}`);
        return;
      }
      setNotice(
        res.tool.version
          ? t('{label} CLI {action} completed ({version}).', {
              label: PROVIDER_REGISTRY[providerId].label,
              action,
              version: res.tool.version,
            })
          : t('{label} CLI {action} completed.', { label: PROVIDER_REGISTRY[providerId].label, action }),
      );
    } catch (err) {
      setError(errorMessage(err));
      await toolchainQuery.refresh();
    } finally {
      setBusyToolProvider(null);
    }
  };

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

  const handleStartProviderLogin = async (providerId: AgentId) => {
    setLaunchingLoginProvider(providerId);
    setNotice(null);
    setError(null);
    try {
      if (providerId === 'antigravity' && !settings.antigravityTermsAcknowledged) {
        setSettings(
          await api<FactorySettings>('/api/factory/settings', 'PATCH', {
            antigravityTermsAcknowledged: true,
          }),
        );
      }
      const res = await api<ProviderLoginResponse>('/api/factory/provider-login', 'POST', {
        provider: providerId,
      });
      if (!enabledProviders.includes(providerId))
        await save({ enabledProviders: [...enabledProviders, providerId] });
      setLocation(`/terminals/${res.terminal.id}`);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setLaunchingLoginProvider(null);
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
