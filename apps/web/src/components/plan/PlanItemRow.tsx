import type { AgentId, RoadmapItem, Run } from '@emberline/protocol';
import { useState } from 'react';
import { Link } from 'wouter';
import type { Plan } from '../../hooks/usePlan';
import { planItemStatus } from '../../planFilter';
import { runPath, taskPath } from '../../projectPaths';
import { PRIORITY_LABELS, TASK_STATUS_LABELS } from '../../taskFilter';
import { personaMeta } from '../PersonaBadge';
import { statusName } from '../../runStatus';
import { StatusMark, markOf } from '../RunStatus';
import { MoreMenu, type MoreMenuItem } from '../ui/MoreMenu';
import { AgentChoice, agentChoiceText } from './AgentChoice';
import { EditPlanItem } from './EditDialogs';
import { Instructions } from './Instructions';
import { t } from '../../i18n';

/** One planned task: what it is, who does it, and its run once it has one. */
export function PlanItemRow({
  projectId,
  plan,
  item,
  run,
  enabled,
}: {
  projectId: string;
  plan: Plan;
  item: RoadmapItem;
  /** The newest run of the item's task. */
  run: Run | undefined;
  enabled: readonly AgentId[];
}) {
  const [choosing, setChoosing] = useState(false);
  const [editing, setEditing] = useState(false);
  const busy = plan.busy !== undefined;
  const done = item.status === 'done';
  const boardAction = `board-${item.id}`;
  const first = (plan.plan?.milestones ?? [])
    .flatMap((m) => m.items)
    .filter((i) => i.status !== 'done' && item.dependsOn?.includes(i.id))
    .map((i) => i.title);
  const details = [
    personaMeta(item.persona).label,
    agentChoiceText(item.preferredAgent, item.preferredModel),
    ...(item.priority === 1 ? [] : [t('{priority} priority', { priority: PRIORITY_LABELS[item.priority] })]),
  ].join(', ');

  const more: MoreMenuItem[] = [
    {
      id: `plan-edit-${item.id}`,
      label: item.ticketId ? t('Move to another milestone') : t('Edit'),
      disabled: busy,
      onSelect: () => setEditing(true),
    },
    ...(done
      ? []
      : [
          {
            id: `plan-agent-${item.id}`,
            label: t('Choose agent and model'),
            onSelect: () => setChoosing(true),
          },
        ]),
    {
      id: `plan-done-${item.id}`,
      label: done ? t('Reopen') : t('Mark done'),
      disabled: busy,
      onSelect: () => void plan.setDone(item, !done),
    },
    {
      id: `plan-remove-${item.id}`,
      label: t('Remove from the plan'),
      danger: true,
      disabled: busy,
      onSelect: () => {
        if (
          window.confirm(
            item.ticketId
              ? t('Remove “{title}” from the plan? Its task stays on the board.', { title: item.title })
              : t('Remove “{title}” from the plan? It cannot be brought back.', { title: item.title }),
          )
        )
          void plan.removeItem(item.id);
      },
    },
  ];

  return (
    <li className={`plan-item${done ? ' plan-item-done' : ''}`}>
      {run || done ? (
        <StatusMark kind={done ? 'done' : markOf(run!.status)} />
      ) : (
        <span className="plan-item-open" aria-hidden="true" />
      )}
      <div className="plan-item-main">
        {item.ticketId ? (
          <Link className="plan-item-title" href={run ? runPath(run.id) : taskPath(projectId, item.ticketId)}>
            {item.title}
          </Link>
        ) : (
          <span className="plan-item-title">{item.title}</span>
        )}
        <span className="plan-item-details">{details}</span>
        {!item.ticketId && !done && first.length > 0 && (
          <span className="plan-item-details">{t('After: {tasks}', { tasks: first.join(', ') })}</span>
        )}
        {/* Once it is on the board, its task shows them. */}
        {!item.ticketId && !done && <Instructions text={item.description} />}
      </div>
      <div className="plan-item-side">
        {item.ticketKey && <span className="plan-item-key mono">{item.ticketKey}</span>}
        {run && !done ? (
          <span className={`plan-item-status status-label-${markOf(run.status)}`}>
            {statusName(run.status)}
          </span>
        ) : (
          <span className={item.ticketId || done ? undefined : 'plan-item-off'}>
            {TASK_STATUS_LABELS[planItemStatus(item, run)]}
          </span>
        )}
        {!item.ticketId && !done && (
          <>
            <button
              type="button"
              className="btn btn-sm"
              disabled={busy}
              aria-label={t('Add {title} to the board', { title: item.title })}
              onClick={() => void plan.sendItems(boardAction, [item.id], false)}
            >
              {plan.busy === boardAction ? t('Adding…') : t('Add to board')}
            </button>
            <button
              type="button"
              className="btn btn-sm"
              disabled={busy}
              aria-label={t('Start {title}', { title: item.title })}
              onClick={() => void plan.sendItems(item.id, [item.id], true)}
            >
              {plan.busy === item.id ? t('Starting…') : t('Start')}
            </button>
          </>
        )}
        <MoreMenu compact items={more} ariaLabel={t('More for {title}', { title: item.title })} />
      </div>
      {editing && <EditPlanItem plan={plan} item={item} onClose={() => setEditing(false)} />}
      {choosing && (
        <AgentChoice
          agent={item.preferredAgent}
          model={item.preferredModel}
          persona={item.persona}
          enabled={enabled}
          disabled={busy}
          onChange={(agent, model) => void plan.setAgent(item.id, agent, model)}
          onClose={() => setChoosing(false)}
        />
      )}
    </li>
  );
}
