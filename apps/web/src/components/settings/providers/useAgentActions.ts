import {
  type AgentId,
  type FactorySettings,
  PROVIDER_REGISTRY,
  type ProviderLoginResponse,
  type ToolchainActionResponse,
} from '@emberline/protocol';
import { useState } from 'react';
import { useLocation } from 'wouter';
import { api, errorMessage } from '../../../api';
import { useToolchainStatus } from '../../../hooks/useSettingsQueries';
import type { SettingsForm } from '../useSettingsForm';
import { t } from '../../../i18n';

/** Installing an agent and signing it in; for Settings and for the introduction. */
export function useAgentActions(form: SettingsForm) {
  const { settings, save, setSettings, setNotice, setError } = form;
  const { enabledProviders } = settings;
  const [, setLocation] = useLocation();
  const toolchainQuery = useToolchainStatus(true);
  const [busyToolProvider, setBusyToolProvider] = useState<AgentId | null>(null);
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

  return {
    toolchainQuery,
    busyToolProvider,
    launchingLoginProvider,
    handleToolchainAction,
    handleStartProviderLogin,
  };
}
