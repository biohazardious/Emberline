import type { PlaytestResult } from '@emberline/protocol';
import { X } from 'lucide-react';
import { t } from '../../i18n';

/** What a playtest found, in one sentence. */
export function playtestVerdict({ end, used, errorCount }: PlaytestResult): {
  kind: 'ok' | 'info' | 'error';
  text: string;
} {
  if (errorCount > 0)
    return {
      kind: 'error',
      text:
        errorCount === 1
          ? t('The playtest found 1 error.')
          : t('The playtest found {count} errors.', { count: errorCount }),
    };
  if (end === 'tab_closed')
    return { kind: 'info', text: t('The playtest did not finish: its tab was closed.') };
  if (end === 'stopped')
    return { kind: 'info', text: t('The playtest was stopped. Until then it found no error.') };
  if (used === 0)
    return {
      kind: 'info',
      text: t('The playtest found nothing to click or fill in, so it says nothing about the app.'),
    };
  return {
    kind: 'ok',
    text: t('The playtest passed: it used the app {count} times and no error came up.', { count: used }),
  };
}

/** The result of a playtest. It stays until it is closed or the next one starts. */
export function PlaytestResultNote({ result, onClose }: { result: PlaytestResult; onClose: () => void }) {
  const { kind, text } = playtestVerdict(result);
  const more = result.errorCount - result.errors.length;
  return (
    <div
      className={`banner browser-target-notice banner-${kind}`}
      role={kind === 'error' ? 'alert' : 'status'}
    >
      <div className="playtest-result">
        <p>{text}</p>
        {result.errors.length > 0 && (
          <ul>
            {result.errors.map((error) => (
              <li key={error}>{error}</li>
            ))}
            {more > 0 && <li>{t('and {count} more in the console', { count: more })}</li>}
          </ul>
        )}
        {kind === 'ok' && (
          <p className="small">{t('Whether the app does what it should is for the QA check.')}</p>
        )}
      </div>
      <button type="button" className="btn btn-sm btn-ghost" onClick={onClose} aria-label={t('Close')}>
        <X className="icon" aria-hidden />
      </button>
    </div>
  );
}
