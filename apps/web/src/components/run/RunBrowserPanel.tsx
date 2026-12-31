import type { BrowserCheckResult, BrowserViewportSnapshot, Run, RunBrowser } from '@emberline/protocol';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Globe } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Link } from 'wouter';
import { api } from '../../api';
import { browserStepText, shownPointer } from '../../containerPreview';
import { t } from '../../i18n';
import { projectPath } from '../../projectPaths';
import {
  browserSnapshot,
  type BrowserStateText,
  browserStateText,
  CHECK_OUTCOMES,
  checkSummary,
  notThisRunsPage,
} from '../../runBrowser';
import { testAccountsPath } from '../../testAccounts';
import { timeAgo, useNow } from '../../time';
import './run-browser.css';

const PICTURE_MS = 1_000;

/** The state of the run's browser in one line; the mark has its own shape per tone. */
export function BrowserState({ state }: { state: BrowserStateText }) {
  return (
    <div className={`browser-state browser-state-${state.tone}`}>
      <span className="browser-state-mark" aria-hidden />
      <div>
        <strong role="status">{state.label}</strong>
        <p>{state.detail}</p>
      </div>
    </div>
  );
}

/** The agent's page while it is on it; the last one seen stays, marked as such. */
function Picture({ run, browser }: { run: Run; browser: RunBrowser }) {
  const client = useQueryClient();
  const using = browser.mode === 'using';
  const onPage = using || browser.mode === 'thinking';
  const key = ['run-browser-picture', run.id];
  const { data: snap } = useQuery({
    queryKey: key,
    queryFn: () =>
      browserSnapshot(
        run.projectId,
        `run=1&targetId=${encodeURIComponent(run.id)}`,
        client.getQueryData<BrowserViewportSnapshot>(key),
      ),
    enabled: onPage,
    refetchInterval: onPage ? PICTURE_MS : false,
  });
  const [last, setLast] = useState<BrowserViewportSnapshot>();
  const other = snap ? notThisRunsPage(run.id, snap) : null;
  useEffect(() => {
    if (snap?.imageDataUrl && !other) setLast(snap);
  }, [snap, other]);

  const follow = async () => {
    const next = await api<BrowserViewportSnapshot>(`/api/projects/${run.projectId}/browser-action`, 'POST', {
      action: 'follow_agent',
      targetId: run.id,
    }).catch(() => undefined);
    if (next) client.setQueryData(key, next);
  };

  const live = onPage && !other;
  const pointer = live ? shownPointer(last ?? null) : null;
  return (
    <>
      {last?.imageDataUrl ? (
        <figure className="run-browser-picture" data-live={live}>
          <div className="run-browser-page">
            <img src={last.imageDataUrl} alt={t("The agent's page: {title}", { title: pageName(last) })} />
            {pointer && (
              <svg className="run-browser-pointer" aria-hidden>
                <circle cx={pointer.left} cy={pointer.top} r="11" />
              </svg>
            )}
          </div>
          <figcaption>
            <span className="mono">{last.targetUrl}</span>
            {!live && <span>{t('Last seen {ago}', { ago: timeAgo(last.capturedAt) })}</span>}
          </figcaption>
        </figure>
      ) : (
        using && !other && <p className="run-browser-note">{t('Loading the picture…')}</p>
      )}
      {using && other === 'own_tab' && (
        <p className="run-browser-note">
          {t("The browser shows the project's own tab.")}{' '}
          <button type="button" className="link-btn" onClick={() => void follow()}>
            {t('Follow the agent')}
          </button>
        </p>
      )}
      {using && other === 'other_run' && (
        <p className="run-browser-note">
          {t("Another agent uses the shared browser too, so this run's page can't be told apart now.")}
        </p>
      )}
    </>
  );
}

const pageName = (snap: BrowserViewportSnapshot) => snap.pageTitle || snap.targetUrl || t('New tab');

/** What the agent reported at the end of its check. */
function CheckResult({ result, projectId }: { result: BrowserCheckResult; projectId: string }) {
  return (
    <section className="check-result" data-outcome={result.outcome} aria-label={t('Result of the check')}>
      <h3>{CHECK_OUTCOMES[result.outcome]}</h3>
      {result.summary && <p>{checkSummary(result)}</p>}
      {result.findings.length > 0 && (
        <ul>
          {result.findings.map((finding, i) => (
            <li key={i}>{finding}</li>
          ))}
        </ul>
      )}
      {result.signInNeeded && (
        <p>
          {t('The check could not get past the sign-in.')}{' '}
          <Link href={testAccountsPath(projectId)}>{t('Test accounts')}</Link>
        </p>
      )}
    </section>
  );
}

/** Beside Activity: whether the agent is in the browser, its page, and its steps there. */
export function RunBrowserPanel({ run, browser }: { run: Run; browser: RunBrowser }) {
  const now = useNow(1_000);
  return (
    <aside
      className="run-browser ui-card"
      data-ended={browser.mode === 'finished' ? true : undefined}
      aria-label={t('Browser')}
    >
      <header className="run-browser-head">
        <h2>
          <Globe className="icon" aria-hidden /> {t('Browser')}
        </h2>
        {browser.mode !== 'no_tools' && (
          <Link href={projectPath(run.projectId, 'code', { view: 'browser', target: run.id })}>
            {t('Open the browser')}
          </Link>
        )}
      </header>
      {browser.result && <CheckResult result={browser.result} projectId={run.projectId} />}
      <BrowserState state={browserStateText(run, browser, now)} />
      <Picture run={run} browser={browser} />
      {browser.recent.length > 0 && (
        <ol className="run-browser-steps" aria-label={t('Latest browser steps')}>
          {browser.recent.map((step) => (
            <li key={step.id}>
              <span>{browserStepText(step)}</span>
              <time dateTime={step.timestamp}>{timeAgo(step.timestamp, now)}</time>
            </li>
          ))}
        </ol>
      )}
    </aside>
  );
}
