import type { AutoStartNotice, ProjectAutoStart, Ticket } from '@emberline/protocol';
import { Link } from 'wouter';
import { errorMessage } from '../../api';
import type { useAutoStart } from '../../hooks/useAutoStart';
import { t, tServer, tx } from '../../i18n';
import { runPath } from '../../projectPaths';
import { clockTime, statusDetail } from '../../runStatus';
import { asSentence } from '../../sentence';
import { settingsPath } from '../settings/sections';
import { Switch } from '../ui/Switch';

type AutoStart = ReturnType<typeof useAutoStart>;

export function AutoStartSwitch({
  autoStart: { state, wanted, set },
  onError,
}: {
  autoStart: AutoStart;
  onError: (message: string | undefined) => void;
}) {
  if (!state) return null;
  if (!state.available) {
    return (
      <p className="board-auto-start muted">
        {tx('Automatic starts are paused for all projects in <link>Settings</link>.', {
          link: <Link href="/settings?tab=checks" />,
        })}
      </p>
    );
  }
  const change = async (enabled: boolean) => {
    onError(undefined);
    try {
      await set(enabled);
    } catch (err) {
      onError(errorMessage(err));
    }
  };
  return (
    <div className="board-auto-start">
      <Switch
        id="board-auto-start"
        checked={wanted ?? state.enabled}
        busy={wanted !== undefined}
        onChange={(enabled) => void change(enabled)}
        label={t('Start ready tasks automatically')}
      />
    </div>
  );
}

/** Why the switch went off by itself, or why nothing starts although it is on. */
export function AutoStartHint({
  autoStart: { state, wanted },
  tickets,
  openTicket,
}: {
  autoStart: AutoStart;
  tickets: readonly Ticket[] | undefined;
  openTicket: (id: string) => void;
}) {
  if (!state || wanted !== undefined) return null;
  if (state.notice)
    return (
      <div className="banner banner-warn banner-actions" role="status">
        <NoticeText notice={state.notice} openTicket={openTicket} />
      </div>
    );
  if (!state.available || !onlyBacklog(state, tickets)) return null;
  return (
    <p className="banner banner-info" role="status">
      {t('No task is in Ready. Move one there from the Backlog, and it starts by itself.')}
    </p>
  );
}

const onlyBacklog = ({ enabled }: ProjectAutoStart, tickets: readonly Ticket[] | undefined): boolean =>
  enabled &&
  tickets !== undefined &&
  tickets.some(({ status }) => status === 'backlog') &&
  tickets.every(({ status }) => status === 'backlog' || status === 'done');

function NoticeText({ notice, openTicket }: { notice: AutoStartNotice; openTicket: (id: string) => void }) {
  switch (notice.kind) {
    case 'failed': {
      const reason = statusDetail({ reason: 'failed', detail: notice.message });
      return (
        <>
          <span>
            {t('Automatic starts stopped because {key} failed.', { key: notice.key })}
            {reason && !notice.signIn && <> {asSentence(reason)}</>}{' '}
            {notice.signIn
              ? t('Its agent is not signed in. Once it is, automatic starts go on by themselves.')
              : t('Fix the cause, then turn the switch on again.')}
          </span>
          {notice.signIn && (
            <Link href={settingsPath('providers')} className="btn btn-sm">
              {t('Sign in')}
            </Link>
          )}
          <Link href={runPath(notice.runId)} className="btn btn-sm">
            {t('Open {key}', { key: notice.key })}
          </Link>
        </>
      );
    }
    case 'daily_limit':
      return (
        <>
          <span>
            {t(
              'This project reached its limit for starts in 24 hours ({limit}). Ready tasks go on by themselves at {time}, or sooner with a higher limit. You can still start tasks yourself.',
              { limit: notice.limit, time: clockTime(notice.until) },
            )}
          </span>
          <Link href={settingsPath('checks')} className="btn btn-sm">
            {t('Change the limit')}
          </Link>
        </>
      );
    case 'cannot_start':
      return (
        <>
          <span>
            {t('{key} could not start by itself: {reason}', {
              key: notice.key,
              reason: asSentence(tServer(notice.message)),
            })}{' '}
            {t('Emberline keeps trying.')}
          </span>
          <button type="button" className="btn btn-sm" onClick={() => openTicket(notice.ticketId)}>
            {t('Open {key}', { key: notice.key })}
          </button>
        </>
      );
  }
}
