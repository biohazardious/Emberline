import { API_VERSION, type Language, LANGUAGES, type Notice, type SystemStatus } from '@emberline/protocol';
import { type ReactNode, useState } from 'react';
import { Link } from 'wouter';
import { api, errorMessage } from '../api';
import { dockerEngineLine } from '../dockerEngine';
import { useScheduler } from '../hooks/liveData';
import { useApi } from '../hooks/useApi';
import { toastError } from '../toast';
import { FinishingBanner } from './Finishing';
import {
  OpsMissingBanner,
  PlainHttpBanner,
  RunnerCannotConfineBanner,
  RunnerNotAnsweringBanner,
  RunnerNotSecuredBanner,
  RunnerSecurityUpdateBanner,
  SshKeyMissingBanner,
  usePlainHttpWarning,
} from './SecurityBanner';
import { t, tServer, tx } from '../i18n';

/** The notices still open, newest first. */
export const openNotices = (list: Notice[] | undefined): Notice[] =>
  (list ?? []).filter((n) => !n.dismissedAt);

/** An engine that is meant to run but cannot be reached; a switched-off one blocks nothing. */
const dockerDown = (docker: SystemStatus['docker']): boolean =>
  Boolean(docker?.enabled && docker.checked && !docker.available);

/** The language was changed on another device while this page was open. */
function LanguageBanner({ language }: { language: Language }) {
  return (
    <div className="banner banner-info" role="status">
      <span>
        {t('The language was changed to {language}. Reload this page to see it.', {
          language: LANGUAGES.find((l) => l.id === language)?.label ?? language,
        })}
      </span>
      <button type="button" className="btn btn-sm" onClick={() => window.location.reload()}>
        {t('Reload')}
      </button>
    </div>
  );
}

/**
 * What is wrong with Emberline itself, most urgent first: what stops agents, then what only limits
 * them, then news. One entry each, so the page shows the first and keeps the others behind a button.
 */
export function systemMessages(
  system: SystemStatus | undefined,
  plainHttp: { shown: boolean; dismiss: () => void },
  newLanguage?: Language,
): { id: string; node: ReactNode }[] {
  const list: { id: string; node: ReactNode }[] = [];
  const add = (id: string, on: unknown, node: ReactNode) => {
    if (on) list.push({ id, node });
  };
  if (system) {
    add('ops', system.opsMissing, <OpsMissingBanner missing />);
    add('runner-outdated', system.runnerOutdated, <RunnerSecurityUpdateBanner outdated />);
    add('runner-not-secured', system.runnerNotSecured, <RunnerNotSecuredBanner notSecured />);
    if (system.runnerProblem === 'not_answering')
      add('runner', true, <RunnerNotAnsweringBanner problem={system.runnerProblem} />);
    else
      add(
        'runner',
        system.ptyd !== 'connected',
        <div className="banner banner-warn" role="status">
          {t(
            'The runner is not connected. Agents that were running go on; nothing new starts until it is back.',
          )}
        </div>,
      );
    add(
      'reload',
      system.apiVersion !== API_VERSION,
      <div className="banner banner-warn" role="status">
        <span>{t('Emberline was updated. Reload this page to use the new version.')}</span>
        <button type="button" className="btn btn-sm" onClick={() => window.location.reload()}>
          {t('Reload')}
        </button>
      </div>,
    );
    add('runner-cannot-confine', system.runnerCannotConfine, <RunnerCannotConfineBanner cannot />);
    add(
      'docker',
      dockerDown(system.docker),
      <div className="banner banner-warn" role="status">
        <span>
          {dockerEngineLine(system.docker)} <Link href="/settings?tab=docker">{t('Open Docker')}</Link>
        </span>
      </div>,
    );
    add(
      'ssh-key',
      (system.sshKeyMissing?.length ?? 0) > 0,
      <SshKeyMissingBanner projects={system.sshKeyMissing} />,
    );
    add(
      'runner-update',
      system.runnerUpdateAvailable && !system.runnerOutdated,
      <div className="banner banner-info" role="status">
        <span>
          {tx(
            '<strong>Update the runner image.</strong> Until then nothing keeps an agent from changing the files of other projects. From source, run <code>make up</code>; with the published images, <code>docker compose pull && docker compose up -d</code>. This restarts the agents.',
            { strong: <strong />, code: <code /> },
          )}
        </span>
      </div>,
    );
  }
  if (newLanguage) add('language', true, <LanguageBanner language={newLanguage} />);
  add('http', plainHttp.shown, <PlainHttpBanner onDismiss={plainHttp.dismiss} />);
  return list;
}

/** News that needs no action, such as new models. */
function NoticeBanner({ notice, onDismiss }: { notice: Notice; onDismiss: () => void }) {
  return (
    <div className="banner banner-info" role="status" data-kind={notice.kind}>
      <span>
        <strong>{tServer(notice.title)}</strong> {tServer(notice.text)}{' '}
        {notice.link && <Link href={notice.link}>{t('Open settings')}</Link>}
      </span>
      <button type="button" className="btn btn-sm btn-ghost" onClick={onDismiss}>
        {t('Dismiss')}
      </button>
    </div>
  );
}

/** The one place for messages about Emberline itself: the most urgent, with the others one click away. */
export function SystemLine({
  system,
  newLanguage,
}: {
  system: SystemStatus | undefined;
  /** The language in Settings, when this page has to be reloaded to show it. */
  newLanguage?: Language;
}) {
  const plainHttp = usePlainHttpWarning();
  const notices = useApi<Notice[]>('/api/notices', false);
  const { scheduler } = useScheduler();
  const [open, setOpen] = useState(false);

  const dismiss = (notice: Notice) => {
    api(`/api/notices/${notice.id}/dismiss`, 'POST')
      .then(() => notices.refresh())
      .catch((e: unknown) => toastError(errorMessage(e)));
  };
  const messages = [
    ...(scheduler?.finishing
      ? [{ id: 'finishing', node: <FinishingBanner finishing={scheduler.finishing} /> }]
      : []),
    ...systemMessages(system, plainHttp, newLanguage),
    ...openNotices(notices.data).map((n) => ({
      id: `notice-${n.id}`,
      node: <NoticeBanner notice={n} onDismiss={() => dismiss(n)} />,
    })),
  ];
  if (messages.length === 0) return null;
  const rest = messages.length - 1;

  return (
    <section className="system-line" aria-label={t('Messages about Emberline')}>
      {(open ? messages : messages.slice(0, 1)).map((m) => (
        <div key={m.id}>{m.node}</div>
      ))}
      {rest > 0 && (
        <button
          type="button"
          className="btn btn-sm btn-ghost"
          aria-expanded={open}
          onClick={() => setOpen(!open)}
        >
          {open
            ? t('Show only the first')
            : rest === 1
              ? t('{rest} more message', { rest })
              : t('{rest} more messages', { rest })}
        </button>
      )}
    </section>
  );
}
