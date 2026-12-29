import type {
  SdkActionResponse,
  ToolchainActionResponse,
  UpdateItem,
  UpdateItemState,
  UpdatesResponse,
} from '@emberline/protocol';
import { useQueryClient } from '@tanstack/react-query';
import { Download, ExternalLink, LoaderCircle, RefreshCw, RotateCw } from 'lucide-react';
import { type FormEvent, useState } from 'react';
import { useLocation } from 'wouter';
import { api, errorMessage } from '../api';
import { useApi } from '../hooks/useApi';
import './settings/settings-panels.css';
import { Disclosure } from './ui/Disclosure';
import { HelpHint } from './ui/HelpHint';
import { Switch } from './ui/Switch';
import { dateLocale, t, tServer } from '../i18n';

const STATE_LABELS: Record<UpdateItemState, string> = {
  up_to_date: t('Up to date'),
  update_available: t('Update available'),
  not_installed: t('Not installed'),
  pinned: t('Pinned'),
  bundled: t('Bundled'),
  unknown: t('Unknown'),
  error: t('Check failed'),
};

const KIND_TITLES: Record<UpdateItem['kind'], string> = {
  emberline: 'Emberline',
  cli: t('Agent CLIs'),
  scanner: t('Scanners'),
  mcp: t('MCP servers'),
  sdk: t('Project SDKs'),
  bundled: t('Bundled'),
};

/**
 * Update tracking for Emberline, the agent CLIs and npx-run MCP servers. Emberline is only reported
 * with upgrade instructions: core cannot replace its own containers.
 */
export function UpdatesPanel() {
  const queryClient = useQueryClient();
  const [, setLocation] = useLocation();
  const query = useApi<UpdatesResponse>('/api/updates', 60_000);
  const [busy, setBusy] = useState<string | null>(null);
  const [token, setToken] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const data = query.data;

  const apply = (next: UpdatesResponse): void => {
    queryClient.setQueryData(['api', '/api/updates'], next);
  };

  const act = async (key: string, fn: () => Promise<void>) => {
    setBusy(key);
    setError(null);
    setNotice(null);
    try {
      await fn();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(null);
    }
  };

  const checkNow = () =>
    act('check', async () => apply(await api<UpdatesResponse>('/api/updates/check', 'POST')));

  const setAutoCheck = (autoCheck: boolean) =>
    act('config', async () =>
      apply(await api<UpdatesResponse>('/api/updates/config', 'PATCH', { autoCheck })),
    );

  const saveToken = (e: FormEvent) => {
    e.preventDefault();
    if (!token.trim()) return;
    void act('token', async () => {
      apply(await api<UpdatesResponse>('/api/updates/config', 'PATCH', { githubToken: token.trim() }));
      setToken('');
      setNotice(t('GitHub token saved.'));
    });
  };

  const clearToken = () =>
    act('token', async () => {
      apply(await api<UpdatesResponse>('/api/updates/config', 'PATCH', { githubToken: null }));
      setNotice(t('GitHub token removed.'));
    });

  const updateCli = (item: UpdateItem) =>
    act(item.id, async () => {
      if (!item.provider) return;
      const res = await api<ToolchainActionResponse>(`/api/toolchain/${item.provider}/action`, 'POST', {
        action: 'update',
        spawnTerminal: true,
      });
      if (res.terminal) {
        setLocation(`/terminals/${res.terminal.id}`);
        return;
      }
      apply(await api<UpdatesResponse>('/api/updates/check', 'POST'));
      setNotice(
        res.tool.version
          ? t('{name} updated ({version}).', { name: item.name, version: res.tool.version })
          : t('{name} updated.', { name: item.name }),
      );
    });

  const updateScanner = (item: UpdateItem) =>
    act(item.id, async () => {
      apply(
        await api<UpdatesResponse>(`/api/updates/scanners/${item.id.replace('scanner:', '')}/update`, 'POST'),
      );
      setNotice(t('{name} updated.', { name: item.name }));
    });

  /** It downloads for minutes: its terminal shows how far it is. */
  const installSdk = (item: UpdateItem) =>
    act(item.id, async () => {
      const id = item.id.replace('sdk:', '');
      const res = await api<SdkActionResponse>(`/api/toolchain/sdk/${id}/action`, 'POST', {
        action: item.installed ? 'update' : 'install',
      });
      setLocation(`/terminals/${res.terminal.id}`);
    });

  const refreshMcp = (item: UpdateItem) =>
    act(item.id, async () => {
      if (!item.mcpId) return;
      apply(await api<UpdatesResponse>(`/api/updates/mcp/${encodeURIComponent(item.mcpId)}/refresh`, 'POST'));
      setNotice(
        t('{name}: the cached copy was removed; its next start downloads the latest version.', {
          name: item.name,
        }),
      );
    });

  const status = data?.status;
  const groups = (['emberline', 'cli', 'scanner', 'mcp', 'sdk', 'bundled'] as const)
    .map((kind) => ({ kind, items: status?.items.filter((i) => i.kind === kind) ?? [] }))
    .filter((g) => g.items.length > 0);

  return (
    <section className="panel settings-panel" aria-labelledby="updates-title">
      <header className="settings-panel-head">
        <div className="settings-panel-title-group">
          <div className="settings-panel-heading-row">
            <h2 id="updates-title">{t('Updates')}</h2>
            <HelpHint topic={t('updates')}>
              {t(
                'Checks GitHub for Emberline releases, npm or PyPI for the agent CLIs and the MCP servers run through npx, and the publishers of the project SDKs. Core restarts on upgrade; the runner restarts only when its image changes, which stops running agents.',
              )}
            </HelpHint>
          </div>
          <p className="muted">
            {status?.checkedAt
              ? t('Running v{currentVersion}, checked {value}.', {
                  currentVersion: status?.currentVersion ?? '—',
                  value: new Date(status.checkedAt).toLocaleString(dateLocale),
                })
              : t('Running v{currentVersion}, not checked yet.', {
                  currentVersion: status?.currentVersion ?? '—',
                })}
          </p>
        </div>
        <div className="actions">
          {status && status.available > 0 && (
            <span className="badge badge-warn">
              {t('{available} available', { available: status.available })}
            </span>
          )}
          <button
            type="button"
            className="btn btn-sm"
            disabled={busy !== null}
            onClick={() => void checkNow()}
          >
            {busy === 'check' ? (
              <LoaderCircle className="icon icon-spin" aria-hidden="true" />
            ) : (
              <RefreshCw className="icon" aria-hidden="true" />
            )}{' '}
            {t('Check now')}
          </button>
        </div>
      </header>

      {error && (
        <div className="banner banner-error" role="alert">
          {error}
        </div>
      )}
      {notice && (
        <div className="banner banner-ok" role="status">
          {notice}
        </div>
      )}

      {status?.release && (
        <div className="panel update-release">
          <div className="update-release-head">
            <strong>
              {t('Emberline {version} is available (running {currentVersion})', {
                version: status.release.version,
                currentVersion: status.currentVersion,
              })}
            </strong>
            <a className="btn btn-sm btn-ghost" href={status.release.url} target="_blank" rel="noreferrer">
              <ExternalLink className="icon" aria-hidden="true" /> {t('Open release')}
            </a>
          </div>
          <Disclosure label={t('Upgrade commands and changelog')}>
            <div className="quota-details-stack">
              <p className="muted small">
                {t(
                  'Upgrade on the Docker host. Core restarts; the runner restarts too when its image or settings change, which stops running agents, so upgrade when they are idle.',
                )}
              </p>
              <pre className="update-commands mono">
                {`# published images: download this release's deploy/compose.yaml first (then redo your own edits to it)\ncp compose.yaml compose.yaml.bak\ncurl -fsSLO https://raw.githubusercontent.com/biohazardious/Emberline/v${status.release.version}/deploy/compose.yaml\ndocker compose pull && docker compose up -d\n\n# from a git checkout\ngit pull && make up`}
              </pre>
              {status.release.notes.trim() && (
                <pre className="update-notes">{status.release.notes.trim()}</pre>
              )}
            </div>
          </Disclosure>
        </div>
      )}

      {groups.map((group) => (
        <div key={group.kind} className="update-group">
          <span className="eyebrow">{KIND_TITLES[group.kind]}</span>
          <div className="update-list">
            {group.items.map((item) => (
              <div key={item.id} className="update-row">
                <div className="update-name">
                  <strong>{item.name}</strong>
                  {item.note && <span className="muted small">{tServer(item.note)}</span>}
                </div>
                <span className="update-versions">
                  {item.installed === 'installed' ? '' : (item.installed ?? '—')}
                  {item.latest &&
                  item.latest !== item.installed &&
                  (item.state === 'update_available' || item.kind === 'sdk')
                    ? ` → ${item.latest}`
                    : ''}
                </span>
                <span className={`badge update-state-${item.state}`}>{STATE_LABELS[item.state]}</span>
                <div className="update-action">
                  {item.kind === 'cli' &&
                    item.provider &&
                    (item.state === 'update_available' || item.state === 'unknown') && (
                      <button
                        type="button"
                        className="btn btn-sm btn-ghost"
                        disabled={busy !== null}
                        onClick={() => void updateCli(item)}
                      >
                        {busy === item.id ? (
                          <LoaderCircle className="icon icon-spin" aria-hidden="true" />
                        ) : (
                          <RotateCw className="icon" aria-hidden="true" />
                        )}{' '}
                        {t('Update')}
                      </button>
                    )}
                  {item.kind === 'sdk' &&
                    (item.state === 'update_available' || item.state === 'not_installed') && (
                      <button
                        type="button"
                        className="btn btn-sm btn-ghost"
                        disabled={busy !== null}
                        onClick={() => void installSdk(item)}
                      >
                        {busy === item.id ? (
                          <LoaderCircle className="icon icon-spin" aria-hidden="true" />
                        ) : item.installed ? (
                          <RotateCw className="icon" aria-hidden="true" />
                        ) : (
                          <Download className="icon" aria-hidden="true" />
                        )}{' '}
                        {item.installed ? t('Update') : t('Install')}
                      </button>
                    )}
                  {(item.kind === 'mcp' || item.kind === 'scanner') && item.state === 'update_available' && (
                    <button
                      type="button"
                      className="btn btn-sm btn-ghost"
                      disabled={busy !== null}
                      onClick={() => void (item.kind === 'mcp' ? refreshMcp(item) : updateScanner(item))}
                    >
                      {busy === item.id ? (
                        <LoaderCircle className="icon icon-spin" aria-hidden="true" />
                      ) : (
                        <RotateCw className="icon" aria-hidden="true" />
                      )}{' '}
                      {t('Update')}
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>
        </div>
      ))}

      <div className="update-controls-bar">
        <Switch
          checked={data?.config.autoCheck ?? true}
          disabled={!data || busy !== null}
          onChange={(next) => void setAutoCheck(next)}
          label={t('Check every 12 hours')}
        />
        <Disclosure label={data?.config.tokenConfigured ? t('GitHub token (set)') : t('GitHub token')}>
          <div className="quota-details-stack">
            <form className="form-row" onSubmit={saveToken}>
              <input
                type="password"
                autoComplete="new-password"
                className="input settings-token-input"
                aria-label={t('GitHub token')}
                placeholder={
                  data?.config.tokenConfigured
                    ? t('GitHub token set (leave blank to keep)')
                    : t('Optional GitHub token (private repository)')
                }
                value={token}
                onChange={(e) => setToken(e.target.value)}
              />
              <button type="submit" className="btn btn-sm" disabled={busy !== null || !token.trim()}>
                {t('Save token')}
              </button>
              {data?.config.tokenConfigured && (
                <button
                  type="button"
                  className="btn btn-ghost btn-sm danger"
                  disabled={busy !== null}
                  onClick={() => void clearToken()}
                >
                  {t('Remove token')}
                </button>
              )}
            </form>
            <p className="muted small quota-details-note">
              {t(
                'Sent only to api.github.com. A fine-grained token with read access to repository contents is enough.',
              )}
            </p>
          </div>
        </Disclosure>
      </div>
    </section>
  );
}
