import type { AgentId, CliToolStatus, FactorySettings, ProviderAuthStatus } from '@emberline/protocol';
import { t, tServer } from '../../i18n';

export const ALL_PROVIDER_IDS: AgentId[] = ['claude', 'codex', 'antigravity', 'copilot', 'aider', 'opencode'];
export const OAUTH_LOGIN_PROVIDERS: AgentId[] = ['claude', 'antigravity', 'codex', 'copilot'];

/** Whether an API key is there that this agent works with. */
export function keyConfigured(
  settings: Pick<FactorySettings, 'anthropicKeyConfigured' | 'openaiKeyConfigured' | 'geminiKeyConfigured'>,
  id: AgentId,
): boolean {
  const { anthropicKeyConfigured, openaiKeyConfigured, geminiKeyConfigured } = settings;
  if (id === 'claude') return Boolean(anthropicKeyConfigured);
  if (id === 'codex') return Boolean(openaiKeyConfigured);
  return id === 'aider' && Boolean(anthropicKeyConfigured || openaiKeyConfigured || geminiKeyConfigured);
}

export type ProviderStatusKind = 'installing' | 'error' | 'off' | 'not_installed' | 'not_signed_in' | 'ready';

export interface ProviderStatusResult {
  kind: ProviderStatusKind;
  state: ProviderStatusKind;
  label: string;
}

export interface ProviderStatusInput {
  enabled: boolean;
  installing?: boolean;
  toolStatus?: Pick<CliToolStatus, 'installed' | 'installing' | 'lastError'> | null;
  authStatus?: Partial<Pick<ProviderAuthStatus, 'authenticated' | 'label' | 'cliInstalled'>> | null;
  keyConfigured?: boolean;
  installed?: boolean;
  signedIn?: boolean;
  lastError?: string | null;
  authLabel?: string | null;
}

/**
 * Composite status for a provider row in Settings → Agents.
 * Precedence: installing → error → off → not_installed → not_signed_in → ready.
 */
export function providerStatus(input: ProviderStatusInput): ProviderStatusResult {
  const isInstalling = Boolean(input.installing || input.toolStatus?.installing);
  if (isInstalling) {
    return { kind: 'installing', state: 'installing', label: t('Installing…') };
  }

  const lastError = input.lastError !== undefined ? input.lastError : input.toolStatus?.lastError;
  if (lastError && lastError.trim().length > 0) {
    return { kind: 'error', state: 'error', label: t('Install failed') };
  }

  if (!input.enabled) {
    return { kind: 'off', state: 'off', label: t('Off') };
  }

  const isInstalled =
    input.installed ?? input.toolStatus?.installed ?? input.authStatus?.cliInstalled ?? false;
  if (!isInstalled) {
    return { kind: 'not_installed', state: 'not_installed', label: t('CLI not installed') };
  }

  const isSignedIn =
    input.signedIn ?? (Boolean(input.authStatus?.authenticated) || Boolean(input.keyConfigured));
  if (!isSignedIn) {
    return { kind: 'not_signed_in', state: 'not_signed_in', label: t('Not signed in') };
  }

  const customLabel =
    input.authLabel ?? (input.authStatus?.authenticated !== false ? input.authStatus?.label : undefined);
  const label = tServer(customLabel?.trim() || '') || t('Ready');
  return { kind: 'ready', state: 'ready', label };
}
