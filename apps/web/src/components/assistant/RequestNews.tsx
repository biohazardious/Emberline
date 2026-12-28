import {
  type AssistantMessage,
  type AssistantReport,
  BROWSER_CHECK_TITLE,
  GROUP_PLAN_HOLDS,
  groupChat,
  type Project,
} from '@emberline/protocol';
import { Link } from 'wouter';
import { openAssistantChat } from '../../assistantChat';
import { useProjectGroups } from '../../hooks/useProjectGroups';
import { groupPath, projectPath, runPath, taskPath } from '../../projectPaths';
import { statusDetail, statusLine } from '../../runStatus';
import { StatusLabel, StatusMark } from '../RunStatus';
import { t, tServer } from '../../i18n';

/** Emberline names a check of the app itself; every other title is the assistant's or the person's. */
export const titleOf = (title: string): string =>
  title === BROWSER_CHECK_TITLE ? t('Check the app in the browser') : title;

/** The repository's address as people write it: without the protocol. */
export const serverName = (url: string): string => url.replace(/^[a-z+]+:\/\//i, '').replace(/\.git$/, '');

type Made = AssistantMessage['tickets'][number];

/** How far a task of a started request is, in the words the rest of Emberline uses. */
function Progress({ task, open }: { task: Made; open: boolean }) {
  if (task.status === 'done')
    return (
      <span className="status-label status-label-done">
        <StatusMark kind="done" />
        {t('Done')}
      </span>
    );
  if (task.run)
    return (
      <span className="muted small">
        <StatusLabel status={task.run} />
        {task.run.kind === 'waiting' && ` · ${statusLine(task.run)}`}
      </span>
    );
  return (
    <span className="muted small">
      {task.waitsFor.length > 0
        ? t('After {keys}', { keys: task.waitsFor.join(', ') })
        : open && task.status === 'ready'
          ? t('Starts next')
          : t('Not started')}
    </span>
  );
}

/** The tasks that were made from a card. */
export function MadeTasks({
  message: { tickets, request },
  projectName,
}: {
  message: AssistantMessage;
  /** For a card about several projects, which can have tasks with the same key. */
  projectName?: ((projectId: string) => string) | undefined;
}) {
  return (
    <ul className="assistant-made">
      {tickets.map((task) => (
        <li key={task.id}>
          {projectName && <span className="assistant-where">{projectName(task.projectId)}</span>}
          <Link href={taskPath(task.projectId, task.id)}>
            <span className="mono">{task.key}</span> {titleOf(task.title)}
          </Link>
          <Progress task={task} open={request?.open === true} />
        </li>
      ))}
      {tickets.length === 0 && <li className="muted">{t('These tasks do not exist any more.')}</li>}
    </ul>
  );
}

/** News of a request: what happened, and the way to the page where the person goes on. */
export function ReportText({
  report,
  projectId,
  projects,
}: {
  report: AssistantReport;
  projectId: string | null;
  projects: readonly Project[];
}) {
  const { kind, ticket, runId, reason, findings, groupId, merged, pushedTo, deploy, movedTo } = report;
  const task = ticket ? `${ticket.key} ${titleOf(ticket.title)}` : '';
  const plan = groupId !== null && GROUP_PLAN_HOLDS.has(report.detail ?? '');
  const detail =
    reason !== null
      ? statusDetail({ reason, detail: report.detail })
      : report.detail && tServer(report.detail);
  const { data: groups } = useProjectGroups();
  const movedChat = movedTo && (movedTo.groupId ? groupChat(movedTo.groupId) : (movedTo.projectId ?? null));
  const movedThere = movedTo?.groupId
    ? groups?.some((g) => g.id === movedTo.groupId) !== false
    : projects.some((p) => p.id === movedTo?.projectId);
  const words = {
    moved: movedThere
      ? movedTo?.groupId
        ? t('The new projects are in the group {group}. This talk goes on in its chat.', {
            group: movedTo.name,
          })
        : t('{project} is created. This talk goes on in its own chat.', { project: movedTo?.name ?? '' })
      : t('{project} was created here, and deleted later.', { project: movedTo?.name ?? '' }),
    needs_you: plan
      ? t('The plan for the group is ready. You decide on it on its page.')
      : t('{task} waits for you.', { task }),
    ready: t('{task} is ready to review.', { task }),
    problems: t('{task} found problems in the app:', { task }),
    not_started: t('{task} could not start. Emberline keeps trying.', { task }),
    push_failed: t('Everything is merged, but it could not be pushed.'),
    done: [
      t('Your request is done.'),
      ...(merged ? [t('It is merged into main.')] : []),
      ...(pushedTo
        ? [
            t('Pushed to {server}, branch {branch}.', {
              branch: pushedTo.branch,
              server: serverName(pushedTo.url),
            }),
          ]
        : []),
      ...(deploy
        ? [
            {
              ask: t('Now it can be deployed.'),
              release: t('The branch that is deployed does not have it yet: make a release on the Git page.'),
              no_target: t('It was not deployed, because the project has no server any more.'),
            }[deploy],
          ]
        : []),
    ].join(' '),
  }[kind];
  const gitProject = ticket?.projectId ?? report.projectId ?? projectId;
  const link = plan
    ? { href: groupPath(groupId), text: t('Open the group') }
    : kind === 'push_failed' || deploy === 'release' || deploy === 'no_target'
      ? gitProject !== null && {
          href: `${projectPath(gitProject, 'git')}${deploy === 'release' ? '#release' : deploy ? '#deploy' : ''}`,
          text: t('Open the Git page'),
        }
      : runId !== null
        ? {
            href: runPath(runId, kind === 'ready' ? 'changes' : undefined),
            text:
              kind === 'ready'
                ? t('Review')
                : kind === 'problems'
                  ? t('Open the check')
                  : reason === 'question' || reason === 'permission'
                    ? t('Answer')
                    : t('Open'),
          }
        : ticket && { href: taskPath(ticket.projectId, ticket.id), text: t('Open the task') };
  return (
    <div className="assistant-report">
      {report.projectId && (
        <p className="assistant-where">
          {projects.find((p) => p.id === report.projectId)?.name ?? t('Deleted project')}
        </p>
      )}
      <p>{words}</p>
      {movedChat && movedThere && (
        <p>
          <button type="button" className="btn btn-sm" onClick={() => openAssistantChat(movedChat)}>
            {t('Open that chat')}
          </button>
        </p>
      )}
      {findings.length > 0 ? (
        <ul>
          {findings.map((finding) => (
            <li key={finding}>{finding}</li>
          ))}
        </ul>
      ) : (
        detail && !plan && kind !== 'ready' && <p className="muted small">{detail}</p>
      )}
      {link && (
        <p>
          <Link href={link.href}>{link.text}</Link>
        </p>
      )}
    </div>
  );
}
