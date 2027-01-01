import {
  ASSISTANT_PROJECT_NAME_MAX,
  type AssistantAftermath,
  type AssistantMergeScope,
  type AssistantMessage,
  type AssistantNewGroup,
  type AssistantTask,
  chatOf,
  groupChat,
  type Project,
  type ProjectGroup,
} from '@emberline/protocol';
import { useQueryClient } from '@tanstack/react-query';
import { useEffect, useId, useState } from 'react';
import { Link } from 'wouter';
import { api, errorMessage } from '../../api';
import { openAssistantChat } from '../../assistantChat';
import { assistantChatUrl, latestInChatUrl, refreshChat } from '../../hooks/liveData';
import { forgetKept, useKept } from '../../hooks/useKept';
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

/** A project of a card, with what its settings do to finished work. */
type After = AssistantAftermath & { id: string; name: string };

const namesOf = (projects: readonly After[]): string => projects.map((p) => p.name).join(', ');

/** What becomes of the work after Start, in the words of the settings of its projects. */
function aftermathText(
  after: readonly After[],
  { merge, mixed, someWait }: { merge: boolean; mixed: boolean; someWait: boolean },
): string | null {
  if (after.length === 0) return null;
  const parts: string[] = [];
  if (mixed)
    parts.push(
      t('Finished work is merged by itself in {merges}. In {waits} it waits for your review.', {
        merges: namesOf(after.filter((p) => p.merges)),
        waits: namesOf(after.filter((p) => !p.merges)),
      }),
    );
  // The ticked box says it already.
  else if (!merge) parts.push(t('Finished work waits for your review before it is merged.'));
  const pushed = after.filter((p) => p.pushes);
  if (pushed.length === after.length) parts.push(t('Then main is pushed.'));
  else if (pushed.length > 0)
    parts.push(t('Then main is pushed in {projects}.', { projects: namesOf(pushed) }));
  if (someWait) parts.push(t('A task that waits starts by itself.'));
  return parts.join(' ');
}

/** The group a new project goes into, and who comes with it. */
function NewGroup({ group, done }: { group: Omit<AssistantNewGroup, 'uses'>; done: boolean }) {
  const words = { group: group.name, projects: group.projects.map((p) => p.name).join(', ') };
  return (
    <p className="muted small">
      {done
        ? t('In the group {group}', words)
        : group.id !== null
          ? words.projects
            ? t('Goes into the group {group}, together with {projects}', words)
            : t('Goes into the group {group}', words)
          : words.projects
            ? t('Goes into the new group {group}, together with {projects}', words)
            : t('Goes into the new group {group}', words)}
    </p>
  );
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
  place,
  projects,
  onChanged,
}: Omit<CardProps, 'groups'> & { projectId: string; place: string | undefined }) {
  const id = useId();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const { seen, ...step } = useDeployStep(projectId, place);
  const { decision, deployment } = message;
  // In a chat about several projects it says which one.
  const project = message.projectId === null && projects.find((p) => p.id === projectId)?.name;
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
      {project && <p className="assistant-where">{project}</p>}
      {decision === 'started' ? (
        <DeployProgress deployment={deployment} />
      ) : (
        decision === 'open' && <DeployStep {...step} projectId={projectId} />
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

/** The wish concerns other projects of the group too: one press asks it again where all of them are at hand. */
function GroupChatCard({
  message,
  groupId,
  groups,
  onChanged,
}: Omit<CardProps, 'projects'> & { groupId: string }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const queryClient = useQueryClient();
  const chat = groupChat(groupId);
  const goOn = async () => {
    setBusy(true);
    setError(undefined);
    try {
      onChanged(await api<AssistantMessage>(`/api/assistant/messages/${message.id}/start`, 'POST', {}));
      refreshChat(queryClient, chat);
      openAssistantChat(chat);
    } catch (e) {
      setError(errorMessage(e));
    }
    setBusy(false);
  };
  const group = groups.find((g) => g.id === groupId)?.name ?? t('a group');
  return (
    <section className="assistant-card" data-decision={message.decision}>
      <p>
        {message.decision === 'started'
          ? t('This goes on in the chat of the group {group}.', { group })
          : t('This is about other projects of the group {group} too. Its chat can do all of it.', { group })}
      </p>
      {(error ?? message.startError) && (
        <p className="form-error" role="alert">
          {error ?? tServer(message.startError!)}
        </p>
      )}
      <div className="assistant-card-actions">
        {message.decision === 'started' ? (
          <button type="button" className="btn btn-sm" onClick={() => openAssistantChat(chat)}>
            {t('Open that chat')}
          </button>
        ) : (
          <button
            type="button"
            className="btn btn-sm btn-primary"
            disabled={busy}
            onClick={() => void goOn()}
          >
            {t('Go on there')}
          </button>
        )}
      </div>
    </section>
  );
}

/** A proposal nobody can say yes to any more. What it proposed can still be read. */
function GoneCard({ message: { proposal, gone } }: Pick<CardProps, 'message'>) {
  const id = useId();
  return (
    <section className="assistant-card" aria-labelledby={id}>
      <h3 id={id}>{proposal?.kind === 'deploy' ? t('Deploy') : t('Proposed steps')}</h3>
      {(proposal?.kind === 'tasks' || proposal?.kind === 'group_tasks') && (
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
  if (proposal?.kind === 'group_chat') return <GroupChatCard {...props} groupId={proposal.groupId} />;
  if (proposal?.kind === 'settings') return <SettingsCard {...props} />;
  if (proposal?.kind === 'actions') return <ActionsCard {...props} actions={proposal.actions} />;
  return proposal?.kind === 'deploy' ? (
    <DeployCard {...props} projectId={proposal.projectId} place={proposal.place} />
  ) : (
    <StepsCard {...props} />
  );
}

function StepsCard({ message, groups, projects, onChanged }: CardProps) {
  const id = useId();
  const [busy, setBusy] = useState<'start' | 'dismiss' | 'stop'>();
  const [error, setError] = useState<string>();
  // What is chosen and typed here outlives the closed chat.
  const [draft, setDraft] = useKept<AssistantTask[] | undefined>(message.id, 'draft', undefined);
  const [name, setName] = useKept<string | undefined>(message.id, 'name', undefined);
  const queryClient = useQueryClient();
  const { proposal, decision, given, doneBy, request } = message;
  const wanted = proposal?.kind === 'tasks' || proposal?.kind === 'group_tasks' ? proposal : null;
  const single = wanted?.kind === 'tasks' ? wanted : null;
  const several = wanted?.kind === 'group_tasks' ? wanted : null;
  // Until the person ticks or unticks it: what they asked for, or else what the project does.
  const [mergePicked, setMerge] = useKept(message.id, 'merge', wanted?.review ? false : wanted?.merge);
  const [mergeFor, setMergeFor] = useKept<AssistantMergeScope>(
    message.id,
    'mergeFor',
    wanted?.mergeFor ?? 'request',
  );
  const [push, setPush] = useKept(message.id, 'push', wanted?.push === true);
  const [deployIn, setDeployIn] = useKept<readonly string[]>(
    message.id,
    'deployIn',
    several?.deploy ?? (single?.deploy ? [single.projectId] : []),
  );
  useEffect(() => {
    if (decision !== 'open') forgetKept(message.id);
  }, [decision, message.id]);
  if (!wanted && proposal?.kind !== 'group_plan') return null;
  const original: readonly AssistantTask[] = wanted?.tasks ?? [];
  const tasks = draft ?? original;
  const newProject = single?.newProject;
  const newOnes = several?.newProjects;
  const projectName = (id: string) =>
    projects.find((p) => p.id === id)?.name ??
    newOnes?.made.find((p) => p.id === id)?.name ??
    newProject?.name ??
    t('Deleted project');
  const projectOf = (task: AssistantTask) => several?.tasks.find((x) => x.id === task.id)?.projectId;
  const concerned = new Set(tasks.map((task) => projectOf(task)));
  const after: After[] = single
    ? message.aftermath
      ? [{ ...message.aftermath, id: single.projectId, name: name ?? projectName(single.projectId) }]
      : []
    : Object.entries(message.aftermaths ?? {})
        .filter(([id]) => concerned.has(id))
        .map(([id, aftermath]) => ({ ...aftermath, id, name: projectName(id) }));
  /** The projects of a group differ, and the person has not said what they want. */
  const mixed = mergePicked === undefined && after.some((p) => p.merges) && after.some((p) => !p.merges);
  const merge = mergePicked ?? (after.length > 0 && after.every((p) => p.merges));
  /** Another way than a project's own, so how long it holds matters. */
  const otherWay = !mixed && after.some((p) => p.merges !== merge);
  const toPush = after.filter((p) => p.pushTo && !p.pushes);
  /** The place that was named, or the only one. */
  const placeOf = ({ deployTo }: After) =>
    deployTo.length === 1 ? deployTo[0] : deployTo.find((name) => name === wanted?.place);
  const toDeploy = after.filter((p) => p.deployTo.length > 0);
  const toCreate =
    (newProject !== undefined && !newProject.created) || (newOnes?.made.some((p) => !p.created) ?? false);
  const project = projects.find((p) => p.id === single?.projectId);
  const group = proposal?.kind === 'group_plan' ? groups.find((g) => g.id === proposal.groupId) : undefined;

  const send = async (what: 'start' | 'dismiss' | 'stop', body: object = {}) => {
    setBusy(what);
    setError(undefined);
    try {
      const now = await api<AssistantMessage>(`/api/assistant/messages/${message.id}/${what}`, 'POST', body);
      if (chatOf(now) === chatOf(message)) onChanged(now);
      else {
        // The talk went into the chat of the new project, which the list has to know first.
        await Promise.all(
          [
            '/api/projects',
            '/api/project-groups',
            assistantChatUrl(chatOf(message)),
            latestInChatUrl(chatOf(message)),
          ].map((url) => queryClient.invalidateQueries({ queryKey: ['api', url] })),
        );
        openAssistantChat(chatOf(now));
      }
      setDraft(undefined);
    } catch (e) {
      setError(errorMessage(e));
    }
    // Also after a failure: the project can be there without its tasks.
    if (what === 'start' && toCreate)
      for (const url of ['/api/projects', '/api/project-groups'])
        void queryClient.invalidateQueries({ queryKey: ['api', url] });
    setBusy(undefined);
  };
  const chosenDeploys = toDeploy.filter((p) => deployIn.includes(p.id)).map((p) => p.id);
  const start = () =>
    void send('start', {
      ...(draft ? { tasks: draft.map(({ id, title, body }) => ({ id, title, body })) } : {}),
      ...(toCreate && name?.trim() ? { projectName: name.trim() } : {}),
      // Work they asked to see first waits, unless this says otherwise.
      ...(otherWay || mergeFor === 'all' || wanted?.review
        ? { merge, ...(mergeFor === 'request' ? {} : { mergeFor }) }
        : {}),
      ...(push && toPush.length > 0 ? { push } : {}),
      ...(chosenDeploys.length === 0 ? {} : several ? { deployIn: chosenDeploys } : { deploy: true }),
    });
  const change = (taskId: string, patch: Partial<AssistantTask>) =>
    setDraft(tasks.map((task) => (task.id === taskId ? { ...task, ...patch } : task)));

  const heading =
    decision === 'started'
      ? t('Started')
      : decision === 'dismissed'
        ? t('Turned down')
        : proposal?.kind === 'group_plan'
          ? t('Plan a feature for {group}', { group: group?.name ?? t('a group') })
          : t('Proposed steps');
  const waits = (task: AssistantTask) => {
    const steps = task.after.map((x) => tasks.findIndex((other) => other.id === x) + 1).filter((n) => n > 0);
    const keys = task.waitsFor?.map((x) => (x.project ? `${x.key} (${x.project})` : x.key)) ?? [];
    return [
      ...(steps.length > 0 ? [t('After step {numbers}', { numbers: steps.join(', ') })] : []),
      ...(keys.length > 0 ? [t('After {keys}', { keys: keys.join(', ') })] : []),
    ];
  };
  const ready =
    name?.trim() !== '' && tasks.every((task) => task.title.trim()) && (!wanted || tasks.length > 0);

  const afterwards = aftermathText(after, {
    merge,
    mixed,
    someWait: tasks.some((task) => waits(task).length > 0),
  });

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
      {newOnes && (
        <>
          <div className="assistant-new-project">
            <span className="muted small">{t('New projects')}</span>
            {newOnes.made.map((p) => (
              <p key={p.id}>
                {projects.some((x) => x.id === p.id) ? (
                  <Link href={projectPath(p.id)}>{projectName(p.id)}</Link>
                ) : (
                  <strong>{p.name}</strong>
                )}
                {p.uses.length > 0 && (
                  <span className="muted small">
                    {' '}
                    {t('uses {projects}', { projects: p.uses.map(projectName).join(', ') })}
                  </span>
                )}
              </p>
            ))}
          </div>
          {decision !== 'dismissed' && <NewGroup group={newOnes} done={decision === 'started'} />}
          {newOnes.contract && (
            <Disclosure label={t('How they talk to each other')}>
              <Markdown text={newOnes.contract} />
            </Disclosure>
          )}
        </>
      )}
      {newProject?.group && decision !== 'dismissed' && (
        <NewGroup group={newProject.group} done={decision === 'started'} />
      )}
      {decision === 'started' ? (
        <MadeTasks message={message} projectName={several ? projectName : undefined} />
      ) : proposal?.kind === 'group_plan' ? (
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
                {several && <p className="assistant-where">{projectName(projectOf(task) ?? '')}</p>}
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
      {decision === 'open' && afterwards && <p className="muted small">{afterwards}</p>}
      {decision === 'open' && wanted && after.length > 0 && (
        <>
          <label className="assistant-yes">
            <input
              type="checkbox"
              ref={(box) => {
                if (box) box.indeterminate = mixed;
              }}
              checked={merge}
              onChange={(e) => setMerge(e.target.checked)}
            />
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
                <option value="project">{t('Always in {project}', { project: namesOf(after) })}</option>
                <option value="all">{t('Always in all projects')}</option>
              </Select>
            </label>
          )}
          {toPush.length > 0 && (
            <label className="assistant-yes">
              <input type="checkbox" checked={push} onChange={(e) => setPush(e.target.checked)} />
              <span>
                {several
                  ? t('Push {projects} once their work is merged', { projects: namesOf(toPush) })
                  : t('Push {branch} to {server} once everything is merged', {
                      branch: toPush[0]!.pushTo!.branch,
                      server: serverName(toPush[0]!.pushTo!.url),
                    })}
              </span>
            </label>
          )}
          {toDeploy.map((p) => (
            <label key={p.id} className="assistant-yes">
              <input
                type="checkbox"
                checked={deployIn.includes(p.id)}
                onChange={(e) =>
                  setDeployIn(e.target.checked ? [...deployIn, p.id] : deployIn.filter((id) => id !== p.id))
                }
              />
              <span>
                {several
                  ? placeOf(p)
                    ? t('Then ask me to deploy {project} to {server}', {
                        project: p.name,
                        server: placeOf(p)!,
                      })
                    : t('Then ask me to deploy {project}', { project: p.name })
                  : placeOf(p)
                    ? t('Then ask me to deploy it to {server}', { server: placeOf(p)! })
                    : t('Then ask me to deploy it')}
              </span>
            </label>
          ))}
          {several && push && after.some((p) => !p.pushTo) && (
            <p className="muted small">
              {t('No repository is connected in {projects}, so nothing is pushed there.', {
                projects: namesOf(after.filter((p) => !p.pushTo)),
              })}
            </p>
          )}
          {single?.push && !after[0]!.pushTo && (
            <p className="muted small">
              {t('No repository is connected, so nothing is pushed.')}{' '}
              {!toCreate && <Link href={projectPath(single.projectId, 'git')}>{t('Connect one')}</Link>}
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
      {several && !error && message.startError && decision === 'started' && (
        <div className="form-error" role="alert">
          <p>{t('The tasks are saved, but not all of them could start:')}</p>
          {message.startError.split('\n').map((line) => (
            <p key={line}>{tServer(line)}</p>
          ))}
        </div>
      )}
      {(error ?? message.startError) && !(several && !error && decision === 'started') && (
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
              {wanted && (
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
            aria-describedby={`${id}-stop`}
            disabled={Boolean(busy)}
            onClick={() => void send('stop')}
          >
            {t('Stop here')}
          </button>
          <p id={`${id}-stop`} className="muted small">
            {t('Nothing more starts, is merged or is pushed because of it. A running agent goes on.')}
          </p>
        </div>
      )}
      {decision === 'started' && proposal?.kind === 'group_plan' && group && (
        <Link href={groupPath(group.id)}>{t('Open the group')}</Link>
      )}
    </section>
  );
}
