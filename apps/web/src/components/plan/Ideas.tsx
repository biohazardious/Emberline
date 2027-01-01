import type { AgentId, BrainstormSuggestion } from '@emberline/protocol';
import { Bot, ChevronDown, Plus } from 'lucide-react';
import { type FormEvent, useEffect, useRef, useState } from 'react';
import type { Plan } from '../../hooks/usePlan';
import { CATEGORY_LABELS } from '../../planFilter';
import { personaMeta } from '../PersonaBadge';
import { toastUndo } from '../../toast';
import { readStorage, writeStorage } from '../sidebar/shellHelpers';
import { MoreMenu, type MoreMenuItem } from '../ui/MoreMenu';
import { AgentChoice, agentChoiceText } from './AgentChoice';
import { Instructions } from './Instructions';
import { t } from '../../i18n';

const IMPACT_LABELS: Record<BrainstormSuggestion['impact'], string> = {
  high: t('high impact'),
  medium: t('medium impact'),
  low: t('low impact'),
};

type AddTo = 'plan' | 'board';
const ADD_TO_KEY = 'emberline.ideaAddTo';
/** So long a dismissed idea can be taken back; only then it is removed for good. */
const UNDO_MS = 8_000;

/** Ideas that were dismissed a moment ago: gone from the list, and removed when nobody wants them back. */
function useDismissed(remove: (id: string) => Promise<boolean>) {
  const [hidden, setHidden] = useState<ReadonlySet<string>>(new Set());
  const waiting = useRef(new Map<string, ReturnType<typeof setTimeout>>());
  const messages = useRef(new Map<string, () => void>());
  const removeNow = useRef(remove);
  removeNow.current = remove;
  const show = (id: string) => setHidden((ids) => new Set([...ids].filter((x) => x !== id)));

  useEffect(() => {
    const timers = waiting.current;
    const open = messages.current;
    // Leaving the page is no change of mind; after that there is nothing left to take back.
    return () => {
      for (const [id, timer] of timers) {
        clearTimeout(timer);
        open.get(id)?.();
        void removeNow.current(id);
      }
      timers.clear();
    };
  }, []);

  const dismiss = (idea: BrainstormSuggestion) => {
    const { id } = idea;
    const finish = async () => {
      // Another change to the plan is under way; this one waits for it.
      if (await removeNow.current(id)) waiting.current.delete(id);
      else if (waiting.current.has(id))
        waiting.current.set(
          id,
          setTimeout(() => void finish(), 1_000),
        );
    };
    setHidden((ids) => new Set([...ids, id]));
    waiting.current.set(
      id,
      setTimeout(() => void finish(), UNDO_MS),
    );
    const close = toastUndo(
      t('Dismissed “{title}”.', { title: idea.title }),
      () => {
        clearTimeout(waiting.current.get(id));
        waiting.current.delete(id);
        show(id);
      },
      UNDO_MS,
    );
    messages.current.set(id, close);
  };
  return { hidden, dismiss };
}

/** What could come next: suggested by Emberline or an agent, kept or dismissed by the person. */
export function Ideas({ plan, enabled }: { plan: Plan; enabled: readonly AgentId[] }) {
  const [focus, setFocus] = useState('');
  const { hidden, dismiss } = useDismissed(plan.removeItem);
  const ideas = (plan.plan?.suggestions ?? []).filter((idea) => !hidden.has(idea.id));
  // The button does what it did last; the other way is behind its arrow.
  const [addTo, setAddTo] = useState<AddTo>(() => (readStorage(ADD_TO_KEY) === 'board' ? 'board' : 'plan'));
  const add = (idea: BrainstormSuggestion, to: AddTo) => {
    setAddTo(to);
    writeStorage(ADD_TO_KEY, to);
    void (to === 'board' ? plan.addIdeaToBoard(idea.id) : plan.addIdea(idea));
  };
  const busy = plan.busy !== undefined;

  const suggest = (e: FormEvent) => {
    e.preventDefault();
    void plan.suggest('instant', focus);
  };
  const more: MoreMenuItem[] = [
    {
      id: 'ideas-start-all',
      label: t('Start all ideas'),
      disabled: busy,
      onSelect: () => {
        const question =
          ideas.length === 1
            ? t('Start 1 task? It becomes a task on the board, and its agent begins at once.')
            : t('Start {count} tasks? Each idea becomes a task on the board, and the agents begin at once.', {
                count: ideas.length,
              });
        if (window.confirm(question))
          void plan.startIdeas(
            'ideas',
            ideas.map((i) => i.id),
          );
      },
    },
    {
      id: 'ideas-clear',
      label: t('Dismiss all ideas'),
      danger: true,
      disabled: busy,
      onSelect: () => {
        if (window.confirm(t('Dismiss all ideas? They cannot be brought back.'))) void plan.clearIdeas();
      },
    },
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
        <button
          type="button"
          className="btn btn-sm"
          disabled={busy || plan.planning}
          aria-describedby="plan-ideas-hint"
          onClick={() => void plan.suggest('agent', focus)}
        >
          <Bot className="icon" aria-hidden />
          {plan.busy === 'suggest-agent' ? t('Starting…') : plan.planning ? t('Working…') : t('Ask an agent')}
        </button>
        {ideas.length > 0 && <MoreMenu compact items={more} ariaLabel={t('More for ideas')} />}
      </form>
      <p id="plan-ideas-hint" className="muted">
        {t('Suggest ideas answers at once. An agent reads the code first and takes a few minutes.')}
      </p>
      {ideas.length === 0 ? (
        <p className="muted">{t('No ideas yet. The ones you like become tasks in a milestone.')}</p>
      ) : (
        <ul className="plan-items">
          {ideas.map((idea) => (
            <Idea
              key={idea.id}
              idea={idea}
              plan={plan}
              enabled={enabled}
              addTo={addTo}
              onAdd={(to) => add(idea, to)}
              onDismiss={() => dismiss(idea)}
            />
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
  addTo,
  onAdd,
  onDismiss,
}: {
  idea: BrainstormSuggestion;
  plan: Plan;
  enabled: readonly AgentId[];
  /** Where the button puts it. */
  addTo: AddTo;
  onAdd: (to: AddTo) => void;
  onDismiss: () => void;
}) {
  const [choosing, setChoosing] = useState(false);
  const busy = plan.busy !== undefined;
  const [whole, setWhole] = useState(false);
  const labels: Record<AddTo, { text: string; name: string }> = {
    plan: {
      text: t('Add to plan'),
      name: t('Add {title} to the plan', { title: idea.title }),
    },
    board: {
      text: t('Add to plan and board'),
      name: t('Add {title} to the plan and the board', { title: idea.title }),
    },
  };
  const other: AddTo = addTo === 'plan' ? 'board' : 'plan';
  return (
    <li className="plan-item">
      <div className="plan-item-main">
        <span className="plan-item-title">{idea.title}</span>
        <IdeaText text={idea.rationale} whole={whole} onToggle={() => setWhole(!whole)} />
        <Instructions text={idea.implementationPrompt} />
        <span className="plan-item-details plan-idea-facts">
          <span>{CATEGORY_LABELS[idea.category]}</span>
          <span className="plan-idea-impact" data-impact={idea.impact}>
            {IMPACT_LABELS[idea.impact]}
          </span>
          <span>{personaMeta(idea.persona).label}</span>
          <span>{agentChoiceText(idea.preferredAgent, idea.preferredModel)}</span>
        </span>
      </div>
      <div className="plan-item-side">
        <span className="split-btn">
          <button
            type="button"
            className="btn btn-sm"
            disabled={busy}
            aria-label={labels[addTo].name}
            onClick={() => onAdd(addTo)}
          >
            <Plus className="icon" aria-hidden /> {labels[addTo].text}
          </button>
          <MoreMenu
            compact
            icon={ChevronDown}
            ariaLabel={t('Other ways to add {title}', { title: idea.title })}
            items={[
              {
                id: `idea-add-${idea.id}`,
                label: labels[other].text,
                disabled: busy,
                onSelect: () => onAdd(other),
              },
              {
                id: `idea-start-${idea.id}`,
                label: t('Start now'),
                description: t('An agent begins as soon as there is room'),
                disabled: busy,
                onSelect: () => void plan.startIdeas(idea.id, [idea.id]),
              },
            ]}
          />
        </span>
        <MoreMenu
          compact
          ariaLabel={t('More for {title}', { title: idea.title })}
          items={[
            {
              id: `idea-agent-${idea.id}`,
              label: t('Choose agent and model'),
              onSelect: () => setChoosing(true),
            },
            {
              id: `idea-dismiss-${idea.id}`,
              label: t('Dismiss'),
              danger: true,
              onSelect: onDismiss,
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

/** Two lines of why, with what stands in backticks as code; the rest on request. */
function IdeaText({ text, whole, onToggle }: { text: string; whole: boolean; onToggle: () => void }) {
  const ref = useRef<HTMLParagraphElement>(null);
  const [cut, setCut] = useState(false);
  useEffect(() => {
    const p = ref.current;
    if (!p || whole) return;
    const measure = () => setCut(p.scrollHeight > p.clientHeight + 1);
    measure();
    window.addEventListener('resize', measure);
    return () => window.removeEventListener('resize', measure);
  }, [text, whole]);
  return (
    <div>
      <p ref={ref} className={`plan-idea-why${whole ? '' : ' plan-idea-why-short'}`}>
        {text.split('`').map((part, i) => (i % 2 ? <code key={i}>{part}</code> : part))}
      </p>
      {(cut || whole) && (
        <button type="button" className="link-btn" aria-expanded={whole} onClick={onToggle}>
          {whole ? t('Show less') : t('Show more')}
        </button>
      )}
    </div>
  );
}
