import type { TerminalActivity, TerminalInfo } from '@emberline/protocol';
import { ArrowLeft, Square } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Link, Redirect, useLocation } from 'wouter';
import { api, errorMessage } from '../api';
import { ErrorBoundary, ViewErrorBanner } from '../components/ErrorBoundary';
import { TerminalView } from '../components/TerminalView';
import { Modal } from '../components/ui/Modal';
import { PageHeader } from '../components/ui/PageHeader';
import { useApi } from '../hooks/useApi';
import { runPath } from '../projectPaths';
import { pageBefore, terminalTitle } from '../terminalPage';
import '../components/run/run-parts.css';
import { t } from '../i18n';

/** A terminal that is no run's: a shell, an update, a provider's sign-in. A run's is on the run's page. */
export function TerminalPage({ id }: { id: string }) {
  const [, navigate] = useLocation();
  const terminals = useApi<TerminalInfo[]>('/api/terminals', 5_000);
  const [asking, setAsking] = useState(false);
  const [ending, setEnding] = useState(false);
  const [error, setError] = useState<string>();
  const info = terminals.data?.find((t) => t.id === id);
  // Kept for one that leaves the list: ended here a moment ago, or in another window.
  const [last, setLast] = useState<TerminalInfo>();
  if (info && last !== info) setLast(info);
  const gone = !info && last?.id === id ? last : undefined;
  // One just opened is not in a list from before it.
  const { refresh } = terminals;
  const missing = terminals.data !== undefined && !info;
  const ended = info?.status === 'exited' || (gone !== undefined && !ending);
  const shown = info ?? gone;
  useEffect(() => {
    if (missing) void refresh();
  }, [missing, id, refresh]);
  if (info?.runId) return <Redirect to={runPath(info.runId, 'terminal')} replace />;
  // Not before it is known whose it is: opening an agent's here would give it this window's size.
  const known = terminals.data !== undefined || terminals.error !== undefined;
  const back = pageBefore(shown);

  /** Asks first while something runs in it; an idle shell just goes. */
  const end = async (sure: boolean) => {
    setEnding(true);
    setError(undefined);
    try {
      if (!sure && (await api<TerminalActivity>(`/api/terminals/${id}/activity`)).busy) {
        setAsking(true);
        return;
      }
      await api(`/api/terminals/${id}`, 'DELETE');
      navigate(back);
    } catch (e) {
      setAsking(false);
      setError(errorMessage(e));
    } finally {
      setEnding(false);
    }
  };

  return (
    <div className="terminal-page">
      <PageHeader
        title={shown ? terminalTitle(shown.title) : t('Terminal')}
        back={
          <Link id="terminal-back" href={back} className="btn btn-sm btn-ghost">
            <ArrowLeft className="icon" aria-hidden /> {t('Back')}
          </Link>
        }
        actions={
          info && (
            <button
              id="end-terminal"
              type="button"
              className="btn btn-sm"
              disabled={ending}
              onClick={() => void end(false)}
            >
              <Square className="icon" aria-hidden /> {t('End terminal')}
            </button>
          )
        }
      />
      {ended && (
        <p className="terminal-ended" role="status">
          {t('This terminal has ended.')}
        </p>
      )}
      {error && (
        <div className="banner banner-error" role="alert">
          {error}
        </div>
      )}
      {Boolean(terminals.error && !terminals.data) && (
        <ViewErrorBanner
          compact
          label={t('Could not load the list of terminals')}
          error={terminals.error}
          onRetry={terminals.refresh}
        />
      )}
      {known && (
        <ErrorBoundary resetKey={id}>
          <TerminalView terminalId={id} />
        </ErrorBoundary>
      )}
      {asking && (
        <Modal id="end-terminal-dialog" title={t('End this terminal?')} onClose={() => setAsking(false)}>
          <p>{t('Something is still running in it and stops too. With Back it goes on.')}</p>
          <div className="modal-actions">
            <button type="button" className="btn danger" disabled={ending} onClick={() => void end(true)}>
              {t('End terminal')}
            </button>
            <button type="button" className="btn btn-ghost" autoFocus onClick={() => setAsking(false)}>
              {t('Cancel')}
            </button>
          </div>
        </Modal>
      )}
    </div>
  );
}
