import type { AgentId, FactorySettings, ToolchainStatusResponse } from '@emberline/protocol';
import { LoaderCircle, RefreshCw, RotateCw } from 'lucide-react';
import { useState } from 'react';
import { errorMessage } from '../../../api';
import { ico } from '../../SectionState';
import { HelpHint } from '../../ui/HelpHint';
import { ALL_PROVIDER_IDS } from '../settingsMeta';
import type { SettingsForm } from '../useSettingsForm';
import { ProviderRow } from './ProviderRow';
import './providers.css';
import { t, tx } from '../../../i18n';

export interface AgentsViewProps {
  form: SettingsForm;
  settings: FactorySettings;
  toolchain: ToolchainStatusResponse | undefined;
  toolchainError: unknown;
  busyToolProvider: AgentId | null;
  updatingAllTools: boolean;
  launchingLoginProvider: AgentId | null;
  onRefreshToolchain: () => Promise<void> | void;
  onUpdateAllTools: () => Promise<void> | void;
  onToggleProviderEnabled: (providerId: AgentId) => void;
  onToolchainAction: (
    providerId: AgentId,
    action: 'install' | 'update' | 'uninstall',
    spawnTerminal: boolean,
  ) => void;
  onStartLogin: (providerId: AgentId) => void;
}

export function AgentsView({
  form,
  settings,
  toolchain,
  toolchainError,
  busyToolProvider,
  updatingAllTools,
  launchingLoginProvider,
  onRefreshToolchain,
  onUpdateAllTools,
  onToggleProviderEnabled,
  onToolchainAction,
  onStartLogin,
}: AgentsViewProps) {
  const { enabledProviders } = settings;
  const [expandedProviders, setExpandedProviders] = useState<Set<AgentId>>(() => new Set());
  const [rowMessages, setRowMessages] = useState<Partial<Record<AgentId, string | null>>>({});

  const setProviderExpanded = (providerId: AgentId, open: boolean) => {
    setExpandedProviders((prev) => {
      const next = new Set(prev);
      if (open) next.add(providerId);
      else next.delete(providerId);
      return next;
    });
  };

  const setProviderMessage = (providerId: AgentId, msg: string | null) => {
    setRowMessages((prev) => ({ ...prev, [providerId]: msg }));
  };

  const handleToggleEnabled = (providerId: AgentId) => {
    setRowMessages({});
    onToggleProviderEnabled(providerId);
  };

  return (
    <section className="providers-view" aria-labelledby="providers-agents-heading">
      <header className="providers-view-head">
        <div className="providers-view-title-group">
          <h2 id="providers-agents-heading">{t('Agents')}</h2>
          <span className="muted providers-view-count">
            {t('{count} of {count2} on', { count: enabledProviders.length, count2: ALL_PROVIDER_IDS.length })}
          </span>
          <HelpHint topic={t('the runner')}>
            <div className="providers-hint-body">
              {toolchain && (
                <p>
                  {t('{osInfo}, Node {nodeVersion}, {toolsDir}', {
                    osInfo: toolchain.osInfo,
                    nodeVersion: toolchain.nodeVersion,
                    toolsDir: toolchain.toolsDir,
                  })}
                </p>
              )}
              <p>
                {tx(
                  'All agent CLIs are installed and updated inside the persistent {toolsDir} volume so container rebuilds keep your tools.',
                  { toolsDir: <code>{toolchain?.toolsDir ?? '/opt/ai-tools'}</code> },
                )}
              </p>
            </div>
          </HelpHint>
        </div>

        <div className="providers-view-actions">
          <button
            type="button"
            className="btn btn-sm"
            disabled={updatingAllTools || busyToolProvider !== null}
            onClick={() => void onUpdateAllTools()}
          >
            {updatingAllTools ? (
              <>
                {ico(LoaderCircle, true)} {t('Updating…')}
              </>
            ) : (
              <>
                {ico(RotateCw)} {t('Update all')}
              </>
            )}
          </button>
          <button
            type="button"
            className="icon-btn"
            aria-label={t('Refresh')}
            onClick={() => void onRefreshToolchain()}
          >
            {ico(RefreshCw)}
            <span className="sr-only">{t('Refresh')}</span>
          </button>
        </div>
      </header>

      {toolchainError !== undefined && !toolchain && (
        <p className="form-error" role="alert">
          {t('Could not load CLI toolchain status: {error}', { error: errorMessage(toolchainError) })}{' '}
          <button type="button" className="btn btn-sm" onClick={() => void onRefreshToolchain()}>
            {t('Retry')}
          </button>
        </p>
      )}

      <div className="provider-list" role="list" aria-label={t('Agent providers')}>
        {ALL_PROVIDER_IDS.map((providerId) => (
          <div key={providerId} role="listitem">
            <ProviderRow
              providerId={providerId}
              form={form}
              settings={settings}
              toolStatus={toolchain?.tools.find((t) => t.provider === providerId)}
              busyToolProvider={busyToolProvider}
              updatingAllTools={updatingAllTools}
              launchingLoginProvider={launchingLoginProvider}
              expanded={expandedProviders.has(providerId)}
              onExpandedChange={(open) => setProviderExpanded(providerId, open)}
              rowMessage={rowMessages[providerId] ?? null}
              onRowMessageChange={(msg) => setProviderMessage(providerId, msg)}
              onToggleEnabled={() => handleToggleEnabled(providerId)}
              onToolchainAction={(action, spawnTerminal) =>
                onToolchainAction(providerId, action, spawnTerminal)
              }
              onStartLogin={() => onStartLogin(providerId)}
            />
          </div>
        ))}
      </div>
    </section>
  );
}
