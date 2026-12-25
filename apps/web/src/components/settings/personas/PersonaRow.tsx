import {
  type FactorySettings,
  getModelInfoForProvider,
  isModelOffered,
  type Persona,
  personaStrength,
  type ReadyAgent,
  REQUIRED_PERSONAS,
  type Route,
} from '@emberline/protocol';
import { ChevronRight, Copy, Pencil, RotateCcw, Trash2 } from 'lucide-react';
import { useId } from 'react';
import { t } from '../../../i18n';
import { useUnsaved } from '../../../keptDrafts';
import { personaMeta } from '../../PersonaBadge';
import { RouteChainEditor } from '../../RouteChainEditor';
import { ico } from '../../SectionState';
import { MoreMenu, type MoreMenuItem } from '../../ui/MoreMenu';
import { ChainSummary, unlistedModelText } from './ChainSummary';
import { PersonaMark, StrengthBars } from './PersonaMark';

export type PersonaAction = 'edit' | 'duplicate' | 'reset' | 'delete';

/** One persona: what it is for, who works for it, and (opened) the agents to change. */
export function PersonaRow({
  persona,
  chain,
  ready,
  settings,
  expanded,
  onToggle,
  onChangeChain,
  onAction,
}: {
  persona: Persona;
  chain: Route[];
  ready: readonly ReadyAgent[];
  settings: FactorySettings;
  expanded: boolean;
  onToggle: () => void;
  onChangeChain: (next: Route[]) => void;
  onAction: (action: PersonaAction) => void;
}) {
  const detailsId = useId();
  const unsaved = useUnsaved('settings/routing/').includes(persona.id);
  const { label, hint } = personaMeta(persona.id);
  const first = chain[0];
  const model = first && getModelInfoForProvider(first.agent, first.model);
  const menu: MoreMenuItem[] = [
    { id: 'edit', label: t('Edit'), icon: ico(Pencil), onSelect: () => onAction('edit') },
    // The Product Owner splits up work, which only one persona does.
    ...(persona.basedOn === 'product_owner'
      ? []
      : [{ id: 'duplicate', label: t('Duplicate'), icon: ico(Copy), onSelect: () => onAction('duplicate') }]),
    ...(persona.edited
      ? [
          {
            id: 'reset',
            label: t('Reset to original'),
            icon: ico(RotateCcw),
            onSelect: () => onAction('reset'),
          },
        ]
      : []),
    ...(REQUIRED_PERSONAS.includes(persona.id)
      ? []
      : [
          {
            id: 'delete',
            label: t('Delete'),
            icon: ico(Trash2),
            danger: true,
            onSelect: () => onAction('delete'),
          },
        ]),
  ];

  return (
    <div className="persona-row" data-persona-row={persona.id}>
      <div className="persona-row-main">
        <PersonaMark id={persona.id} />
        <div className="persona-row-text">
          <div className="persona-row-name">
            <strong>{label}</strong>
            {!persona.builtIn && <span className="badge">{t('Yours')}</span>}
            {persona.edited && <span className="badge">{t('Edited')}</span>}
            {unsaved && <span className="badge badge-warn">{t('Not saved')}</span>}
          </div>
          {hint && <p className="persona-row-hint muted">{hint}</p>}
          <ChainSummary chain={chain} ready={ready} brief />
        </div>
        <div className="persona-row-controls">
          <StrengthBars strength={model?.rank ?? personaStrength(persona.id)} />
          <MoreMenu compact ariaLabel={t('More for {name}', { name: label })} items={menu} />
          <button
            type="button"
            className="icon-btn"
            aria-expanded={expanded}
            aria-controls={expanded ? detailsId : undefined}
            aria-label={
              expanded
                ? t('Hide the agents of {name}', { name: label })
                : t('Change the agents of {name}', { name: label })
            }
            onClick={onToggle}
          >
            <ChevronRight
              className={`icon ui-disclosure-chevron${expanded ? ' ui-disclosure-chevron-open' : ''}`}
              aria-hidden="true"
            />
          </button>
        </div>
      </div>
      {expanded && (
        <div id={detailsId} className="persona-row-details">
          <RouteChainEditor
            persona={persona.id}
            value={chain}
            onChange={onChangeChain}
            enabledProviders={settings.enabledProviders}
            readyAgents={ready}
            keyConfigured={{
              claude: settings.anthropicKeyStored,
              codex: settings.openaiKeyStored,
              antigravity: settings.geminiKeyStored,
              aider: settings.anthropicKeyStored || settings.openaiKeyStored || settings.geminiKeyStored,
            }}
          />
          {chain
            .filter((route) => !isModelOffered(route.agent, route.model))
            .map((route) => (
              <p key={`${route.agent} ${route.model} ${route.credential}`} className="persona-row-unlisted">
                {unlistedModelText(route)}
              </p>
            ))}
          {model && <p className="muted persona-row-model">{t(model.description)}</p>}
        </div>
      )}
    </div>
  );
}
