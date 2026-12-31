import type { TerminalInfo } from '@emberline/protocol';
import { SquareTerminal, X } from 'lucide-react';
import { useState } from 'react';
import { Link, useLocation } from 'wouter';
import { api, errorMessage } from '../api';
import { useApi } from '../hooks/useApi';
import { terminalTitle } from '../terminalPage';
import { timeAgo } from '../time';
import { ViewErrorBanner, ViewLoadingState } from './ErrorBoundary';
import { useEndTerminal } from './EndTerminal';
import { HelpHint } from './ui/HelpHint';
import { PageHeader } from './ui/PageHeader';
import { EmptyState } from './ui/EmptyState';
import { t, tc } from '../i18n';

const endedText = (shell: TerminalInfo): string =>
  shell.status === 'exited'
    ? shell.exitCode !== null
      ? t('Ended with code {exitCode}', { exitCode: shell.exitCode })
      : t('Ended')
    : tc('state', 'Open');

/** Your own shells in a project; an agent's terminal belongs to its run. */
export function ProjectShells({ projectId }: { projectId: string }) {
  const [, navigate] = useLocation();
  const terminals = useApi<TerminalInfo[]>('/api/terminals', 3_000);
  const [error, setError] = useState<string>();
  const shells = (terminals.data ?? []).filter(
    (t) => t.kind !== 'agent' && (!t.projectId || t.projectId === projectId),
  );

  const attempt = async (action: () => Promise<void>) => {
    setError(undefined);
    try {
      await action();
    } catch (e) {
      setError(errorMessage(e));
    }
  };
  const {
    end,
    ending,
    error: endError,
    dialog,
  } = useEndTerminal(t('Something is still running in it and stops too.'), terminals.refresh);
  const [opening, setOpening] = useState<'shell' | 'claude'>();
  const open = async (kind: 'shell' | 'claude') => {
    setOpening(kind);
    await attempt(async () => {
      const terminal = await api<TerminalInfo>('/api/terminals', 'POST', { kind, projectId });
      navigate(`/terminals/${terminal.id}`);
    });
    setOpening(undefined);
  };

  return (
    <>
      <PageHeader
        title={t('Shells')}
        meta={
          <HelpHint topic={t('shells')}>
            {t(
              'Shells run beside the agents and survive reloads and restarts. Open Claude to sign in with your subscription.',
            )}
          </HelpHint>
        }
        actions={
          <>
            <button
              id="new-shell"
              type="button"
              className="btn btn-sm"
              disabled={opening !== undefined}
              onClick={() => void open('shell')}
            >
              {opening === 'shell' ? t('Opening…') : t('Open shell')}
            </button>
            <button
              id="new-claude"
              type="button"
              className="btn btn-sm"
              disabled={opening !== undefined}
              onClick={() => void open('claude')}
            >
              {opening === 'claude' ? t('Opening…') : t('Open Claude')}
            </button>
          </>
        }
      />
      {(error ?? endError) && (
        <div className="banner banner-error" role="alert">
          {error ?? endError}
        </div>
      )}
      {!terminals.data ? (
        terminals.error ? (
          <ViewErrorBanner
            label={t('Could not load shells')}
            error={terminals.error}
            onRetry={terminals.refresh}
          />
        ) : (
          <ViewLoadingState label={t('Loading shells…')} />
        )
      ) : shells.length === 0 ? (
        <EmptyState icon={SquareTerminal} title={t('No shells are open.')} />
      ) : (
        <ul className="list">
          {shells.map((shell) => (
            <li key={shell.id} className="row">
              <Link href={`/terminals/${shell.id}`} className="row-main">
                <span className="row-title">{terminalTitle(shell.title)}</span>
                <span className="row-meta">
                  {t('{endedText}, started {timeAgo}', {
                    endedText: endedText(shell),
                    timeAgo: timeAgo(shell.createdAt),
                  })}
                </span>
              </Link>
              <button
                type="button"
                className="icon-btn"
                aria-label={t('Close {title}', { title: terminalTitle(shell.title) })}
                disabled={ending}
                onClick={() => end(shell.id)}
              >
                <X className="icon" aria-hidden />
              </button>
            </li>
          ))}
        </ul>
      )}
      {dialog}
    </>
  );
}
