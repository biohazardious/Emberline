import type { MergeCheckResult } from '@emberline/protocol';
import { useState } from 'react';
import { t, tServer } from '../../i18n';

export const CHECK_NAMES: Record<MergeCheckResult['id'], string> = {
  build: t('Build, lint and tests'),
  secrets: t('Secrets'),
  hygiene: t('Code hygiene'),
  critic: t('Review by another agent'),
  conflicts: t('Conflicts'),
};
export const CHECK_WORDS: Record<MergeCheckResult['state'], string> = {
  passed: t('Passed'),
  failed: t('Failed'),
  off: t('Not checked'),
  pending: t('Not run'),
};

/** What Emberline's own audit found, one `file:line: message` a line; other output is a tool's or an agent's. */
const detailsOf = ({ id, output }: MergeCheckResult): string | null =>
  id === 'secrets' || id === 'hygiene'
    ? (output?.replace(/^(.*?:\d+: )(.*)$/gm, (_, at: string, message: string) => at + tServer(message)) ??
      null)
    : output;

/** One line for all checks: what failed, else how many passed. */
export function checksLine(checks: readonly MergeCheckResult[]): string {
  const failed = checks.filter((c) => c.state === 'failed');
  if (failed.length > 0)
    return failed.length === 1
      ? t('{NAMES} failed', { NAMES: CHECK_NAMES[failed[0]!.id] })
      : t('{count} of {count2} checks failed', { count: failed.length, count2: checks.length });
  const passed = checks.filter((c) => c.state === 'passed').length;
  return passed === 0
    ? t('No checks ran')
    : passed === 1
      ? t('{passed} check passed', { passed })
      : t('{passed} checks passed', { passed });
}

interface Props {
  checks: readonly MergeCheckResult[];
  /** Sends the request that fixes a failed check to the agent; null while it cannot take one. */
  onFix: ((prompt: string) => Promise<void>) | null;
}

export function CheckSummary({ checks, onFix }: Props) {
  const [asking, setAsking] = useState(false);
  if (checks.length === 0) return null;
  const failed = checks.some((c) => c.state === 'failed');
  return (
    <details className="checks" open={failed} data-failed={failed || undefined}>
      <summary>{checksLine(checks)}</summary>
      <ul>
        {checks.map((check) => (
          <li key={check.id} data-state={check.state}>
            <span className="checks-name">{CHECK_NAMES[check.id]}</span>
            <span className="checks-state">{CHECK_WORDS[check.state]}</span>
            {tServer(check.summary) !== CHECK_WORDS[check.state] && (
              <span className="muted">{tServer(check.summary)}</span>
            )}
            {check.state === 'failed' && check.fixPrompt && onFix && (
              <button
                type="button"
                className="btn btn-sm"
                disabled={asking}
                onClick={() => {
                  setAsking(true);
                  void onFix(check.fixPrompt!).finally(() => setAsking(false));
                }}
              >
                {t('Ask the agent to fix it')}
              </button>
            )}
            {check.output &&
              (check.state === 'failed' || check.id === 'hygiene' || check.id === 'critic') && (
                <pre tabIndex={0} aria-label={t('{check}: details', { check: CHECK_NAMES[check.id] })}>
                  {detailsOf(check)}
                </pre>
              )}
          </li>
        ))}
      </ul>
    </details>
  );
}
