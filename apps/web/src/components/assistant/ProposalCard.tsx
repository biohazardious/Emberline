import {
  ASSISTANT_PROJECT_NAME_MAX,
  type AssistantMergeScope,
  type AssistantMessage,
  type AssistantTask,
  type Project,
  type ProjectGroup,
} from '@emberline/protocol';
import { useQueryClient } from '@tanstack/react-query';
import { useId, useState } from 'react';
import { Link } from 'wouter';
import { api, errorMessage } from '../../api';
import { openAssistantChat } from '../../assistantChat';
import { assistantChatUrl } from '../../hooks/liveData';
import { groupPath, projectPath } from '../../projectPaths';
import { Markdown } from '../Markdown';
import { personaMeta } from '../PersonaBadge';
import { Disclosure } from '../ui/Disclosure';
import { ActionsCard } from './ActionsCard';
import { DeployProgress, DeployStep, useDeployStep } from './DeployStep';
import { FileChips } from './FileChips';
import { MadeTasks, serverName, titleOf } from './RequestNews';
import { Select } from '../ui/Select';
import { SettingsCard } from './SettingsCard';
import { t, tServer } from '../../i18n';

/** What becomes of the work after Start, in the words of this project's settings. */
function aftermathText(
  { aftermath }: AssistantMessage,
  { merge, someWait }: { merge: boolean; someWait: boolean },
): string | null {
  if (!aftermath) return null;
  const parts = [
    // The ticked box says it already.
    ...(merge ? [] : [t('Finished work waits for your review before it is merged.')]),
  ];
  if (aftermath.pushes) parts.push(t('Then main is pushed.'));
  if (someWait) parts.push(t('A task that waits starts by itself.'));
  return parts.join(' ');
}

interface CardProps {
  message: AssistantMessage;
  groups: readonly ProjectGroup[];
  projects: readonly Project[];
  onChanged: (message: AssistantMessage) => void;
}

/** A deploy, which needs a yes to exactly the version and the place that the card shows. */
function DeployCard({
  message,
  projectId,
  onChanged,
}: Omit<CardProps, 'groups' | 'projects'> & { projectId: string }) {
  const id = useId();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const { view, error: unread, seen } = useDeployStep(projectId);
  const { decision, deployment } = message;
  const send = async (what: 'start' | 'dismiss', body: object = {}) => {
    setBusy(true);
    setError(undefined);
    try {
      onChanged(await api<AssistantMessage>(`/api/assistant/messages/${message.id}/${what}`, 'POST', body));
    } catch (e) {
      setError(errorMessage(e));
    }
    setBusy(false);
  };
  return (
    <section className="assistant-card" data-decision={decision} aria-labelledby={id}>
      <h3 id={id}>{decision === 'dismissed' ? t('Turned down') : t('Deploy')}</h3>
      {decision === 'started' ? (
        <DeployProgress deployment={deployment} />
      ) : (
        decision === 'open' && <DeployStep view={view} error={unread} projectId={projectId} />
      )}
      {error && (
        <p className="form-error" role="alert">
          {error}
        </p>
      )}
      {decision === 'open' && (
        <div className="assistant-card-actions">
          <button
            type="button"
            className="btn btn-sm btn-ghost"
            disabled={busy}
            onClick={() => void send('dismiss')}
          >
            {t('No, thanks')}
          </button>
          <button
            type="button"
            className="btn btn-sm btn-primary"
            disabled={busy || !seen}
            onClick={() => void send('start', { seen })}
          >
            {busy ? t('Starting…') : t('Deploy')}
          </button>
        </div>
      )}
    </section>
  );
}

/** A proposal nobody can say yes to any more. What it proposed can still be read. */
function GoneCard({ message: { proposal, gone } }: Pick<CardProps, 'message'>) {
  const id = useId();
  return (
    <section className="assistant-card" aria-labelledby={id}>
      <h3 id={id}>{proposal?.kind === 'deploy' ? t('Deploy') : t('Proposed steps')}</h3>
      {proposal?.kind === 'tasks' && (
        <ol>
          {proposal.tasks.map((task, i) => (
            <li key={task.id}>
              <span className="assistant-step" aria-hidden="true">
                {i + 1}
              </span>
              <p className="assistant-task muted">{titleOf(task.title)}</p>
            </li>
          ))}
        </ol>
      )}
      <p className="muted small">
        {gone === 'group'
          ? t('This group was deleted, so there is nothing to start any more.')
          : t('This project was deleted, so there is nothing to start any more.')}
      </p>
    </section>
  );
}

/** What the assistant proposes. Nothing exists or changes before the person's yes. */
export function ProposalCard(props: CardProps) {
  const { proposal, gone } = props.message;
  if (gone && proposal?.kind !== 'settings' && proposal?.kind !== 'actions')
    return <GoneCard message={props.message} />;
  if (proposal?.kind === 'settings') return <SettingsCard {...props} />;
  if (proposal?.kind === 'actions') return <ActionsCard {...props} actions={proposal.actions} />;
  return proposal?.kind === 'deploy' ? (
    <DeployCard {...props} projectId={proposal.projectId} />
  ) : (
    <StepsCard {...props} />
  );
}

function StepsCard({ message, groups, projects, onChanged }: CardProps) {
  const id = useId();
  const [busy, setBusy] = useState<'start' | 'dismiss' | 'stop'>();
  const [error, setError] = useState<string>();
  const [draft, setDraft] = useState<AssistantTask[]>();
  const [name, setName] = useState<string>();
  const queryClient = useQueryClient();
  const { proposal, decision, given, doneBy, aftermath, request } = message;
  const wanted = proposal?.kind === 'tasks' ? proposal : null;
  // Until the person ticks or unticks it: what they asked for, or else what the project does.
  const [mergePicked, setMerge] = useState(wanted?.review ? false : wanted?.merge);
  const [mergeFor, setMergeFor] = useState<AssistantMergeScope>(wanted?.mergeFor ?? 'request');
  const merge = mergePicked ?? aftermath?.merges === true;
  /** Another way than the project's own, so how long it holds matters. */
  const otherWay = aftermath !== null && merge !== aftermath.merges;
  const [push, setPush] = useState(wanted?.push === true);
  const [deploy, setDeploy] = useState(wanted?.deploy === true);
  if (proposal?.kind !== 'tasks' && proposal?.kind !== 'group_plan') return null;
  const original = wanted?.tasks ?? [];
  const tasks = draft ?? original;
  const newProject = wanted?.newProject;
  const toCreate = newProject !== undefined && !newProject.created;
  const project = projects.find((p) => p.id === wanted?.projectId);
  const group = proposal.kind === 'group_plan' ? groups.find((g) => g.id === proposal.groupId) : undefined;

  const send = async (what: 'start' | 'dismiss' | 'stop', body: object = {}) => {
    setBusy(what);
    setError(undefined);
    try {
      const now = await api<AssistantMessage>(`/api/assistant/messages/${message.id}/${what}`, 'POST', body);
      if (now.projectId === message.projectId) onChanged(now);
      else {
        // The talk went into the chat of the new project, which the list has to know first.
        await Promise.all(
          ['/api/projects', assistantChatUrl(message.projectId)].map((url) =>
            queryClient.invalidateQueries({ queryKey: ['api', url] }),
          ),
        );
        openAssistantChat(now.projectId);
      }
      setDraft(undefined);
    } catch (e) {
      setError(errorMessage(e));
    }
    // Also after a failure: the project can be there without its tasks.
    if (what === 'start' && toCreate)
      void queryClient.invalidateQueries({ queryKey: ['api', '/api/projects'] });
    setBusy(undefined);
  };
  const start = () =>
    void send('start', {
      ...(draft ? { tasks: draft.map(({ id, title, body }) => ({ id, title, body })) } : {}),
      ...(toCreate && name?.trim() ? { projectName: name.trim() } : {}),
      // Work they asked to see first waits, unless this says otherwise.
      ...(otherWay || mergeFor === 'all' || wanted?.review
        ? { merge, ...(mergeFor === 'request' ? {} : { mergeFor }) }
        : {}),
      ...(push && aftermath?.pushTo && !aftermath.pushes ? { push } : {}),
      ...(deploy && aftermath?.deployTo ? { deploy } : {}),
    });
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
  const waits = (task: AssistantTask) => {
    const steps = task.after.map((x) => tasks.findIndex((other) => other.id === x) + 1).filter((n) => n > 0);
    const keys = task.waitsFor?.map((x) => x.key) ?? [];
    return [
      ...(steps.length > 0 ? [t('After step {numbers}', { numbers: steps.join(', ') })] : []),
      ...(keys.length > 0 ? [t('After {keys}', { keys: keys.join(', ') })] : []),
    ];
  };
  const ready =
    name?.trim() !== '' &&
    tasks.every((task) => task.title.trim()) &&
    (proposal.kind !== 'tasks' || tasks.length > 0);

  const after = aftermathText(message, { merge, someWait: tasks.some((task) => waits(task).length > 0) });

  return (
    <section className="assistant-card" data-decision={decision} aria-labelledby={id}>
      <h3 id={id}>{heading}</h3>
      {newProject &&
        (draft && toCreate ? (
          <label className="field">
            <span>{t('Project name')}</span>
            <input
              className="input"
              maxLength={ASSISTANT_PROJECT_NAME_MAX}
              value={name ?? newProject.name}
              onChange={(e) => setName(e.target.value)}
            />
          </label>
        ) : (
          <p className="assistant-new-project">
            <span className="muted small">{t('New project')}</span>
            {project ? (
              <Link href={projectPath(project.id)}>{project.name}</Link>
            ) : (
              <strong>{newProject.name}</strong>
            )}
          </p>
        ))}
      {decision === 'started' ? (
        <MadeTasks message={message} />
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
                      {[personaMeta(task.persona).label, doneBy[original.indexOf(task)], ...waits(task)]
                        .filter(Boolean)
                        .join(' · ')}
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
      {decision === 'open' && after && <p className="muted small">{after}</p>}
      {decision === 'open' && wanted && aftermath && (
        <>
          <label className="assistant-yes">
            <input type="checkbox" checked={merge} onChange={(e) => setMerge(e.target.checked)} />
            <span>{t('Merge into main when the checks pass')}</span>
          </label>
          {(otherWay || mergeFor !== 'request') && (
            <label className="field">
              <span>{merge ? t('Merge without asking me') : t('Wait for my review before the merge')}</span>
              <Select
                className="input"
                value={mergeFor}
                onChange={(value) => setMergeFor(value as AssistantMergeScope)}
              >
                <option value="request">{t('Only for this request')}</option>
                <option value="project">
                  {t('Always in {project}', {
                    project: project?.name ?? name ?? newProject?.name ?? '',
                  })}
                </option>
                <option value="all">{t('Always in all projects')}</option>
              </Select>
            </label>
          )}
          {!aftermath.pushes && aftermath.pushTo && (
            <label className="assistant-yes">
              <input type="checkbox" checked={push} onChange={(e) => setPush(e.target.checked)} />
              <span>
                {t('Push {branch} to {server} once everything is merged', {
                  branch: aftermath.pushTo.branch,
                  server: serverName(aftermath.pushTo.url),
                })}
              </span>
            </label>
          )}
          {aftermath.deployTo && (
            <label className="assistant-yes">
              <input type="checkbox" checked={deploy} onChange={(e) => setDeploy(e.target.checked)} />
              <span>{t('Then ask me to deploy it to {server}', { server: aftermath.deployTo })}</span>
            </label>
          )}
          {wanted.push && !aftermath.pushTo && (
            <p className="muted small">
              {t('No repository is connected, so nothing is pushed.')}{' '}
              {!toCreate && <Link href={projectPath(wanted.projectId, 'git')}>{t('Connect one')}</Link>}
            </p>
          )}
        </>
      )}
      {request && (request.open || (request.stopped && message.tickets.length > 0)) && (
        <p className="muted small">
          {request.stopped
            ? t('You stopped this request. Nothing more starts, is merged or is pushed because of it.')
            : t('You hear here when a task needs you, and when everything is done.')}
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
            <button
              type="button"
              className="btn btn-sm btn-ghost"
              onClick={() => {
                setDraft(undefined);
                setName(undefined);
              }}
            >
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
            {busy === 'start' ? t('Starting…') : toCreate ? t('Create and start') : t('Start')}
          </button>
        </div>
      )}
      {request?.open && (
        <div className="assistant-card-actions">
          <button
            type="button"
            className="btn btn-sm btn-ghost"
            title={t('Nothing more starts, is merged or is pushed because of it. A running agent goes on.')}
            disabled={Boolean(busy)}
            onClick={() => void send('stop')}
          >
            {t('Stop here')}
          </button>
        </div>
      )}
      {decision === 'started' && proposal.kind === 'group_plan' && group && (
        <Link href={groupPath(group.id)}>{t('Open the group')}</Link>
      )}
    </section>
  );
}
