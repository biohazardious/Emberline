import type { Run } from '@emberline/protocol';
import { type FormEvent, lazy, Suspense, useEffect, useRef, useState } from 'react';
import { leftAfterSend } from '../../answer';
import { api, errorMessage } from '../../api';
import { clearPresenceRun, setPresenceRun } from '../../hooks/eventHub';
import { useInView } from '../../hooks/useInView';
import { ErrorBoundary } from '../ErrorBoundary';
import { StatusLabel } from '../RunStatus';
import { t } from '../../i18n';

const TerminalView = lazy(() => import('../TerminalView').then((m) => ({ default: m.TerminalView })));

/** One agent on the Running page of a wide screen: its terminal, and a line to steer it. */
export function WatchPane({ run, title, onOpen }: { run: Run; title: string; onOpen: () => void }) {
  const [prompt, setPrompt] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const paneRef = useRef<HTMLElement>(null);
  // Only what is on screen is attached: every terminal costs a socket and a renderer.
  const inView = useInView(paneRef, '100px');
  useEffect(() => () => clearPresenceRun(run.id, 'watch'), [run.id]);

  const post = async (path: string, body?: { text: string }) => {
    setBusy(true);
    setError(undefined);
    try {
      await api(`/api/runs/${run.id}/${path}`, 'POST', body);
      if (body) setPrompt((now) => leftAfterSend(body.text, now));
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (prompt.trim()) void post('prompt', { text: prompt });
  };

  return (
    <article
      ref={paneRef}
      className="watch-pane"
      aria-label={title}
      onFocus={() => setPresenceRun(run.id, 'watch')}
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget)) clearPresenceRun(run.id, 'watch');
      }}
    >
      <header className="watch-pane-head">
        <StatusLabel status={run.status} />
        <button type="button" className="home-row-title" onClick={onOpen}>
          {title}
        </button>
        <button
          type="button"
          className="btn btn-sm btn-ghost"
          disabled={busy}
          onClick={() => void post('stop')}
        >
          {t('Stop')}
        </button>
      </header>
      <div className="watch-pane-body">
        {run.terminalId && inView && (
          <ErrorBoundary resetKey={run.terminalId} compact>
            <Suspense fallback={<div className="term-shell term-shell-compact" aria-busy="true" />}>
              <TerminalView
                key={run.terminalId}
                terminalId={run.terminalId}
                compact
                watch
                autoFocus={false}
              />
            </Suspense>
          </ErrorBoundary>
        )}
        {!run.terminalId && (
          <p className="muted">{t('This agent has no terminal. Open the run to follow it.')}</p>
        )}
      </div>
      <form className="watch-pane-foot" onSubmit={submit}>
        <input
          className="input"
          aria-label={t('Message to {title}', { title })}
          placeholder={t('Send a message')}
          value={prompt}
          onChange={(e) => setPrompt(e.target.value)}
        />
        <button type="submit" className="btn btn-sm" disabled={!prompt.trim() || busy}>
          {t('Send')}
        </button>
      </form>
      {error && (
        <p className="form-error" role="alert">
          {error}
        </p>
      )}
    </article>
  );
}
