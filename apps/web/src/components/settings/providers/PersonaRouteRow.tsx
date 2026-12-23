import {
  type AgentId,
  type AgentPersona,
  type FactorySettings,
  getModelInfoForProvider,
  type ModelCapabilityTag,
  type ModelCapabilityTier,
  PERSONA_CAPABILITY_TARGETS,
  PROVIDER_REGISTRY,
  type Route,
} from '@emberline/protocol';
import { Brain, ChevronRight, Laptop, type LucideIcon, Palette, Zap } from 'lucide-react';
import { useId } from 'react';
import { onOwnServer } from '../../../localModels';
import { CREDENTIAL_LABEL, RouteChainEditor } from '../../RouteChainEditor';
import { ico } from '../../SectionState';
import './providers.css';
import { language, t } from '../../../i18n';

const CAPABILITY_TAG_META: Record<ModelCapabilityTag, { label: string; icon: LucideIcon }> = {
  reasoning: { label: t('Reasoning'), icon: Brain },
  code: { label: t('Code'), icon: Laptop },
  ui_ux: { label: 'UI/UX', icon: Palette },
  fast: { label: t('Fast'), icon: Zap },
};

export interface PersonaRouteRowProps {
  personaKey: AgentPersona;
  label: string;
  chain: Route[];
  enabledProviders: AgentId[];
  settings: FactorySettings | undefined;
  expanded: boolean;
  onToggleExpand: () => void;
  onChangeChain: (next: Route[]) => void;
  onSelectTier: (tier: ModelCapabilityTier) => void;
}

export function PersonaRouteRow({
  personaKey,
  label,
  chain,
  enabledProviders,
  settings,
  expanded,
  onToggleExpand,
  onChangeChain,
  onSelectTier,
}: PersonaRouteRowProps) {
  const detailsId = useId();
  const targetSpec = PERSONA_CAPABILITY_TARGETS[personaKey];
  const firstRoute = chain[0];
  const selectedAgent: AgentId = firstRoute?.agent ?? enabledProviders[0] ?? 'claude';
  const providerEntry = PROVIDER_REGISTRY[selectedAgent];
  const selectedModel = firstRoute?.model ?? 'auto';
  const selectedCredential = firstRoute?.credential ?? 'login';
  const modelInfo = getModelInfoForProvider(selectedAgent, selectedModel);
  const activeTier: ModelCapabilityTier = modelInfo?.tier ?? targetSpec.recommendedTier;
  const activeRank = modelInfo?.rank ?? targetSpec.recommendedRank;
  const fallbackCount = Math.max(0, chain.length - 1);

  const firstRouteSummary = `${providerEntry.shortLabel}, ${modelInfo?.shortLabel ?? selectedModel}, ${onOwnServer({ agent: selectedAgent, model: selectedModel }) ? t('on your server') : CREDENTIAL_LABEL[selectedCredential].toLocaleLowerCase(language)}`;

  return (
    <div className="persona-route-row" data-persona-row={personaKey}>
      <div className="persona-route-row-main">
        <div className="persona-route-identity">
          <strong className="persona-route-name">{label}</strong>
        </div>

        <div className="persona-route-summary">
          <span className="persona-route-first">{firstRouteSummary}</span>
          {fallbackCount > 0 && (
            <span className="persona-route-fallbacks">
              +{fallbackCount} {fallbackCount === 1 ? t('fallback') : t('fallbacks')}
            </span>
          )}
        </div>

        <div className="persona-route-controls">
          {activeRank !== undefined && (
            <span className="muted small">{t('Strength {activeRank} of 5', { activeRank })}</span>
          )}
          <button
            type="button"
            className="icon-btn"
            aria-expanded={expanded}
            aria-controls={expanded ? detailsId : undefined}
            aria-label={
              expanded ? t('Hide {label} routing', { label }) : t('Show {label} routing', { label })
            }
            onClick={onToggleExpand}
          >
            <ChevronRight
              className={`icon ui-disclosure-chevron${expanded ? ' ui-disclosure-chevron-open' : ''}`}
              aria-hidden="true"
            />
          </button>
        </div>
      </div>

      {expanded && (
        <div id={detailsId} className="persona-route-details">
          <p className="muted persona-target-summary">{t(targetSpec.summary)}</p>

          <RouteChainEditor
            persona={personaKey}
            value={chain}
            onChange={onChangeChain}
            enabledProviders={enabledProviders}
            keyConfigured={{
              claude: Boolean(settings?.anthropicKeyStored),
              codex: Boolean(settings?.openaiKeyStored),
              antigravity: Boolean(settings?.geminiKeyStored),
              aider: Boolean(
                settings?.anthropicKeyStored || settings?.openaiKeyStored || settings?.geminiKeyStored,
              ),
            }}
          />

          <div className="persona-tier-bar">
            <span className="muted persona-tier-target">
              {t('Aims for strength {recommendedRank} of 5', { recommendedRank: targetSpec.recommendedRank })}
            </span>
            <div className="segmented" role="radiogroup" aria-label={t('{label} tier', { label })}>
              {(['low', 'medium', 'high'] as const).map((tierKey) => {
                const isCurrentTier = activeTier === tierKey && selectedModel !== 'auto';
                const tierLabel =
                  tierKey === 'low' ? t('Low') : tierKey === 'medium' ? t('Medium') : t('High');
                return (
                  <button
                    key={tierKey}
                    type="button"
                    role="radio"
                    aria-checked={isCurrentTier}
                    className={isCurrentTier ? 'active' : ''}
                    onClick={() => onSelectTier(tierKey)}
                  >
                    {tierLabel}
                  </button>
                );
              })}
            </div>
          </div>

          {modelInfo && (
            <div className="persona-model-meta">
              <div className="persona-model-tags">
                {modelInfo.capabilities.map((cap) => {
                  const cMeta = CAPABILITY_TAG_META[cap];
                  return (
                    <span key={cap} className="persona-model-tag">
                      {ico(cMeta.icon)} {cMeta.label}
                    </span>
                  );
                })}
              </div>
              <p className="muted persona-model-desc">{t(modelInfo.description)}</p>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
