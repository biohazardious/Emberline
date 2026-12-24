import type { GroupPlan, GroupPlanTask, GroupTicket, Ticket } from '@emberline/protocol';
import { useQueryClient } from '@tanstack/react-query';
import { ChevronDown } from 'lucide-react';
import { type FormEvent, useState } from 'react';
import { Link } from 'wouter';
import { api, errorMessage } from '../../api';
import { runPath, taskPath } from '../../projectPaths';
import { projectHue } from '../../projectHue';
import { toastInfo } from '../../toast';
import { Markdown } from '../Markdown';
import { personaMeta } from '../PersonaBadge';
import { Disclosure } from '../ui/Disclosure';
import { MoreMenu } from '../ui/MoreMenu';
import { t } from '../../i18n';

/** What a task needs first, by its number in the plan; a task left out hands on what it waited for. */
export function waitsInPlan(
  plan: Pick<GroupPlan, 'tasks'>,
  task: GroupPlanTask,
  leftOut: ReadonlySet<string>,
): { after: number[]; waitsFor: string[] } {
  const after = new Set<number>();
  const waitsFor = new Set<string>();
  const add = (x: GroupPlanTask) => {
    for (const id of x.waitsFor) waitsFor.add(id);
    for (const id of x.after) {
      const index = plan.tasks.findIndex((other) => other.id === id);
      if (index === -1) continue;
      if (leftOut.has(id)) add(plan.tasks[index]!);
      else after.add(index + 1);
    }
  };
  add(task);
  return { after: [...after].sort((a, b) => a - b), waitsFor: [...waitsFor] };
}

/** One feature an agent planned across the group: the person reads it, leaves tasks out, and adds the rest. */
export function GroupPlanCard({
  groupId,
  plan,
  tickets,
  projectName,
}: {
  groupId: string;
  plan: GroupPlan;
  /** The open tasks of the group: what else starts when the plan does. */
  tickets: readonly GroupTicket[];
  projectName: (id: string) => string;
}) {
  const client = useQueryClient();
  const [leftOut, setLeftOut] = useState<ReadonlySet<string>>(new Set());
  const [busy, setBusy] = useState<string>();
  const [error, setError] = useState<string>();
  const [asking, setAsking] = useState(false);
  const [dismissing, setDismissing] = useState(false);
  const [changes, setChanges] = useState('');
  const chosen = plan.tasks.filter((task) => !leftOut.has(task.id));
  const chosenProjects = new Set(chosen.map((task) => task.projectId));
  const alsoStart = tickets.filter(
    (x) =>
      x.status === 'ready' &&
      chosenProjects.has(x.projectId) &&
      !x.dependsOn.some((id) => tickets.some((other) => other.id === id && other.status !== 'done')),
  ).length;

  const send = async (what: string, request: () => Promise<unknown>) => {
    setBusy(what);
    setError(undefined);
    try {
      await request();
      await client.invalidateQueries({ queryKey: ['api'] });
      await client.invalidateQueries({ queryKey: ['tickets'] });
    } catch (e) {
      setError(errorMessage(e));
    }
    setBusy(undefined);
  };
  const add = (start: boolean) =>
    void send(start ? 'start' : 'add', async () => {
      const added = await api<Ticket[]>(`/api/project-groups/${groupId}/plans/${plan.ticketId}/add`, 'POST', {
        start,
        taskIds: chosen.map((task) => task.id),
      });
      toastInfo(
        added.length === 1
          ? t('Added {count} task to its board.', { count: added.length })
          : t('Added {count} tasks to their boards.', { count: added.length }),
      );
    });
  const askChanges = (e: FormEvent) => {
    e.preventDefault();
    void send('ask', () => api(`/api/tickets/${plan.ticketId}/prompt`, 'POST', { text: changes.trim() }));
  };

  return (
    <section className="home-group" aria-labelledby={`plan-${plan.ticketId}`}>
      <h2 id={`plan-${plan.ticketId}`}>{t('Plan: {title}', { title: plan.title })}</h2>
      <div className="home-card ui-card group-plan">
        <div className="group-plan-head">
          <p className="muted small">
            {t('Nothing is on a board yet. Take out what you do not want, then add the rest.')}{' '}
            {plan.runId && <Link href={runPath(plan.runId)}>{t('Open run')}</Link>}
          </p>
          <MoreMenu
            compact
            ariaLabel={t('More for this plan')}
            items={[
              {
                id: 'plan-dismiss',
                label: t('Dismiss the plan'),
                danger: true,
                disabled: Boolean(busy),
                onSelect: () => {
                  setAsking(false);
                  setDismissing(true);
                },
              },
            ]}
          />
        </div>
        <ol>
          {plan.tasks.map((task, i) => {
            const { after, waitsFor } = waitsInPlan(plan, task, leftOut);
            const there = plan.waitsFor.filter((x) => waitsFor.includes(x.id));
            return (
              <li key={task.id} className={leftOut.has(task.id) ? 'group-plan-out' : undefined}>
                <label className="group-plan-task">
                  <input
                    type="checkbox"
                    checked={!leftOut.has(task.id)}
                    disabled={Boolean(busy)}
                    onChange={(e) => {
                      const next = new Set(leftOut);
                      if (e.target.checked) next.delete(task.id);
                      else next.add(task.id);
                      setLeftOut(next);
                    }}
                  />
                  <span>
                    {i + 1}. {task.title}
                  </span>
                </label>
                <p className="home-row-meta">
                  <span className="project-name" data-hue={projectHue(task.projectId)}>
                    {projectName(task.projectId)}
                  </span>
                  <span>{personaMeta(task.persona).label}</span>
                  {!leftOut.has(task.id) && after.length > 0 && (
                    <span>{t('After task {numbers}', { numbers: after.join(', ') })}</span>
                  )}
                  {!leftOut.has(task.id) &&
                    there.map((x) => (
                      <Link key={x.id} href={taskPath(x.projectId, x.id)}>
                        {t('Waits for {key} in {project}', { key: x.key, project: projectName(x.projectId) })}
                      </Link>
                    ))}
                </p>
                {task.body.trim() && (
                  <Disclosure label={t('What the agent is told')}>
                    <Markdown text={task.body} />
                  </Disclosure>
                )}
              </li>
            );
          })}
        </ol>
        {asking && (
          <form className="group-plan-changes" onSubmit={askChanges}>
            <textarea
              className="input"
              rows={3}
              autoFocus
              maxLength={12_000}
              aria-label={t('What should be different?')}
              placeholder={t('What should be different?')}
              value={changes}
              onChange={(e) => setChanges(e.target.value)}
            />
            <div className="group-plan-actions">
              <button type="button" className="btn btn-sm btn-ghost" onClick={() => setAsking(false)}>
                {t('Cancel')}
              </button>
              <button
                type="submit"
                className="btn btn-sm btn-primary"
                disabled={!changes.trim() || Boolean(busy)}
              >
                {busy === 'ask' ? t('Sending…') : t('Send')}
              </button>
            </div>
          </form>
        )}
        {dismissing && (
          <div className="group-plan-actions" role="alert">
            <span>{t('Dismiss this plan? None of its tasks is added.')}</span>
            <button type="button" className="btn btn-sm btn-ghost" onClick={() => setDismissing(false)}>
              {t('Cancel')}
            </button>
            <button
              type="button"
              className="btn btn-sm danger"
              disabled={Boolean(busy)}
              onClick={() =>
                void send('dismiss', () =>
                  api(`/api/project-groups/${groupId}/plans/${plan.ticketId}/dismiss`, 'POST', {}),
                )
              }
            >
              {t('Dismiss the plan')}
            </button>
          </div>
        )}
        {error && (
          <p className="form-error" role="alert">
            {error}
          </p>
        )}
        {!asking && !dismissing && (
          <>
            {alsoStart > 0 && (
              <p className="muted small">
                {alsoStart === 1
                  ? t('Starting the plan also starts {count} other task that is ready in these projects.', {
                      count: alsoStart,
                    })
                  : t('Starting the plan also starts {count} other tasks that are ready in these projects.', {
                      count: alsoStart,
                    })}
              </p>
            )}
            <div className="group-plan-actions">
              <button
                type="button"
                className="btn btn-sm"
                disabled={Boolean(busy)}
                onClick={() => setAsking(true)}
              >
                {t('Ask for changes')}
              </button>
              <span className="split-btn">
                <button
                  type="button"
                  className="btn btn-sm btn-primary"
                  disabled={Boolean(busy) || chosen.length === 0}
                  onClick={() => add(true)}
                >
                  {busy === 'start' ? t('Starting…') : busy === 'add' ? t('Adding…') : t('Add and start')}
                </button>
                <MoreMenu
                  compact
                  icon={ChevronDown}
                  ariaLabel={t('Other ways to add the plan')}
                  items={[
                    {
                      id: 'plan-to-boards',
                      label: t('Add to the boards'),
                      disabled: Boolean(busy) || chosen.length === 0,
                      onSelect: () => add(false),
                    },
                  ]}
                />
              </span>
            </div>
          </>
        )}
      </div>
    </section>
  );
}
