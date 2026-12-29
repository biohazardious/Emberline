import {
  type CustomSdk,
  dotnetBesideMajor,
  type SdkActionResponse,
  type SdkStatus,
} from '@emberline/protocol';
import {
  Check,
  CircuitBoard,
  Coffee,
  Hash,
  Package,
  CircleOff,
  Download,
  LoaderCircle,
  RotateCw,
  Smartphone,
  SquareTerminal,
  Trash2,
} from 'lucide-react';
import { useState } from 'react';
import { useLocation } from 'wouter';
import { api, errorMessage } from '../api';
import { ico } from './SectionState';
import { AddSdk } from './settings/AddSdk';
import { CustomSdkDetails } from './settings/CustomSdkDetails';
import './settings/providers/providers.css';
import { Disclosure } from './ui/Disclosure';
import { HelpHint } from './ui/HelpHint';
import { t, tServer, tx } from '../i18n';

const SDK_ICONS: Record<string, typeof CircuitBoard> = {
  java: Coffee,
  dotnet: Hash,
  platformio: CircuitBoard,
  android: Smartphone,
  flutter: Smartphone,
  'esp-qemu': CircuitBoard,
};

/**
 * SDKs for desktop, mobile and embedded projects. Installs run as runner terminals (they download
 * gigabytes), so every action opens its terminal; the rows follow the status while it runs.
 */
export function SdkToolchainPanel({
  sdks,
  suggested = [],
  onChanged,
}: {
  sdks: SdkStatus[];
  /** What agents asked for and nobody added yet. */
  suggested?: CustomSdk[];
  onChanged: () => Promise<void> | void;
}) {
  const [, setLocation] = useLocation();
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const anyInstalling = sdks.some((sdk) => sdk.installing);

  const run = async (id: string, action: 'install' | 'update' | 'uninstall') => {
    setBusy(id);
    setError(null);
    try {
      const res = await api<SdkActionResponse>(`/api/toolchain/sdk/${id}/action`, 'POST', { action });
      await onChanged();
      setLocation(`/terminals/${res.terminal.id}`);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(null);
    }
  };

  return (
    <section className="sdk-panel" aria-labelledby="providers-sdks-heading">
      <header className="providers-view-head">
        <div className="providers-view-title-group">
          <h2 id="providers-sdks-heading" className="settings-own-title">
            {t('Project SDKs')}
          </h2>
          <HelpHint topic={t('project SDKs')}>
            <div className="providers-hint-body">
              <p>
                {tx(
                  "Installed into the persistent tools volume and already on the agents' <code>PATH</code> (<code>JAVA_HOME</code>, <code>DOTNET_ROOT</code> and <code>ANDROID_HOME</code> included).",
                  { code: <code /> },
                )}
              </p>
              <p>
                {tx('Agents can also install them from a run with <code>emberline-sdk install <id></code>.', {
                  code: <code />,
                })}
              </p>
            </div>
          </HelpHint>
        </div>
        <p className="muted providers-view-summary">
          {t('Optional toolchains for Java, .NET, desktop, mobile and embedded projects.')}
        </p>
      </header>

      {error && (
        <div className="banner banner-error" role="alert">
          {error}
        </div>
      )}

      {sdks.length === 0 ? (
        <p className="muted small">{t('No project SDKs registered.')}</p>
      ) : (
        <div className="sdk-list" role="list" aria-label={t('Project SDKs')}>
          {sdks.map((sdk) => {
            const Icon = SDK_ICONS[sdk.id.replace(/^dotnet-\d+$/, 'dotnet')] ?? Package;
            const disabled = busy !== null || anyInstalling;
            const statusClass = sdk.installing
              ? 'sdk-status-installing'
              : sdk.installed
                ? 'sdk-status-installed'
                : 'sdk-status-not_installed';
            return (
              <div key={sdk.id} className="sdk-row" role="listitem" data-sdk-row={sdk.id}>
                <div className="sdk-row-main">
                  <div className="sdk-row-identity">
                    <strong className="sdk-row-title">
                      <Icon className="icon" aria-hidden="true" /> {sdk.label}
                    </strong>
                    {sdk.installed && sdk.version && (
                      <span className="muted sdk-row-meta">
                        {sdk.latest ? `${sdk.version} → ${sdk.latest}` : sdk.version}
                      </span>
                    )}
                    {!sdk.custom && <span className="muted sdk-row-meta">{tServer(sdk.sizeHint)}</span>}
                    <span className={`badge provider-status ${statusClass}`}>
                      {sdk.installing ? ico(LoaderCircle, true) : sdk.installed ? ico(Check) : ico(CircleOff)}
                      <span>
                        {sdk.installing ? t('Working…') : sdk.installed ? t('Installed') : t('Not installed')}
                      </span>
                    </span>
                  </div>

                  <div className="sdk-row-actions">
                    {sdk.installing && sdk.terminalId ? (
                      <button
                        type="button"
                        className="btn btn-sm btn-ghost"
                        onClick={() => setLocation(`/terminals/${sdk.terminalId}`)}
                      >
                        <SquareTerminal className="icon" aria-hidden="true" /> {t('Show progress')}
                      </button>
                    ) : sdk.installed ? (
                      <button
                        type="button"
                        className="btn btn-sm btn-ghost"
                        disabled={disabled}
                        onClick={() => void run(sdk.id, 'update')}
                      >
                        <RotateCw className="icon" aria-hidden="true" />{' '}
                        {sdk.latest ? t('Update') : t('Reinstall')}
                      </button>
                    ) : (
                      <button
                        type="button"
                        className="btn btn-sm"
                        disabled={disabled}
                        onClick={() => void run(sdk.id, 'install')}
                      >
                        {busy === sdk.id ? (
                          <LoaderCircle className="icon icon-spin" aria-hidden="true" />
                        ) : (
                          <Download className="icon" aria-hidden="true" />
                        )}{' '}
                        {t('Install')}
                      </button>
                    )}
                  </div>
                </div>

                <Disclosure label={t('Details')}>
                  {sdk.custom ? (
                    <CustomSdkDetails sdk={sdk.custom} disabled={disabled} onRemoved={onChanged} />
                  ) : (
                    <div className="sdk-details-body">
                      <p className="muted">{t(sdk.description)}</p>
                      {dotnetBesideMajor(sdk.id) !== null && (
                        <p className="muted">
                          {t(
                            'Goes beside the .NET that is there. A project uses it when its global.json or target framework asks for it, or when you choose it in the settings of the project, under Checks.',
                          )}
                        </p>
                      )}
                      <p className="mono muted">
                        <code>{sdk.id}</code>, {tServer(sdk.sizeHint)}
                        {sdk.version ? `, v${sdk.version}` : ''}
                        {dotnetBesideMajor(sdk.id) === null && (
                          <>
                            , <code>{t('emberline-sdk install {id}', { id: sdk.id })}</code>
                          </>
                        )}
                      </p>
                      {sdk.installed && !sdk.installing && (
                        <div>
                          <button
                            type="button"
                            className="btn btn-sm btn-ghost danger"
                            disabled={disabled}
                            onClick={() => void run(sdk.id, 'uninstall')}
                          >
                            <Trash2 className="icon" aria-hidden="true" /> {t('Uninstall')}
                          </button>
                        </div>
                      )}
                    </div>
                  )}
                </Disclosure>
              </div>
            );
          })}
        </div>
      )}
      <AddSdk
        suggested={suggested}
        disabled={busy !== null || anyInstalling}
        onChanged={onChanged}
        onInstall={(id) => run(id, 'install')}
      />
    </section>
  );
}
