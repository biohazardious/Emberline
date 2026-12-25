import {
  allPersonas,
  type FactorySettings,
  type Persona,
  type PersonaRouteMap,
  type PersonaSetup,
  readyAgents,
  setupAvailable,
} from '@emberline/protocol';
import { Plus, SlidersHorizontal, Sparkles } from 'lucide-react';
import { type FormEvent, useMemo, useState } from 'react';
import { api, errorMessage } from '../../api';
import { useToolchainStatus } from '../../hooks/useSettingsQueries';
import { t } from '../../i18n';
import { personaMeta } from '../PersonaBadge';
import { Disclosure } from '../ui/Disclosure';
import { HelpHint } from '../ui/HelpHint';
import { saySaved } from '../../savedNotice';
import { SaveBar } from '../ui/SaveBar';
import { SettingsGroup, SwitchRow } from './fields';
import { DeletePersona } from './personas/DeletePersona';
import { PersonaEditor } from './personas/PersonaEditor';
import { PersonaMark } from './personas/PersonaMark';
import { type PersonaAction, PersonaRow } from './personas/PersonaRow';
import './personas/personas.css';
import { SetupDialog } from './personas/SetupDialog';
import './providers/providers.css';
import { samePersonaRoutes } from './settingsDraft';
import type { SettingsForm } from './useSettingsForm';

type Open =
  | { kind: 'add'; copy?: Persona }
  | { kind: 'edit' | 'delete'; persona: Persona }
  | { kind: 'setup'; start: 'ai' | PersonaSetup };

/** When the next agent of a chain takes over. Each switch saves at once. */
function TakeOver({
  form: { settings, save },
  routes,
  onAddFallbacks,
}: {
  form: SettingsForm;
  routes: PersonaRouteMap;
  /** Absent when no other agent is ready. */
  onAddFallbacks?: () => void;
}) {
  const { newRuns, inFlight, failed } = settings.quotaPolicy;
  const atLimit = newRuns === 'fallback' && inFlight === 'fallback';
  const onFailure = failed === 'fallback';
  const alone = allPersonas().filter((p) => !p.removed && (routes[p.id]?.length ?? 0) < 2);
  const choice = (on: boolean) => (on ? 'fallback' : 'wait');
  return (
    <SettingsGroup
      title={t("When an agent can't go on")}
      now={
        atLimit && onFailure
          ? t('The next agent goes on at a usage limit and after a failure.')
          : atLimit
            ? t('The next agent goes on at a usage limit. After a failure, the task waits for you.')
            : onFailure
              ? t('The next agent goes on after a failure. At a usage limit, the task waits.')
              : t('The task waits, at a usage limit and after a failure.')
      }
      help={t('Which agent is next is the order in the list above.')}
    >
      <SwitchRow
        label={t('At its usage limit')}
        summary={
          newRuns !== inFlight
            ? t('Now only some tasks go on with the next agent.')
            : atLimit
              ? t('The next agent goes on with the task.')
              : t('The task waits until the limit resets.')
        }
        checked={atLimit}
        onChange={(on) => void save({ quotaPolicy: { newRuns: choice(on), inFlight: choice(on) } })}
      />
      <SwitchRow
        label={t('When it fails')}
        summary={
          onFailure
            ? t('The next agent goes on, also when one is not installed or signed in.')
            : t('The task waits for you, also when an agent is not installed or signed in.')
        }
        checked={onFailure}
        onChange={(on) => void save({ quotaPolicy: { failed: choice(on) } })}
      />
      {(atLimit || onFailure) && alone.length > 0 && (
        <p className="persona-alone" role="note">
          <span>
            {t('No other agent takes over for: {names}', {
              names: alone.map((p) => personaMeta(p.id).label).join(', '),
            })}
          </span>
          {onAddFallbacks && (
            <button type="button" className="btn btn-sm" onClick={onAddFallbacks}>
              {t('Add fallbacks')}
            </button>
          )}
        </p>
      )}
    </SettingsGroup>
  );
}

/** The personas, and which agents work for each. Agents are edited as a whole, then saved. */
export function RoutingSection({ form }: { form: SettingsForm }) {
  const { settings, save, setSettings, setError, drafts, setDraft } = form;
  const [saving, setSaving] = useState(false);
  const [open, setOpen] = useState<Open | null>(null);
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(() => new Set());
  const { data: toolchain } = useToolchainStatus(false);
  // Until that is known, an agent counts as installed: a warning that goes away by itself helps nobody.
  const ready = useMemo(
    () =>
      readyAgents(
        settings,
        (agent) => toolchain?.tools.find((tool) => tool.provider === agent)?.installed ?? true,
      ),
    [settings, toolchain],
  );
  // A persona added since the draft began is not in it.
  const routes: PersonaRouteMap = { ...settings.personaRoutes, ...drafts.routes };
  const dirty = !samePersonaRoutes(routes, settings.personaRoutes);
  const personas = allPersonas();
  const deleted = personas.filter((p) => p.removed);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (!dirty) return;
    setSaving(true);
    if (await save({ personaRoutes: routes })) setDraft({ routes: null });
    setSaving(false);
  };
  const toggle = (id: string) =>
    setExpanded((prev) => {
      const next = new Set(prev);
      if (!next.delete(id)) next.add(id);
      return next;
    });
  const saved = (next: FactorySettings) => {
    setSettings(next);
    saySaved();
  };
  const change = async (persona: Persona, how: 'reset' | 'restore') => {
    setError(null);
    try {
      saved(await api<FactorySettings>(`/api/personas/${persona.id}/${how}`, 'POST'));
    } catch (e) {
      setError(errorMessage(e));
    }
  };
  const act = (persona: Persona, action: PersonaAction) => {
    if (action === 'reset') void change(persona, 'reset');
    else if (action === 'duplicate') setOpen({ kind: 'add', copy: persona });
    else setOpen({ kind: action, persona });
  };
  const close = () => setOpen(null);

  return (
    <>
      <form
        className="providers-view persona-page"
        aria-labelledby="providers-routing-heading"
        onSubmit={(e) => void submit(e)}
      >
        <header className="providers-view-head">
          <div className="providers-view-title-group">
            <h2 id="providers-routing-heading" className="settings-own-title">
              {t('Agent per persona')}
            </h2>
            <HelpHint topic={t('how personas work')}>
              <div className="providers-hint-body">
                <p>{t('A persona is a role a task is given to, with its own instructions and agents.')}</p>
                <p>{t('The first agent does the work. The ones after it take over when it cannot go on.')}</p>
                <p>{t('The five bars show how strong the first model is.')}</p>
              </div>
            </HelpHint>
          </div>
          <div className="providers-view-actions">
            <button
              type="button"
              className="btn btn-sm"
              onClick={() => setOpen({ kind: 'setup', start: 'ai' })}
            >
              <Sparkles className="icon" aria-hidden="true" />
              {t('Suggest with AI')}
            </button>
            <button
              type="button"
              className="btn btn-sm"
              onClick={() => setOpen({ kind: 'setup', start: 'balanced' })}
            >
              <SlidersHorizontal className="icon" aria-hidden="true" />
              {t('Presets')}
            </button>
            <button type="button" className="btn btn-sm" onClick={() => setOpen({ kind: 'add' })}>
              <Plus className="icon" aria-hidden="true" />
              {t('Add persona')}
            </button>
          </div>
        </header>

        <div className="persona-route-list" role="list" aria-label={t('Personas')}>
          {personas
            .filter((p) => !p.removed)
            .map((persona) => (
              <div key={persona.id} role="listitem">
                <PersonaRow
                  persona={persona}
                  chain={routes[persona.id] ?? []}
                  ready={ready}
                  settings={settings}
                  expanded={expanded.has(persona.id)}
                  onToggle={() => toggle(persona.id)}
                  onChangeChain={(next) => setDraft({ routes: { ...routes, [persona.id]: next } })}
                  onAction={(action) => act(persona, action)}
                />
              </div>
            ))}
        </div>
        {deleted.length > 0 && (
          <Disclosure label={t('Deleted personas ({count})', { count: deleted.length })}>
            <ul className="persona-deleted">
              {deleted.map((persona) => (
                <li key={persona.id}>
                  <PersonaMark id={persona.id} />
                  <span>{personaMeta(persona.id).label}</span>
                  <button
                    type="button"
                    className="btn btn-sm"
                    onClick={() => void change(persona, 'restore')}
                  >
                    {t('Restore')}
                  </button>
                </li>
              ))}
            </ul>
          </Disclosure>
        )}
        <SaveBar dirty={dirty} saving={saving} onDiscard={() => setDraft({ routes: null })} />
      </form>

      <TakeOver
        form={form}
        routes={routes}
        onAddFallbacks={
          setupAvailable('fallbacks', ready)
            ? () => setOpen({ kind: 'setup', start: 'fallbacks' })
            : undefined
        }
      />

      {(open?.kind === 'add' || open?.kind === 'edit') && (
        <PersonaEditor
          persona={open.kind === 'edit' ? open.persona : undefined}
          copy={open.kind === 'add' ? open.copy : undefined}
          onSaved={saved}
          onClose={close}
        />
      )}
      {open?.kind === 'delete' && <DeletePersona persona={open.persona} onSaved={saved} onClose={close} />}
      {open?.kind === 'setup' && (
        <SetupDialog
          start={open.start}
          routes={routes}
          ready={ready}
          onUse={(next) => setDraft({ routes: next })}
          onClose={close}
        />
      )}
    </>
  );
}
