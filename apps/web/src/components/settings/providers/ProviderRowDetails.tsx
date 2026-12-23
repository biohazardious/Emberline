import {
  type AgentId,
  type CliToolStatus,
  type FactorySettings,
  PROVIDER_REGISTRY,
} from '@emberline/protocol';
import {
  Check,
  Copy,
  Download,
  KeyRound,
  LoaderCircle,
  RefreshCw,
  RotateCw,
  Terminal,
  Trash2,
} from 'lucide-react';
import { type RefObject, useState } from 'react';
import { api, errorMessage } from '../../../api';
import { ico } from '../../SectionState';
import { ProviderModels } from '../ProviderModels';
import { OAUTH_LOGIN_PROVIDERS } from '../settingsMeta';
import type { SettingsForm } from '../useSettingsForm';
import { t, tx } from '../../../i18n';

/** A key is sent once, by its own button, and never shown again. */
function ApiKeyField({
  label,
  configured,
  placeholder,
  onSave,
}: {
  label: string;
  configured: boolean;
  placeholder: string;
  onSave: (key: string) => Promise<boolean>;
}) {
  const [key, setKey] = useState('');
  const save = async () => {
    if (key.trim() && (await onSave(key.trim()))) setKey('');
  };
  return (
    <div className="provider-key-row">
      <label className="field provider-key-field">
        {label}
        <input
          type="password"
          autoComplete="new-password"
          className="input mono provider-key-input"
          placeholder={configured ? t('Saved. Type to replace it.') : placeholder}
          value={key}
          onChange={(e) => setKey(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') void save();
          }}
        />
      </label>
      <button type="button" className="btn btn-sm" disabled={!key.trim()} onClick={() => void save()}>
        {t('Save key')}
      </button>
    </div>
  );
}

export interface ProviderRowDetailsProps {
  id: string;
  providerId: AgentId;
  form: SettingsForm;
  settings: FactorySettings;
  toolStatus: CliToolStatus | undefined;
  isEnabled: boolean;
  isToolBusy: boolean;
  updatingAllTools: boolean;
  launchingLoginProvider: AgentId | null;
  ackCheckboxRef?: RefObject<HTMLInputElement | null>;
  onChangeAntigravityAck: (checked: boolean) => void;
  onToolchainAction: (action: 'install' | 'update' | 'uninstall', spawnTerminal: boolean) => void;
  onStartLogin: () => void;
}

export function ProviderRowDetails({
  id,
  providerId,
  form,
  settings,
  toolStatus,
  isEnabled,
  isToolBusy,
  updatingAllTools,
  launchingLoginProvider,
  ackCheckboxRef,
  onChangeAntigravityAck,
  onToolchainAction,
  onStartLogin,
}: ProviderRowDetailsProps) {
  const antigravityAck = settings.antigravityTermsAcknowledged;
  const entry = PROVIDER_REGISTRY[providerId];
  const authStatus = settings.providerAuth?.[providerId];
  const supportsOAuthLogin = OAUTH_LOGIN_PROVIDERS.includes(providerId);
  const isKeyConfigured =
    providerId === 'claude'
      ? Boolean(settings.anthropicKeyConfigured)
      : providerId === 'codex'
        ? Boolean(settings.openaiKeyConfigured)
        : false;
  const isAuthReady = Boolean(authStatus?.authenticated || isKeyConfigured);
  // The CLI's own command: it works in any Emberline terminal, however Emberline was installed.
  const loginCmd = supportsOAuthLogin ? authStatus?.loginCommandHint : undefined;

  const [removingKey, setRemovingKey] = useState(false);
  const [copiedCmd, setCopiedCmd] = useState(false);

  const removeGeminiKey = async () => {
    setRemovingKey(true);
    try {
      form.setSettings(await api<FactorySettings>('/api/factory/settings', 'PATCH', { geminiApiKey: null }));
      form.setNotice(t('Gemini API key removed.'));
    } catch (err) {
      form.setError(errorMessage(err));
    } finally {
      setRemovingKey(false);
    }
  };

  const handleCopyLoginCmd = () => {
    if (!loginCmd) return;
    void navigator.clipboard?.writeText(loginCmd);
    setCopiedCmd(true);
  };

  const showApiKeySection =
    providerId === 'claude' ||
    providerId === 'codex' ||
    providerId === 'antigravity' ||
    (providerId === 'aider' && (isEnabled || Boolean(settings.geminiKeyStored)));

  return (
    <div id={id} className="provider-details">
      <section className="provider-detail-group" aria-label={t('About {label}', { label: entry.label })}>
        <h4 className="provider-detail-heading">{t('About')}</h4>
        <p className="muted provider-detail-desc">{entry.description}</p>
        <div className="provider-terms-line">
          <span className="muted">{t('Terms:')}</span>
          <span
            className={`badge ${
              entry.terms.risk === 'low'
                ? 'badge-ok'
                : entry.terms.risk === 'medium'
                  ? 'badge-warn'
                  : 'badge-bad'
            }`}
          >
            {t('{risk} risk', { risk: entry.terms.risk })}
          </span>
          <span className="muted">
            {t('{summary}, checked {checked}.', {
              summary: entry.terms.summary,
              checked: entry.terms.checked,
            })}
          </span>
          <a href={entry.terms.url} target="_blank" rel="noreferrer">
            {t('terms')}
          </a>
        </div>
      </section>

      {supportsOAuthLogin && (
        <section className="provider-detail-group" aria-label={t('{label} sign-in', { label: entry.label })}>
          <h4 className="provider-detail-heading">{t('Sign-in')}</h4>
          {providerId === 'antigravity' && (
            <label className="provider-terms-note small">
              <input
                ref={ackCheckboxRef}
                type="checkbox"
                checked={antigravityAck}
                onChange={(e) => onChangeAntigravityAck(e.target.checked)}
              />
              <span>
                {t(
                  'Google does not support using an Antigravity consumer login (Google AI Pro/Ultra) inside third-party tools such as Emberline and has suspended accounts for it. I accept this risk for my account.',
                )}
              </span>
            </label>
          )}
          <div className="provider-signin-row">
            <button
              type="button"
              className="btn btn-sm"
              disabled={launchingLoginProvider !== null || (providerId === 'antigravity' && !antigravityAck)}
              onClick={onStartLogin}
            >
              {launchingLoginProvider === providerId ? (
                <>
                  {ico(LoaderCircle, true)} {t('Opening terminal…')}
                </>
              ) : isAuthReady && authStatus?.method === 'oauth_cli' ? (
                <>
                  {ico(RefreshCw)} {t('Sign in again')}
                </>
              ) : (
                <>
                  {ico(KeyRound)} {t('Sign in')}
                </>
              )}
            </button>
            {loginCmd && (
              <span className="provider-cmd-pill">
                <span className="muted">{t('Or in an Emberline terminal:')}</span>
                <code className="mono">{loginCmd}</code>
                <button
                  type="button"
                  className="btn btn-sm btn-ghost"
                  onClick={handleCopyLoginCmd}
                  aria-label={t('Copy {command}', { command: loginCmd })}
                >
                  {copiedCmd ? ico(Check) : ico(Copy)} {copiedCmd ? t('Copied') : t('Copy command')}
                </button>
              </span>
            )}
          </div>
        </section>
      )}

      {showApiKeySection && (
        <section className="provider-detail-group" aria-label={t('{label} API key', { label: entry.label })}>
          <h4 className="provider-detail-heading">{t('API key')}</h4>
          {providerId === 'claude' && (
            <ApiKeyField
              label={t('Anthropic API key, if you do not want to use your sign-in')}
              configured={isKeyConfigured}
              placeholder="sk-ant-..."
              onSave={(anthropicApiKey) => form.save({ anthropicApiKey })}
            />
          )}
          {providerId === 'codex' && (
            <ApiKeyField
              label={t('OpenAI API key, if you do not want to use your sign-in')}
              configured={isKeyConfigured}
              placeholder="sk-proj-..."
              onSave={(openaiApiKey) => form.save({ openaiApiKey })}
            />
          )}
          {providerId === 'antigravity' && (
            <p className="muted small">
              {t(
                'Your Google sign-in stays the default. A role uses this key only where you choose API key as its sign-in method. Google bills it per token, and it offers Gemini models only. Aider uses the same key.',
              )}
            </p>
          )}
          {(providerId === 'aider' || providerId === 'antigravity') && (
            <>
              <ApiKeyField
                label={
                  providerId === 'aider'
                    ? t("Google Gemini API key, for Aider's Gemini models")
                    : t('Google Gemini API key')
                }
                configured={Boolean(
                  providerId === 'aider' ? settings.geminiKeyConfigured : settings.geminiKeyStored,
                )}
                placeholder="AIzaSy..."
                onSave={(geminiApiKey) => form.save({ geminiApiKey })}
              />
              {settings.geminiKeyStored && (
                <div className="provider-key-actions">
                  <button
                    type="button"
                    className="btn btn-ghost btn-sm danger"
                    disabled={removingKey}
                    onClick={() => void removeGeminiKey()}
                  >
                    {ico(Trash2)} {t('Remove key')}
                  </button>
                </div>
              )}
            </>
          )}
        </section>
      )}

      <section className="provider-detail-group" aria-label={t('{label} CLI', { label: entry.label })}>
        <h4 className="provider-detail-heading">{t('CLI')}</h4>
        <div className="provider-cli-actions">
          <button
            type="button"
            className="btn btn-sm"
            disabled={isToolBusy || updatingAllTools}
            onClick={() => onToolchainAction(toolStatus?.installed ? 'update' : 'install', false)}
          >
            {isToolBusy ? (
              <>
                {ico(LoaderCircle, true)} {t('Working…')}
              </>
            ) : toolStatus?.installed ? (
              <>
                {ico(RotateCw)} {t('Update')}
              </>
            ) : (
              <>
                {ico(Download)} {t('Install')}
              </>
            )}
          </button>
          <button
            type="button"
            className="btn btn-sm btn-ghost"
            disabled={isToolBusy || updatingAllTools}
            onClick={() => onToolchainAction(toolStatus?.installed ? 'update' : 'install', true)}
          >
            {ico(Terminal)} {t('Run in terminal')}
          </button>
          {toolStatus?.installed && (
            <button
              type="button"
              className="btn btn-sm btn-ghost danger"
              disabled={isToolBusy || updatingAllTools}
              onClick={() => onToolchainAction('uninstall', false)}
            >
              {ico(Trash2)} {t('Uninstall')}
            </button>
          )}
        </div>
        {toolStatus?.lastError && (
          <pre className="provider-cli-error mono" role="alert">
            {toolStatus.lastError}
          </pre>
        )}
        {(toolStatus?.binaryPath || toolStatus?.installCommand) && (
          <div className="provider-cli-meta muted">
            {toolStatus?.binaryPath && (
              <div>{tx('Binary: {binaryPath}', { binaryPath: <code>{toolStatus.binaryPath}</code> })}</div>
            )}
            {toolStatus?.installCommand && (
              <div>
                {tx('Install command: {installCommand}', {
                  installCommand: <code>{toolStatus.installCommand}</code>,
                })}
              </div>
            )}
          </div>
        )}
      </section>

      <section className="provider-detail-group" aria-label={t('{label} models', { label: entry.label })}>
        <h4 className="provider-detail-heading">{t('Models')}</h4>
        <ProviderModels providerId={providerId} />
      </section>
    </div>
  );
}
