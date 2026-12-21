import type { TerminalInfo } from '@emberline/protocol';
import { X } from 'lucide-react';
import { useState } from 'react';
import { Link, useLocation } from 'wouter';
import { api, errorMessage } from '../api';
import { useApi } from '../hooks/useApi';
import { timeAgo } from '../time';
import { ViewErrorBanner, ViewLoadingState } from './ErrorBoundary';
import { HelpHint } from './ui/HelpHint';
import { PageHeader } from './ui/PageHeader';

const endedText = (t: TerminalInfo): string =>
  t.status === 'exited' ? `Ended${t.exitCode !== null ? ` with code ${t.exitCode}` : ''}` : 'Open';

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
  const open = (kind: 'shell' | 'claude') =>
    attempt(async () => {
      const terminal = await api<TerminalInfo>('/api/terminals', 'POST', { kind, projectId });
      navigate(`/terminals/${terminal.id}`);
    });

  return (
    <>
      <PageHeader
        title="Shells"
        meta={
          <HelpHint topic="shells">
            Shells run beside the agents and survive reloads and restarts. Open Claude to sign in with your
            subscription.
          </HelpHint>
        }
        actions={
          <>
            <button id="new-shell" type="button" className="btn btn-sm" onClick={() => void open('shell')}>
              Open shell
            </button>
            <button id="new-claude" type="button" className="btn btn-sm" onClick={() => void open('claude')}>
              Open Claude
            </button>
          </>
        }
      />
      {error && (
        <div className="banner banner-error" role="alert">
          {error}
        </div>
      )}
      {!terminals.data ? (
        terminals.error ? (
          <ViewErrorBanner
            label="Could not load shells"
            error={terminals.error}
            onRetry={terminals.refresh}
          />
        ) : (
          <ViewLoadingState label="Loading shells…" />
        )
      ) : shells.length === 0 ? (
        <p className="muted">No shells are open.</p>
      ) : (
        <ul className="list">
          {shells.map((t) => (
            <li key={t.id} className="row">
              <Link href={`/terminals/${t.id}`} className="row-main">
                <span className="row-title">{t.title}</span>
                <span className="row-meta">
                  {endedText(t)}, started {timeAgo(t.createdAt)}
                </span>
              </Link>
              <button
                type="button"
                className="icon-btn"
                aria-label={`Close ${t.title}`}
                onClick={() =>
                  void attempt(async () => {
                    await api(`/api/terminals/${t.id}`, 'DELETE');
                    await terminals.refresh();
                  })
                }
              >
                <X className="icon" aria-hidden />
              </button>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}
