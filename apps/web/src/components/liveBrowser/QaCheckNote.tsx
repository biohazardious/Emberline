import { isBrowserCheck, type Run } from '@emberline/protocol';
import { X } from 'lucide-react';
import { useState } from 'react';
import { Link } from 'wouter';
import { TOLD_MS, useApi } from '../../hooks/useApi';
import { useRuns } from '../../hooks/liveData';
import { t } from '../../i18n';
import { runPath } from '../../projectPaths';
import { browserStateText, CHECK_OUTCOMES, checkSummary, useRunBrowser } from '../../runBrowser';
import { testAccountsPath } from '../../testAccounts';
import { useNow } from '../../time';
import { BrowserState } from '../run/RunBrowserPanel';

const shownKey = (projectId: string) => `emberline:qa-check:${projectId}`;
const hiddenKey = (projectId: string) => `emberline:qa-check-hidden:${projectId}`;

function stored(key: string): string | null {
  try {
    return sessionStorage.getItem(key);
  } catch {
    return null;
  }
}

function store(key: string, value: string | null): void {
  try {
    if (value) sessionStorage.setItem(key, value);
    else sessionStorage.removeItem(key);
  } catch {
    // only the line after a reload is lost
  }
}

const OPEN: ReadonlySet<string> = new Set(['working', 'waiting', 'needs_you']);

/**
 * The check of the app to tell about: the one started here last, kept over a reload, else the newest
 * one still open in the project, wherever it was started. Hiding it is for that run only.
 */
export function useQaCheck(projectId: string) {
  const [shown, setShown] = useState(() => stored(shownKey(projectId)));
  const [hidden, setHidden] = useState(() => stored(hiddenKey(projectId)));
  const { runs } = useRuns();
  const open = runs
    ?.filter((r) => r.projectId === projectId && OPEN.has(r.status.kind) && isBrowserCheck(r))
    .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt))[0]?.id;
  const candidate = shown ?? open ?? null;
  const runId = candidate === hidden ? null : candidate;
  return {
    runId,
    show: (id: string) => {
      store(shownKey(projectId), id);
      setShown(id);
    },
    hide: () => {
      store(shownKey(projectId), null);
      setShown(null);
      store(hiddenKey(projectId), runId);
      setHidden(runId);
    },
  };
}

/** What the check is doing now, in the browser or outside it, with the way to its run. */
export function QaCheckNote({ runId, onHide }: { runId: string; onHide: () => void }) {
  const { runs } = useRuns();
  const listed = runs?.find((r) => r.id === runId);
  // The list is told of every change; only a run that has left it is asked for by itself.
  const older = useApi<Run>(`/api/runs/${runId}`, TOLD_MS, runs !== undefined && !listed).data;
  const run = listed ?? older;
  const browser = useRunBrowser(run).data;
  const now = useNow(1_000);
  if (!run || !browser) return null;
  const state = browserStateText(run, browser, now);
  const label = (text: string) => t('QA check: {state}', { state: text });
  const { result } = browser;
  return (
    <div className="browser-following-row">
      <BrowserState
        state={
          result
            ? {
                tone: result.outcome === 'passed' ? 'done' : 'off',
                label: label(CHECK_OUTCOMES[result.outcome]),
                detail: checkSummary(result),
              }
            : { ...state, label: label(state.label) }
        }
      />
      <div className="actions">
        {result?.signInNeeded && (
          <Link href={testAccountsPath(run.projectId)} className="btn btn-sm">
            {t('Test accounts')}
          </Link>
        )}
        <Link href={runPath(runId)} className="btn btn-sm">
          {t('Open the run')}
        </Link>
        <button
          type="button"
          className="btn btn-sm btn-ghost"
          onClick={onHide}
          aria-label={t('Hide the QA check')}
        >
          <X className="icon" aria-hidden />
        </button>
      </div>
    </div>
  );
}
