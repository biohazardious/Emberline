import {
  type AssistantMessage,
  type AssistantTask,
  BROWSER_CHECK_TITLE,
  type ProjectGroup,
} from '@emberline/protocol';
import { useId, useState } from 'react';
import { Link } from 'wouter';
import { api, errorMessage } from '../../api';
import { groupPath, taskPath } from '../../projectPaths';
import { Markdown } from '../Markdown';
import { personaMeta } from '../PersonaBadge';
import { Disclosure } from '../ui/Disclosure';
import { FileChips } from './FileChips';
import { t, tServer } from '../../i18n';

/** Emberline names a check of the app itself; every other title is the assistant's or the person's. */
const titleOf = (title: string): string =>
  title === BROWSER_CHECK_TITLE ? t('Check the app in the browser') : title;

/** What becomes of the work after Start, in the words of this project's settings. */
function aftermathText({ aftermath }: AssistantMessage, someWait: boolean): string | null {
  if (!aftermath) return null;
  const parts = [
    aftermath.merges
      ? t('Finished work is merged into main when its checks pass.')
      : t('Finished work waits for your review before it is merged.'),
  ];
  if (aftermath.pushes) parts.push(t('Then main is pushed.'));
  if (someWait)
    parts.push(
      aftermath.startsNext
        ? t('A task that waits starts after that.')
        : t('You start the tasks that wait yourself.'),
    );
  return parts.join(' ');
}

/** The steps the assistant proposes. Nothing exists before the person presses Start. */
export function ProposalCard({
  message,
  groups,
  onChanged,
}: {
  message: AssistantMessage;
  groups: readonly ProjectGroup[];
  onChanged: (message: AssistantMessage) => void;
}) {
  const id = useId();
  const [busy, setBusy] = useState<'start' | 'dismiss'>();
  const [error, setError] = useState<string>();
  const [draft, setDraft] = useState<AssistantTask[]>();
  const { proposal, decision, tickets, given, doneBy } = message;
  if (!proposal) return null;
  const original = proposal.kind === 'tasks' ? proposal.tasks : [];
  const tasks = draft ?? original;
  const group = proposal.kind === 'group_plan' ? groups.find((g) => g.id === proposal.groupId) : undefined;

  const send = async (what: 'start' | 'dismiss', body: object = {}) => {
    setBusy(what);
    setError(undefined);
    try {
      onChanged(await api<AssistantMessage>(`/api/assistant/messages/${message.id}/${what}`, 'POST', body));
      setDraft(undefined);
    } catch (e) {
      setError(errorMessage(e));
    }
    setBusy(undefined);
  };
  const start = () =>
    void send('start', draft ? { tasks: draft.map(({ id, title, body }) => ({ id, title, body })) } : {});
  const change = (taskId: string, patch: Partial<AssistantTask>) =>
    setDraft(tasks.map((task) => (task.id === taskId ? { ...task, ...patch } : task)));

  const heading =
    decision === 'started'
      ? t('Started')
      : decision === 'dismissed'
        ? t('Turned down')
        : proposal.kind === 'group_plan'
          ? t('Plan a feature for {group}', { group: group?.name ?? t('a group') })
          : t('Proposed steps');
  const waits = (task: AssistantTask) =>
    task.after.map((x) => tasks.findIndex((other) => other.id === x) + 1).filter((n) => n > 0);
  const ready = tasks.every((task) => task.title.trim()) && (proposal.kind !== 'tasks' || tasks.length > 0);

  return (
    <section className="assistant-card" data-decision={decision} aria-labelledby={id}>
      <h3 id={id}>{heading}</h3>
      {decision === 'started' ? (
        <ul className="assistant-made">
          {tickets.map((ticket) => (
            <li key={ticket.id}>
              <Link href={taskPath(ticket.projectId, ticket.id)}>
                <span className="mono">{ticket.key}</span> {titleOf(ticket.title)}
              </Link>
            </li>
          ))}
          {tickets.length === 0 && <li className="muted">{t('These tasks do not exist any more.')}</li>}
        </ul>
      ) : proposal.kind === 'group_plan' ? (
        <>
          <Markdown text={proposal.request} />
          <FileChips files={given} />
          {decision === 'open' && (
            <p className="muted small">
              {t("An agent plans the tasks for its projects. You decide on that plan on the group's page.")}
            </p>
          )}
        </>
      ) : (
        <ol>
          {tasks.map((task, i) => (
            <li key={task.id}>
              <span className="assistant-step" aria-hidden="true">
                {i + 1}
              </span>
              <div>
                {draft ? (
                  <>
                    {task.kind === 'browser_check' ? (
                      <p className="assistant-task">{titleOf(task.title)}</p>
                    ) : (
                      <input
                        className="input"
                        aria-label={t('Title')}
                        maxLength={200}
                        value={task.title}
                        onChange={(e) => change(task.id, { title: e.target.value })}
                      />
                    )}
                    <textarea
                      className="input"
                      rows={4}
                      aria-label={t('What the agent is told')}
                      maxLength={8_000}
                      value={task.body}
                      onChange={(e) => change(task.id, { body: e.target.value })}
                    />
                    <button
                      type="button"
                      className="btn btn-sm btn-ghost"
                      disabled={tasks.length === 1}
                      onClick={() => setDraft(tasks.filter((other) => other.id !== task.id))}
                    >
                      {t('Leave out')}
                    </button>
                  </>
                ) : (
                  <>
                    <p className="assistant-task">{titleOf(task.title)}</p>
                    <p className="muted small">
                      {[personaMeta(task.persona).label, doneBy[original.indexOf(task)]]
                        .filter(Boolean)
                        .join(' · ')}
                      {waits(task).length > 0 &&
                        ` · ${t('After step {numbers}', { numbers: waits(task).join(', ') })}`}
                    </p>
                    {task.body && (
                      <Disclosure label={t('What the agent is told')}>
                        <Markdown text={task.body} />
                      </Disclosure>
                    )}
                  </>
                )}
                <FileChips files={given.filter((file) => task.files?.includes(file.id))} />
              </div>
            </li>
          ))}
        </ol>
      )}
      {decision === 'open' && proposal.kind === 'tasks' && (
        <p className="muted small">
          {aftermathText(
            message,
            tasks.some((task) => waits(task).length > 0),
          )}
        </p>
      )}
      {(error ?? message.startError) && (
        <p className="form-error" role="alert">
          {error ??
            (decision === 'started'
              ? t('The tasks are saved, but one could not start: {problem}', {
                  problem: tServer(message.startError!),
                })
              : tServer(message.startError!))}
        </p>
      )}
      {decision === 'open' && (
        <div className="assistant-card-actions">
          {draft ? (
            <button type="button" className="btn btn-sm btn-ghost" onClick={() => setDraft(undefined)}>
              {t('Cancel')}
            </button>
          ) : (
            <>
              <button
                type="button"
                className="btn btn-sm btn-ghost"
                disabled={Boolean(busy)}
                onClick={() => void send('dismiss')}
              >
                {t('No, thanks')}
              </button>
              {proposal.kind === 'tasks' && (
                <button
                  type="button"
                  className="btn btn-sm"
                  disabled={Boolean(busy)}
                  onClick={() => setDraft([...original])}
                >
                  {t('Edit')}
                </button>
              )}
            </>
          )}
          <button
            type="button"
            className="btn btn-sm btn-primary"
            disabled={Boolean(busy) || !ready}
            onClick={start}
          >
            {busy === 'start' ? t('Starting…') : t('Start')}
          </button>
        </div>
      )}
      {decision === 'started' && proposal.kind === 'group_plan' && group && (
        <Link href={groupPath(group.id)}>{t('Open the group')}</Link>
      )}
    </section>
  );
}
