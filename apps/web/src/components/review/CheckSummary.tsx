import type { MergeCheckResult } from '@emberline/protocol';
import { useState } from 'react';

const NAMES: Record<MergeCheckResult['id'], string> = {
  build: 'Build, lint and tests',
  secrets: 'Secrets',
  hygiene: 'Code hygiene',
  critic: 'Review by another agent',
  conflicts: 'Conflicts',
};
const WORDS: Record<MergeCheckResult['state'], string> = {
  passed: 'Passed',
  failed: 'Failed',
  off: 'Not checked',
  pending: 'Not run',
};

/** One line for all checks: what failed, else how many passed. */
export function checksLine(checks: readonly MergeCheckResult[]): string {
  const failed = checks.filter((c) => c.state === 'failed');
  if (failed.length > 0)
    return failed.length === 1
      ? `${NAMES[failed[0]!.id]} failed`
      : `${failed.length} of ${checks.length} checks failed`;
  const passed = checks.filter((c) => c.state === 'passed').length;
  return passed === 0 ? 'No checks ran' : `${passed} ${passed === 1 ? 'check' : 'checks'} passed`;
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
            <span className="checks-name">{NAMES[check.id]}</span>
            <span className="checks-state">{WORDS[check.state]}</span>
            {check.summary !== WORDS[check.state] && <span className="muted">{check.summary}</span>}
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
                Ask the agent to fix it
              </button>
            )}
            {check.output &&
              (check.state === 'failed' || check.id === 'hygiene' || check.id === 'critic') && (
                <pre tabIndex={0} aria-label={`${NAMES[check.id]}: details`}>
                  {check.output}
                </pre>
              )}
          </li>
        ))}
      </ul>
    </details>
  );
}
