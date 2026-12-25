import type { Run } from '@emberline/protocol';
import { useQueryClient } from '@tanstack/react-query';
import { type ReactNode, useState } from 'react';
import { Link } from 'wouter';
import { api, errorMessage } from '../../api';
import { canResumeNow } from '../../homeGroups';
import { liveKeys } from '../../hooks/liveData';
import { statusLine, statusName } from '../../runStatus';
import { toastError } from '../../toast';
import { StatusMark, markOf } from '../RunStatus';
import { projectHue } from '../../projectHue';
import { runPath } from '../../projectPaths';
import { t } from '../../i18n';

export interface RowName {
  key: string | null;
  title: string;
}

/** The one thing a run asks for from its row; working and done ask for nothing. */
function RowAction({ run }: { run: Run }) {
  const client = useQueryClient();
  const [busy, setBusy] = useState(false);
  const post = async (path: string) => {
    setBusy(true);
    try {
      await api(`/api/runs/${run.id}/${path}`, 'POST', {});
      await client.invalidateQueries({ queryKey: liveKeys.runs });
    } catch (e) {
      toastError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  if (run.status.kind === 'ready')
    return run.worktreePath ? (
      <Link href={runPath(run.id, 'changes')} className="btn btn-sm">
        {t('Review')}
      </Link>
    ) : (
      <button type="button" className="btn btn-sm" disabled={busy} onClick={() => void post('dismiss')}>
        {t('Mark done')}
      </button>
    );
  if (canResumeNow(run))
    return (
      <button type="button" className="btn btn-sm" disabled={busy} onClick={() => void post('resume')}>
        {t('Resume now')}
      </button>
    );
  if (run.status.reason === 'first_message')
    return (
      <Link href={runPath(run.id)} className="btn btn-sm">
        {t('Write to it')}
      </Link>
    );
  return null;
}

/** One run on Home: its status mark, name, one line that says more, and at most one button. */
export function HomeRow({
  run,
  name,
  projectName,
  agent,
  now,
  onOpen,
  action,
  children,
}: {
  run: Run;
  name: RowName;
  projectName: string | undefined;
  /** The agent and its model, where that is what the list is about. */
  agent?: string;
  now: number;
  onOpen: () => void;
  /** Takes the place of the run's own button. */
  action?: ReactNode;
  /** Shown under the row, such as the question. */
  children?: ReactNode;
}) {
  return (
    <li className="home-row" data-status={run.status.kind} data-reason={run.status.reason}>
      <StatusMark kind={markOf(run.status)} />
      <div className="home-row-main">
        <button type="button" className="home-row-title" onClick={onOpen}>
          {name.title}
        </button>
        <p className="home-row-meta">
          <span className="sr-only">{statusName(run.status)}. </span>
          {name.key && <span className="home-row-key">{name.key}</span>}
          {projectName && (
            <span className="home-row-project project-name" data-hue={projectHue(run.projectId)}>
              {projectName}
            </span>
          )}
          <span className="home-row-when">{statusLine(run.status, now)}</span>
          {run.holdsUp !== undefined && (
            <span className="home-row-holds">
              {run.holdsUp === 1
                ? t('1 task waits for it')
                : t('{count} tasks wait for it', { count: run.holdsUp })}
            </span>
          )}
          {agent && <span>{agent}</span>}
        </p>
      </div>
      <div className="home-row-action">{action === undefined ? <RowAction run={run} /> : action}</div>
      {children && <div className="home-row-more">{children}</div>}
    </li>
  );
}
