import {
  type CustomSdk,
  type SdkActionResponse,
  type SdkStatus,
  type VersionedSdk,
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
import { Select } from './ui/Select';
import { t, tServer, tx } from '../i18n';

const SDK_ICONS: Record<string, typeof CircuitBoard> = {
  java: Coffee,
  dotnet: Hash,
  platformio: CircuitBoard,
  android: Smartphone,
  flutter: Smartphone,
  'esp-qemu': CircuitBoard,
};

type Action = 'install' | 'update' | 'uninstall';

const LINE_NAMES: Record<VersionedSdk, string> = { java: 'Java + Maven', dotnet: '.NET SDK' };
const LINE_LABELS: Record<VersionedSdk, string> = { java: 'Java', dotnet: '.NET' };

function StatusBadge({ sdk }: { sdk: SdkStatus }) {
  const state = sdk.installing ? 'installing' : sdk.installed ? 'installed' : 'not_installed';
  return (
    <span className={`badge provider-status sdk-status-${state}`}>
      {sdk.installing ? ico(LoaderCircle, true) : sdk.installed ? ico(Check) : ico(CircleOff)}
      <span>{sdk.installing ? t('Working…') : sdk.installed ? t('Installed') : t('Not installed')}</span>
    </span>
  );
}

/** The versions of one language: those that are installed, and one more to add out of its publisher's list. */
function VersionedSdkRow({
  versions,
  disabled,
  busy,
  run,
  onShow,
}: {
  versions: SdkStatus[];
  disabled: boolean;
  busy: string | null;
  run: (id: string, action: Action) => Promise<void>;
  onShow: (terminalId: string) => void;
}) {
  // The first one is the version that comes with Emberline.
  const usual = versions[0]!;
  const { sdk } = usual.line!;
  const name = LINE_LABELS[sdk];
  const Icon = SDK_ICONS[sdk]!;
  const byAge = versions.toSorted((a, b) => b.line!.major - a.line!.major);
  const there = byAge.filter((v) => v.installed || v.installing);
  const others = byAge.filter((v) => !there.includes(v));
  const suggested = others.includes(usual) ? usual : (others.find((v) => !v.line!.ended) ?? others[0]);
  const [picked, setPicked] = useState<string>();
  const adding = others.find((v) => v.id === picked) ?? suggested;
  const option = (v: SdkStatus) => (
    <option key={v.id} value={v.id}>
      {`${name} ${v.line!.major}`}
    </option>
  );

  return (
    <div className="sdk-row" role="listitem" data-sdk-row={sdk}>
      <div className="sdk-row-main">
        <div className="sdk-row-identity">
          <strong className="sdk-row-title">
            <Icon className="icon" aria-hidden="true" /> {LINE_NAMES[sdk]}
          </strong>
          <span className="muted sdk-row-meta">{tServer(usual.sizeHint)}</span>
          {there.length === 0 && <StatusBadge sdk={usual} />}
        </div>
        {adding && (
          <div className="sdk-row-actions">
            <Select
              className="input"
              aria-label={t('{name} version to install', { name })}
              value={adding.id}
              disabled={disabled}
              onChange={setPicked}
            >
              {others.filter((v) => !v.line!.ended).map(option)}
              <optgroup label={t('No more updates')}>
                {others.filter((v) => v.line!.ended).map(option)}
              </optgroup>
            </Select>
            <button
              type="button"
              className="btn btn-sm"
              disabled={disabled}
              onClick={() => void run(adding.id, 'install')}
            >
              {busy === adding.id ? ico(LoaderCircle, true) : ico(Download)}{' '}
              {there.length > 0 ? t('Add version') : t('Install')}
            </button>
          </div>
        )}
      </div>

      {there.length > 0 && (
        <ul className="sdk-versions" aria-label={t('Installed versions of {name}', { name })}>
          {there.map((v) => (
            <li key={v.id} className="sdk-row-main" data-sdk-version={v.id}>
              <div className="sdk-row-identity">
                <span className="sdk-version-name">
                  {name} {v.line!.major}
                </span>
                {v.version && (
                  <span className="muted sdk-row-meta">
                    {v.latest ? `${v.version} → ${v.latest}` : v.version}
                  </span>
                )}
                <StatusBadge sdk={v} />
                {v.line!.ended && <span className="muted sdk-row-meta">{t('No more updates')}</span>}
              </div>
              <div className="sdk-row-actions">
                {v.installing && v.terminalId ? (
                  <button
                    type="button"
                    className="btn btn-sm btn-ghost"
                    onClick={() => onShow(v.terminalId!)}
                  >
                    {ico(SquareTerminal)} {t('Show progress')}
                  </button>
                ) : (
                  <>
                    <button
                      type="button"
                      className="btn btn-sm btn-ghost"
                      disabled={disabled}
                      onClick={() => void run(v.id, 'update')}
                    >
                      {ico(RotateCw)} {v.latest ? t('Update') : t('Reinstall')}
                    </button>
                    <button
                      type="button"
                      className="btn btn-sm btn-ghost danger"
                      disabled={disabled}
                      onClick={() => void run(v.id, 'uninstall')}
                    >
                      {ico(Trash2)} {t('Uninstall')}
                    </button>
                  </>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}

      <Disclosure label={t('Details')}>
        <div className="sdk-details-body">
          <p className="muted">{t(usual.description)}</p>
          <p className="muted">
            {t(
              'Versions stand side by side, and each project uses the one its files ask for. With more than one, you can also choose it in the settings of the project, under Checks.',
            )}
          </p>
          <p className="mono muted">
            <code>{t('emberline-sdk install {id}', { id: usual.id })}</code>
          </p>
        </div>
      </Disclosure>
    </div>
  );
}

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

  const run = async (id: string, action: Action) => {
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
            const disabled = busy !== null || anyInstalling;
            const { line } = sdk;
            if (line)
              return sdk.id === line.sdk ? (
                <VersionedSdkRow
                  key={sdk.id}
                  versions={sdks.filter((other) => other.line?.sdk === line.sdk)}
                  disabled={disabled}
                  busy={busy}
                  run={run}
                  onShow={(id) => setLocation(`/terminals/${id}`)}
                />
              ) : null;
            const Icon = SDK_ICONS[sdk.id] ?? Package;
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
                    <StatusBadge sdk={sdk} />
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
                      <p className="mono muted">
                        <code>{sdk.id}</code>, {tServer(sdk.sizeHint)}
                        {sdk.version ? `, v${sdk.version}` : ''},{' '}
                        <code>{t('emberline-sdk install {id}', { id: sdk.id })}</code>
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
