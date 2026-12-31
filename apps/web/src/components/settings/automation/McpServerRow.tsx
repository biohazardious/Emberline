import { type McpServerEntry, SAVED_VALUE } from '@emberline/protocol';
import { useEffect, useState } from 'react';
import { SettingRow } from '../../ui/SettingRow';
import { Switch } from '../../ui/Switch';
import { AccessField, ProjectAccessField } from './AccessField';
import { t } from '../../../i18n';

export function formatEnvLines(env: Record<string, string>): string {
  return Object.entries(env)
    .map(([key, value]) => `${key}=${value}`)
    .join('\n');
}

export function parseEnvLines(raw: string): Record<string, string> {
  const result: Record<string, string> = {};
  for (const line of raw.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    const eqIndex = trimmed.indexOf('=');
    if (eqIndex <= 0) continue;
    const key = trimmed.slice(0, eqIndex).trim();
    const value = trimmed.slice(eqIndex + 1).trim();
    if (key) result[key] = value;
  }
  return result;
}

/** Headers as they are written in a request: `Name: value`, one a line. */
export function formatHeaderLines(headers: Record<string, string>): string {
  return Object.entries(headers)
    .map(([name, value]) => `${name}: ${value}`)
    .join('\n');
}

export function parseHeaderLines(raw: string): Record<string, string> {
  return Object.fromEntries(
    raw.split(/\r?\n/).flatMap((line) => {
      const at = line.indexOf(':');
      const name = line.slice(0, Math.max(at, 0)).trim();
      return name ? [[name, line.slice(at + 1).trim()]] : [];
    }),
  );
}

/** What a server is started or called with: variables for a program, headers for an address. */
export function McpValuesField({
  remote,
  name,
  value,
  saved = false,
  onChange,
}: {
  remote: boolean;
  /** Of a server on the list. */
  name?: string;
  value: string;
  /** Some of the values are saved, and shown as dots. */
  saved?: boolean;
  onChange: (raw: string) => void;
}) {
  const label = remote ? t('Headers') : t('Environment variables');
  const named = remote
    ? t('Headers for {name}', { name: name ?? '' })
    : t('Environment variables for {name}', { name: name ?? '' });
  return (
    <label className="field">
      <span>{label}</span>
      <textarea
        className="input mono"
        rows={2}
        placeholder={remote ? 'Authorization: Bearer …' : 'KEY=value'}
        aria-label={name ? named : label}
        value={value}
        onChange={(e) => onChange(e.target.value)}
      />
      {saved && (
        <small className="muted">
          {t('Saved values are not shown. Leave the dots to keep one, or write a new value over them.')}
        </small>
      )}
    </label>
  );
}

export function McpServerRow({
  server,
  onToggleEnabled,
  onUpdate,
  onRemove,
}: {
  server: McpServerEntry;
  onToggleEnabled: (id: string) => void;
  onUpdate: (id: string, patch: Partial<McpServerEntry>) => void;
  onRemove: (id: string) => void;
}) {
  const joinedArgs = server.args.join(' ');
  const remote = server.transport !== 'stdio';
  const values = remote ? server.headers : server.env;
  const formattedValues = remote ? formatHeaderLines(values) : formatEnvLines(values);
  const [argsInput, setArgsInput] = useState(joinedArgs);
  const [valuesInput, setValuesInput] = useState(formattedValues);

  useEffect(() => {
    setArgsInput(joinedArgs);
  }, [joinedArgs]);

  useEffect(() => {
    setValuesInput(formattedValues);
  }, [formattedValues]);

  const cmdPreview =
    server.transport === 'stdio' ? `${server.command} ${server.args.join(' ')}`.trim() : (server.url ?? '');

  return (
    <SettingRow
      label={server.name}
      summary={t(server.description)}
      control={
        <>
          {!server.builtIn && (
            <button
              type="button"
              className="btn btn-sm btn-ghost danger"
              aria-label={t('Remove {name}', { name: server.name })}
              onClick={() => onRemove(server.id)}
            >
              {t('Remove')}
            </button>
          )}
          <Switch
            checked={server.enabled}
            onChange={() => onToggleEnabled(server.id)}
            ariaLabel={t('Enable {name}', { name: server.name })}
          />
        </>
      }
      details={
        <div className="settings-detail-stack">
          <div className="settings-detail-meta">
            <span className="badge mono">{t('mcp__{id}__*', { id: server.id })}</span>
            <span className="badge mono">{server.transport.toUpperCase()}</span>
            <span className="badge mono">{server.builtIn ? t('Built-in') : t('Custom')}</span>
            {cmdPreview && <code className="mono settings-code-pill">{cmdPreview}</code>}
          </div>

          {server.transport === 'stdio' ? (
            <div className="settings-stdio-grid">
              <label className="field">
                <span>{t('Command')}</span>
                <input
                  type="text"
                  className="input mono"
                  aria-label={t('Command for {name}', { name: server.name })}
                  value={server.command}
                  onChange={(e) => onUpdate(server.id, { command: e.target.value })}
                />
              </label>
              <label className="field">
                <span>{t('Arguments')}</span>
                <input
                  type="text"
                  className="input mono"
                  aria-label={t('Arguments for {name}', { name: server.name })}
                  value={argsInput}
                  onChange={(e) => {
                    const nextRaw = e.target.value;
                    setArgsInput(nextRaw);
                    onUpdate(server.id, {
                      args: nextRaw.trim() ? nextRaw.trim().split(/\s+/).filter(Boolean) : [],
                    });
                  }}
                />
              </label>
            </div>
          ) : (
            <label className="field">
              <span>{t('Endpoint URL')}</span>
              <input
                type="url"
                className="input mono"
                aria-label={t('Endpoint URL for {name}', { name: server.name })}
                value={server.url ?? ''}
                onChange={(e) => onUpdate(server.id, { url: e.target.value.trim() || null })}
              />
            </label>
          )}

          <McpValuesField
            remote={remote}
            name={server.name}
            value={valuesInput}
            saved={Object.values(values).includes(SAVED_VALUE)}
            onChange={(raw) => {
              setValuesInput(raw);
              onUpdate(server.id, remote ? { headers: parseHeaderLines(raw) } : { env: parseEnvLines(raw) });
            }}
          />

          <AccessField
            name={server.name}
            personas={server.personas}
            onChange={(personas) => onUpdate(server.id, { personas })}
          />
          <ProjectAccessField
            name={server.name}
            projects={server.projects}
            onChange={(projects) => onUpdate(server.id, { projects })}
          />
        </div>
      }
    />
  );
}
