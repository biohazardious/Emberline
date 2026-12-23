import type { AgentId, BrainstormSuggestion } from '@emberline/protocol';
import { type FormEvent, useState } from 'react';
import type { Plan } from '../../hooks/usePlan';
import { CATEGORY_LABELS } from '../../planFilter';
import { personaMeta } from '../PersonaBadge';
import { MoreMenu, type MoreMenuItem } from '../ui/MoreMenu';
import { AgentChoice, agentChoiceText } from './AgentChoice';
import { t } from '../../i18n';

const IMPACT_LABELS: Record<BrainstormSuggestion['impact'], string> = {
  high: t('high impact'),
  medium: t('medium impact'),
  low: t('low impact'),
};

/** What could come next: suggested by Emberline or an agent, kept or dismissed by the person. */
export function Ideas({ plan, enabled }: { plan: Plan; enabled: readonly AgentId[] }) {
  const [focus, setFocus] = useState('');
  const ideas = plan.plan?.suggestions ?? [];
  const busy = plan.busy !== undefined;

  const suggest = (e: FormEvent) => {
    e.preventDefault();
    void plan.suggest('instant', focus);
  };
  const more: MoreMenuItem[] = [
    {
      id: 'ideas-agent',
      label: plan.planning ? t('An agent is working on it') : t('Ask an agent for ideas'),
      description: t('Reads the code first; takes a few minutes'),
      disabled: busy || plan.planning,
      onSelect: () => void plan.suggest('agent', focus),
    },
    ...(ideas.length > 0
      ? [
          {
            id: 'ideas-start-all',
            label: t('Start all ideas'),
            disabled: busy,
            onSelect: () =>
              void plan.startIdeas(
                'ideas',
                ideas.map((i) => i.id),
              ),
          },
          {
            id: 'ideas-clear',
            label: t('Dismiss all ideas'),
            danger: true,
            disabled: busy,
            onSelect: () => void plan.clearIdeas(),
          },
        ]
      : []),
  ];

  return (
    <section className="plan-ideas" aria-labelledby="plan-ideas-title">
      <h2 id="plan-ideas-title">{t('Ideas')}</h2>
      <form className="plan-ideas-form" onSubmit={suggest}>
        <input
          className="input"
          aria-label={t('What the ideas should be about')}
          placeholder={t('About anything, or a topic you name')}
          value={focus}
          onChange={(e) => setFocus(e.target.value)}
        />
        <button type="submit" className="btn btn-sm" disabled={busy}>
          {plan.busy === 'suggest-instant' ? t('Thinking…') : t('Suggest ideas')}
        </button>
        <MoreMenu compact items={more} ariaLabel={t('More for ideas')} />
      </form>
      {ideas.length === 0 ? (
        <p className="muted">{t('No ideas yet. The ones you like become tasks in a milestone.')}</p>
      ) : (
        <ul className="plan-items">
          {ideas.map((idea) => (
            <Idea key={idea.id} idea={idea} plan={plan} enabled={enabled} />
          ))}
        </ul>
      )}
    </section>
  );
}

function Idea({
  idea,
  plan,
  enabled,
}: {
  idea: BrainstormSuggestion;
  plan: Plan;
  enabled: readonly AgentId[];
}) {
  const [choosing, setChoosing] = useState(false);
  const busy = plan.busy !== undefined;
  const details = [
    CATEGORY_LABELS[idea.category],
    IMPACT_LABELS[idea.impact],
    personaMeta(idea.persona).label,
    agentChoiceText(idea.preferredAgent, idea.preferredModel),
  ].join(', ');
  return (
    <li className="plan-item">
      <div className="plan-item-main">
        <span className="plan-item-title">{idea.title}</span>
        <p className="plan-idea-why">{idea.rationale}</p>
        <span className="plan-item-details">{details}</span>
      </div>
      <div className="plan-item-side">
        <button
          type="button"
          className="btn btn-sm"
          disabled={busy}
          aria-label={t('Add {title} to the plan', { title: idea.title })}
          onClick={() => void plan.addIdea(idea)}
        >
          {t('Add to plan')}
        </button>
        <button
          type="button"
          className="btn btn-sm"
          disabled={busy}
          aria-label={t('Add {title} to the plan and the board', { title: idea.title })}
          onClick={() => void plan.addIdeaToBoard(idea.id)}
        >
          {t('Add to plan and board')}
        </button>
        <MoreMenu
          compact
          ariaLabel={t('More for {title}', { title: idea.title })}
          items={[
            {
              id: `idea-start-${idea.id}`,
              label: t('Start now'),
              disabled: busy,
              onSelect: () => void plan.startIdeas(idea.id, [idea.id]),
            },
            {
              id: `idea-agent-${idea.id}`,
              label: t('Choose agent and model'),
              onSelect: () => setChoosing(true),
            },
            {
              id: `idea-dismiss-${idea.id}`,
              label: t('Dismiss'),
              danger: true,
              disabled: busy,
              onSelect: () => void plan.removeItem(idea.id),
            },
          ]}
        />
      </div>
      {choosing && (
        <AgentChoice
          agent={idea.preferredAgent}
          model={idea.preferredModel}
          persona={idea.persona}
          enabled={enabled}
          disabled={busy}
          onChange={(agent, model) => void plan.setAgent(idea.id, agent, model)}
          onClose={() => setChoosing(false)}
        />
      )}
    </li>
  );
}
