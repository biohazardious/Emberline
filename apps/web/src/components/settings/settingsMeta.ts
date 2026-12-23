import {
  type AgentId,
  type CliToolStatus,
  type ModelCapabilityTier,
  PERSONA_CAPABILITY_TARGETS,
  type PersonaRouteMap,
  keyIsDefault,
  PROVIDER_RUNTIME,
  type ProviderAuthStatus,
  type Route,
  selectProviderModelByRank,
} from '@emberline/protocol';
import { PERSONA_BY_ID, PERSONA_LIST } from '../PersonaBadge';
import { t, tServer } from '../../i18n';

export const ALL_PROVIDER_IDS: AgentId[] = ['claude', 'codex', 'antigravity', 'copilot', 'aider', 'opencode'];
export const OAUTH_LOGIN_PROVIDERS: AgentId[] = ['claude', 'antigravity', 'codex', 'copilot'];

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

export const TIER_COLORS: Record<
  ModelCapabilityTier,
  { bg: string; border: string; text: string; label: string }
> = {
  high: {
    bg: 'color-mix(in srgb, var(--violet) 14%, transparent)',
    border: 'color-mix(in srgb, var(--violet) 45%, transparent)',
    text: 'var(--violet)',
    label: t('HIGH (★4–5)'),
  },
  medium: {
    bg: 'color-mix(in srgb, var(--info) 14%, transparent)',
    border: 'color-mix(in srgb, var(--info) 45%, transparent)',
    text: 'var(--info)',
    label: t('MEDIUM (★3)'),
  },
  low: {
    bg: 'color-mix(in srgb, var(--ok) 14%, transparent)',
    border: 'color-mix(in srgb, var(--ok) 45%, transparent)',
    text: 'var(--ok)',
    label: t('LOW (★1–2)'),
  },
};

/**
 * A single route; keeps the credential of `prior` (the first route the user had) when the provider
 * still supports it. Another agent's API key does not put Antigravity on its paid key.
 */
export function defaultRoute(agent: AgentId, model: Route['model'], prior?: Route): Route {
  const allowed = PROVIDER_RUNTIME[agent].credentials;
  const keep =
    prior &&
    allowed.includes(prior.credential) &&
    (prior.credential !== 'api_key' || prior.agent === agent || keyIsDefault(agent));
  return { agent, model, credential: keep ? prior.credential : allowed[0]! };
}

export type CapabilityPreset = 'auto-rank' | 'multi-provider';

export function buildPresetRoutes(
  preset: CapabilityPreset,
  personaRoutes: PersonaRouteMap,
  enabledProviders: AgentId[],
  defaultAgent: AgentId,
  antigravityAcknowledged = false,
): { routes: PersonaRouteMap; notice: string } {
  if (preset === 'multi-provider') {
    const core: AgentId = enabledProviders.includes('claude') ? 'claude' : (enabledProviders[0] ?? 'claude');
    // The UI/UX and QA specialist is Antigravity, but only once it is enabled and its terms are
    // acknowledged; until then UI/UX keeps its route, and QA goes to Codex when it can.
    const specialist = enabledProviders.includes('antigravity') && antigravityAcknowledged;
    const pick = (agent: AgentId, rank: number, chain: Route[]): Route[] => [
      defaultRoute(agent, selectProviderModelByRank(agent, rank), chain[0]),
    ];
    const ui = specialist ? pick('antigravity', 5, personaRoutes.ui_ux) : personaRoutes.ui_ux;
    const qa = specialist
      ? pick('antigravity', 3, personaRoutes.qa)
      : enabledProviders.includes('codex')
        ? pick('codex', 3, personaRoutes.qa)
        : personaRoutes.qa;
    // Personas left on their own route keep their fallbacks too; the notice must not say otherwise.
    const kept = (['ui_ux', 'qa'] as const)
      .filter((p) => (p === 'ui_ux' ? ui : qa) === personaRoutes[p])
      .map((p) => PERSONA_BY_ID[p].label);
    const fallbacks =
      kept.length === 0
        ? t('Fallbacks were reset.')
        : kept.length === 1
          ? t(
              'Fallbacks were reset, except {kept}, which kept its route: Antigravity is not enabled with its terms acknowledged.',
              { kept: kept[0] ?? '' },
            )
          : t(
              'Fallbacks were reset, except {kept}, which kept their routes: Antigravity is not enabled with its terms acknowledged.',
              { kept: t('{first} and {second}', { first: kept[0] ?? '', second: kept[1] ?? '' }) },
            );
    return {
      routes: {
        product_owner: [
          defaultRoute(core, selectProviderModelByRank(core, 5), personaRoutes.product_owner[0]),
        ],
        architect: [defaultRoute(core, selectProviderModelByRank(core, 5), personaRoutes.architect[0])],
        ui_ux: ui,
        coder: [defaultRoute(core, selectProviderModelByRank(core, 4), personaRoutes.coder[0])],
        dba: [defaultRoute(core, selectProviderModelByRank(core, 4), personaRoutes.dba[0])],
        qa,
        security: [defaultRoute(core, selectProviderModelByRank(core, 4), personaRoutes.security[0])],
      },
      notice: t('The work is split over your agents. {fallbacks} Save to keep it.', { fallbacks }),
    };
  }

  const next: PersonaRouteMap = { ...personaRoutes };
  for (const meta of PERSONA_LIST) {
    const p = meta.id;
    const agent = personaRoutes[p][0]?.agent ?? defaultAgent ?? 'claude';
    const model = selectProviderModelByRank(agent, PERSONA_CAPABILITY_TARGETS[p].recommendedRank);
    next[p] = [defaultRoute(agent, model, personaRoutes[p][0])];
  }
  return {
    routes: next,
    notice: t('Each persona has the model of its rank. Fallbacks were reset. Save to keep it.'),
  };
}
