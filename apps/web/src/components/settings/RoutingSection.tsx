import { type AgentPersona, type ModelCapabilityTier, selectProviderModelByTier } from '@emberline/protocol';
import { type FormEvent, useState } from 'react';
import { PERSONA_LIST } from '../PersonaBadge';
import { HelpHint } from '../ui/HelpHint';
import { SaveBar } from '../ui/SaveBar';
import { PersonaRouteRow } from './providers/PersonaRouteRow';
import { PresetMenu } from './providers/PresetMenu';
import './providers/providers.css';
import { samePersonaRoutes } from './settingsDraft';
import { buildPresetRoutes, type CapabilityPreset } from './settingsMeta';
import type { SettingsForm } from './useSettingsForm';
import { t } from '../../i18n';

/** Which agent and model each persona works with, and what takes over. Edited as a whole, then saved. */
export function RoutingSection({
  form: { settings, save, setNotice, drafts, setDraft },
}: {
  form: SettingsForm;
}) {
  const { defaultAgent, enabledProviders } = settings;
  const [saving, setSaving] = useState(false);
  const personaRoutes = drafts.routes ?? settings.personaRoutes;
  const dirty = !samePersonaRoutes(personaRoutes, settings.personaRoutes);
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (!dirty) return;
    setSaving(true);
    if (await save({ personaRoutes })) setDraft({ routes: null });
    setSaving(false);
  };
  const [expandedPersonas, setExpandedPersonas] = useState<Set<AgentPersona>>(() => new Set());

  const togglePersonaExpanded = (persona: AgentPersona) => {
    setExpandedPersonas((prev) => {
      const next = new Set(prev);
      if (next.has(persona)) next.delete(persona);
      else next.add(persona);
      return next;
    });
  };

  const selectTier = (persona: AgentPersona, tier: ModelCapabilityTier) => {
    const [first, ...rest] = personaRoutes[persona];
    if (!first) return;
    const model = selectProviderModelByTier(first.agent, tier, persona);
    setDraft({ routes: { ...personaRoutes, [persona]: [{ ...first, model }, ...rest] } });
  };

  const applyPreset = (preset: CapabilityPreset) => {
    const { routes, notice } = buildPresetRoutes(
      preset,
      personaRoutes,
      enabledProviders,
      defaultAgent,
      settings.antigravityTermsAcknowledged,
    );
    setDraft({ routes });
    setNotice(notice);
  };

  return (
    <form
      className="providers-view"
      aria-labelledby="providers-routing-heading"
      onSubmit={(e) => void submit(e)}
    >
      <header className="providers-view-head">
        <div className="providers-view-title-group">
          <h2 id="providers-routing-heading" className="settings-own-title">
            {t('Agent per persona')}
          </h2>
          <HelpHint topic={t('how ranks work')}>
            <div className="providers-hint-body">
              <p>
                {t(
                  'The first agent does the work. The ones below it take over when it has reached its limit, if you chose that under Usage limits.',
                )}
              </p>
              <p>
                {t(
                  'Each persona has a recommended model strength from 1 to 5: the highest for Architect and Product Owner, a middle one for QA.',
                )}
              </p>
            </div>
          </HelpHint>
        </div>

        <div className="providers-view-actions">
          <PresetMenu enabledProviders={enabledProviders} onSelectPreset={applyPreset} />
        </div>
      </header>

      <div className="persona-route-list" role="list" aria-label={t('Persona routes')}>
        {PERSONA_LIST.map((meta) => (
          <div key={meta.id} role="listitem">
            <PersonaRouteRow
              personaKey={meta.id}
              label={meta.label}
              chain={personaRoutes[meta.id] ?? []}
              enabledProviders={enabledProviders}
              settings={settings}
              expanded={expandedPersonas.has(meta.id)}
              onToggleExpand={() => togglePersonaExpanded(meta.id)}
              onChangeChain={(next) => setDraft({ routes: { ...personaRoutes, [meta.id]: next } })}
              onSelectTier={(tier) => selectTier(meta.id, tier)}
            />
          </div>
        ))}
      </div>
      <SaveBar dirty={dirty} saving={saving} onDiscard={() => setDraft({ routes: null })} />
    </form>
  );
}
