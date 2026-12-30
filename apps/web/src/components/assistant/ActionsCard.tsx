import {
  AnalysisTopic,
  type AssistantAction,
  type AssistantMessage,
  type CronPreviewResponse,
  GRAVE_ACTIONS,
  type Project,
  chatOf,
  groupChat,
} from '@emberline/protocol';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useId, useState } from 'react';
import { Link } from 'wouter';
import { TOPIC_TEXT } from '../../analysisText';
import { api, errorMessage } from '../../api';
import { openAssistantChat } from '../../assistantChat';
import { assistantChatUrl } from '../../hooks/liveData';
import { dateLocale, t, tServer } from '../../i18n';
import { projectPath } from '../../projectPaths';
import { Markdown } from '../Markdown';
import { Disclosure } from '../ui/Disclosure';
import { AppStatus, useApp } from './AppStatus';

const when = (iso: string) =>
  new Date(iso).toLocaleString(dateLocale, { dateStyle: 'medium', timeStyle: 'short' });
const timeZone = () => Intl.DateTimeFormat().resolvedOptions().timeZone;

/** One step in a few plain words. */
function actionTitle(
  { id, task, schedule, fields, group, projects = [] }: AssistantAction,
  project: string,
): string {
  const key = task?.key ?? '';
  const name = schedule?.name ?? fields.name ?? '';
  const about = { group: group?.name ?? '', projects: projects.map((p) => p.name).join(', ') };
  switch (id) {
    case 'run_app':
      return t('Run {project}', { project });
    case 'run_in_docker':
      return t('Run {project} in Docker', { project });
    case 'stop_app':
      return t('Stop {project}', { project });
    case 'start_task':
      return t('Let an agent start on {key}', { key });
    case 'tell_agent':
      return t('Tell the agent of {key}', { key });
    case 'stop_agent':
      return t('Stop the agent of {key}', { key });
    case 'check_again':
      return t('Run the checks of {key} again', { key });
    case 'merge_task':
      return t('Merge {key} into main', { key });
    case 'undo_merge':
      return t('Undo merging {key}', { key });
    case 'change_task':
      return t('Change {key}', { key });
    case 'delete_task':
      return t('Delete {key}', { key });
    case 'push':
      return t('Push {project}', { project });
    case 'pull':
      return t('Pull what is new into {project}', { project });
    case 'analyze':
      return t('Analyze {project}', { project });
    case 'add_schedule':
      return t('New schedule in {project}: {name}', { project, name });
    case 'run_schedule':
      return t('Start the schedule {name} now', { name });
    case 'switch_schedule':
      return fields.on === 'on'
        ? t('Turn the schedule {name} on', { name })
        : t('Turn the schedule {name} off', { name });
    case 'delete_schedule':
      return t('Delete the schedule {name}', { name });
    case 'back_up':
      return t('Back up Emberline');
    case 'update_agents':
      return t('Update all agents');
    case 'clean_docker':
      return t('Remove what Docker does not need any more');
    case 'delete_project':
      return t('Delete the project {project}', { project });
    case 'create_group':
      return t('New group {group} with {projects}', about);
    case 'add_to_group':
      return t('Put {projects} into the group {group}', about);
    case 'leave_group':
      return t('Take {projects} out of the group {group}', about);
    case 'rename_group':
      return t('Rename the group {group} to {name}', { ...about, name });
  }
}

const GROUPS: ReadonlySet<string> = new Set(['create_group', 'add_to_group']);
const RUNS_APP: ReadonlySet<string> = new Set(['run_app', 'run_in_docker']);

/** What a press on the card of an app does, and what an agent does for it meanwhile. */
function appText({ id, state, fields }: AssistantAction): string {
  if (fields.step !== 'files')
    return id === 'run_in_docker'
      ? t('It starts in Docker on this server, and you get an address that opens on your phone too.')
      : t('It starts on this server, and you get an address that opens on your phone too.');
  if (state === 'done')
    return t(
      'An agent writes the files for Docker. Once they are in main, the app starts by itself, and its address appears in this chat.',
    );
  return fields.waits
    ? t(
        'This project has no complete files for Docker yet, so an agent writes them first. You look at its work and merge it; then the app starts in Docker by itself.',
      )
    : t(
        'This project has no complete files for Docker yet, so an agent writes them first. Emberline merges them when the checks pass and starts the app in Docker.',
      );
}

const COLUMNS: Record<string, () => string> = {
  backlog: () => t('Backlog'),
  ready: () => t('Ready'),
  done: () => t('Done'),
};

/** When a new schedule would run: a cron expression says nothing to most people. */
function NextTimes({ cron }: { cron: string }) {
  const { data, error } = useQuery({
    queryKey: ['cron-preview', cron],
    queryFn: () =>
      api<CronPreviewResponse>('/api/cron/preview', 'POST', { cronExpr: cron, timeZone: timeZone() }),
    staleTime: 60_000,
  });
  if (error) return <p className="form-error">{errorMessage(error)}</p>;
  if (!data) return null;
  return (
    <p className="muted small">
      {t('Next: {times}', { times: data.nextRuns.slice(0, 3).map(when).join(' · ') })}
    </p>
  );
}

function ActionDetails({
  action: { id, state, projectId, task, schedule, fields },
  project,
}: {
  action: AssistantAction;
  /** In a chat about several projects: two of them can have a task with the same key. */
  project: string | null;
}) {
  return (
    <>
      {task && <p className="muted small">{project ? `${project} · ${task.title}` : task.title}</p>}
      {!task && schedule && project && <p className="muted small">{project}</p>}
      {fields.title && <p>{t('New title: {title}', { title: fields.title })}</p>}
      {fields.status && (
        <p>{t('Goes to {column}', { column: COLUMNS[fields.status]?.() ?? fields.status })}</p>
      )}
      {fields.labels !== undefined && (
        <p>{fields.labels ? t('Labels: {list}', { list: fields.labels }) : t('Without labels')}</p>
      )}
      {id === 'analyze' && (
        <p className="muted small">
          {fields.topics
            ? AnalysisTopic.options
                .filter((topic) => fields.topics!.split(',').includes(topic))
                .map((topic) => TOPIC_TEXT[topic].name)
                .join(', ')
            : t('Everything: quick scans and deep analysis')}
        </p>
      )}
      {id === 'analyze' && state === 'done' && projectId && (
        <>
          <p>{t('It has begun. What it finds is on the Analysis page.')}</p>
          <Link href={projectPath(projectId, 'analysis')}>{t('Open analysis')}</Link>
        </>
      )}
      {fields.cron && <NextTimes cron={fields.cron} />}
      {fields.text &&
        (id === 'tell_agent' ? (
          <Markdown text={fields.text} />
        ) : (
          <Disclosure label={id === 'change_task' ? t('New description') : t('What the agent is told')}>
            <Markdown text={fields.text} />
          </Disclosure>
        ))}
    </>
  );
}

/** Whether the app of a card that waits for a yes runs already: then it shows the address at once. */
function RunsAlready({
  projectId,
  docker,
  children,
}: {
  projectId: string;
  docker: boolean;
  children: (runs: boolean) => React.ReactNode;
}) {
  const { data } = useApp(projectId, docker);
  return children(
    (data?.status === 'running' || data?.status === 'starting') && (!docker || data.kind === 'compose'),
  );
}

/** Steps that Emberline does itself. One press does all of them, in this order. */
export function ActionsCard({
  message,
  actions,
  projects,
  onChanged,
}: {
  message: AssistantMessage;
  actions: readonly AssistantAction[];
  projects: readonly Project[];
  onChanged: (message: AssistantMessage) => void;
}) {
  const id = useId();
  const client = useQueryClient();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const { decision } = message;
  const isOpen = decision === 'open' && !message.gone;
  const grave = actions.some((action) => action.state === 'open' && GRAVE_ACTIONS.has(action.id));
  const failed = actions.some((action) => action.error !== null);
  const projectName = ({ id, projectId, fields }: AssistantAction) =>
    projects.find((p) => p.id === projectId)?.name ??
    (id === 'delete_project' ? fields.name : undefined) ??
    t('Deleted project');

  const send = async (what: 'start' | 'dismiss') => {
    setBusy(true);
    setError(undefined);
    try {
      onChanged(
        await api<AssistantMessage>(
          `/api/assistant/messages/${message.id}/${what}`,
          'POST',
          what === 'start' ? { timeZone: timeZone() } : {},
        ),
      );
      // Every open page shows what is there now.
      if (what === 'start') void client.invalidateQueries();
    } catch (e) {
      setError(errorMessage(e));
    }
    setBusy(false);
  };
  const onFixing = () =>
    void client.invalidateQueries({ queryKey: ['api', assistantChatUrl(chatOf(message))] });

  /** "Done" would be wrong over an app that still starts, or could not. */
  const onlyApp = actions.length === 1 && RUNS_APP.has(actions[0]!.id);
  /** The button to press is under the app itself while it runs or says what helps. */
  const card = (onlyRuns: boolean) => (
    <section className="assistant-card" data-decision={decision} aria-labelledby={id}>
      <h3 id={id}>
        {onlyApp && decision !== 'dismissed'
          ? actionTitle(actions[0]!, projectName(actions[0]!))
          : decision === 'started'
            ? t('Done')
            : decision === 'dismissed'
              ? t('Turned down')
              : t('Emberline does this')}
      </h3>
      <ul className="assistant-changes">
        {actions.map((action, i) => {
          const canRun =
            RUNS_APP.has(action.id) &&
            !message.gone &&
            decision !== 'dismissed' &&
            projects.some((p) => p.id === action.projectId);
          const app = canRun ? action.projectId : null;
          const line = (runs: boolean) => (
            <li key={i} data-state={action.state}>
              {!(onlyApp && decision !== 'dismissed') && (
                <p className="assistant-task">
                  {actionTitle(action, projectName(action))}
                  {action.state === 'done' && decision !== 'started' && ` · ${t('Done')}`}
                </p>
              )}
              <ActionDetails
                action={action}
                project={
                  action.projectId && action.projectId !== message.projectId ? projectName(action) : null
                }
              />
              {isOpen && action.state === 'open' && GRAVE_ACTIONS.has(action.id) && (
                <p className="small assistant-grave">{t('This cannot be undone.')}</p>
              )}
              {app &&
              ((action.state === 'done' && action.fields.step !== 'files') ||
                (action.error && action.id === 'run_app') ||
                runs) ? (
                <AppStatus
                  message={message}
                  projectId={app}
                  path={action.fields.path}
                  docker={action.id === 'run_in_docker'}
                  problem={action.state === 'open' ? action.error : null}
                  onFixing={onFixing}
                />
              ) : (
                <>
                  {action.error && (
                    <p className="form-error" role="alert">
                      {tServer(action.error)}
                    </p>
                  )}
                  {app && (isOpen || action.fields.step === 'files') && (
                    <p className="muted small">{appText(action)}</p>
                  )}
                </>
              )}
              {action.state === 'done' && action.group?.id && GROUPS.has(action.id) && (
                <button
                  type="button"
                  className="btn btn-sm"
                  onClick={() => openAssistantChat(groupChat(action.group!.id!))}
                >
                  {t("Open the group's chat")}
                </button>
              )}
            </li>
          );
          return app && isOpen ? (
            <RunsAlready key={i} projectId={app} docker={action.id === 'run_in_docker'}>
              {line}
            </RunsAlready>
          ) : (
            line(false)
          );
        })}
      </ul>
      {message.gone && (
        <p className="muted small">{t('This project was deleted, so there is nothing to start any more.')}</p>
      )}
      {error && (
        <p className="form-error" role="alert">
          {error}
        </p>
      )}
      {/* An app that runs, or that says itself what helps, needs no second Start. */}
      {isOpen && !(onlyApp && (onlyRuns || (failed && actions[0]!.id === 'run_app'))) && (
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
            className={`btn btn-sm ${grave ? 'danger' : 'btn-primary'}`}
            disabled={busy}
            onClick={() => void send('start')}
          >
            {busy ? t('Working…') : failed ? t('Try again') : grave ? t('Yes, delete') : t('Do it')}
          </button>
        </div>
      )}
    </section>
  );
  const only = isOpen && onlyApp ? actions[0] : undefined;
  return only?.projectId ? (
    <RunsAlready projectId={only.projectId} docker={only.id === 'run_in_docker'}>
      {card}
    </RunsAlready>
  ) : (
    card(false)
  );
}
