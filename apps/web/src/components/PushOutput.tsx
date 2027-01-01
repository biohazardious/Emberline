import type { PushLog } from '@emberline/protocol';
import { CheckCircle2, LoaderCircle, X, XCircle } from 'lucide-react';
import { useEffect, useRef } from 'react';
import { t, tServer } from '../i18n';
import './push-output.css';

const endText = (log: PushLog): string => {
  if (log.state === 'running')
    return log.branch ? t('Pushing {branch}…', { branch: log.branch }) : t('Pushing…');
  if (log.state === 'failed') return t('Not pushed: {reason}', { reason: tServer(log.reason ?? '') });
  return t('Pushed: {branch} on origin is at {commit}.', {
    branch: log.branch ?? '',
    commit: log.commit ?? '',
  });
};

/** A small terminal with what a push does, and how it ended in plain words. */
export function PushOutput({ log, onClose }: { log: PushLog | null; onClose: () => void }) {
  const lines = useRef<HTMLPreElement>(null);
  const text = log?.lines.map((l) => (l.git ? l.text : tServer(l.text))).join('\n') ?? '';
  useEffect(() => {
    if (lines.current) lines.current.scrollTop = lines.current.scrollHeight;
  }, [text]);
  if (!log) return null;
  const Icon = log.state === 'running' ? LoaderCircle : log.state === 'done' ? CheckCircle2 : XCircle;
  return (
    <section className={`push-output push-output-${log.state}`} aria-label={t('What the push does')}>
      {text && (
        <pre ref={lines} className="push-output-lines mono" tabIndex={0}>
          {text}
        </pre>
      )}
      <div className="push-output-end">
        <Icon className={log.state === 'running' ? 'icon icon-spin' : 'icon'} aria-hidden="true" />
        <span role={log.state === 'failed' ? 'alert' : 'status'}>{endText(log)}</span>
        {log.state !== 'running' && (
          <button
            type="button"
            className="btn btn-sm btn-ghost"
            aria-label={t('Close the output')}
            onClick={onClose}
          >
            <X className="icon" aria-hidden="true" />
          </button>
        )}
      </div>
    </section>
  );
}
