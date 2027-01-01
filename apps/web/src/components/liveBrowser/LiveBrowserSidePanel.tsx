import type { BrowserAgentAction, BrowserConsoleEntry } from '@emberline/protocol';
import { Bot, Monitor, Wrench, X } from 'lucide-react';
import { browserStepText } from '../../containerPreview';
import { PersonaBadge } from '../PersonaBadge';
import { TabList } from '../ui/RadioGroup';
import { dateLocale, t } from '../../i18n';

export interface LiveBrowserSidePanelProps {
  sideTab: 'activity' | 'console';
  onChangeSideTab: (tab: 'activity' | 'console') => void;
  onClosePanel: () => void;
  agentActions: BrowserAgentAction[];
  consoleLogs: BrowserConsoleEntry[];
  errorCount: number;
  onOpenTerminal: (runId: string) => void;
  onFixConsoleError: (entry: BrowserConsoleEntry) => void;
}

export function LiveBrowserSidePanel({
  sideTab,
  onChangeSideTab,
  onClosePanel,
  agentActions,
  consoleLogs,
  errorCount,
  onOpenTerminal,
  onFixConsoleError,
}: LiveBrowserSidePanelProps) {
  return (
    <div className="live-browser-side-panel">
      <div className="live-browser-side-header">
        <TabList className="live-browser-side-tabs" aria-label={t('Browser inspector')}>
          <button
            type="button"
            role="tab"
            aria-selected={sideTab === 'activity'}
            className="live-browser-side-tab"
            onClick={() => onChangeSideTab('activity')}
          >
            <Bot className="icon" aria-hidden /> {t('Activity ({count})', { count: agentActions.length })}
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={sideTab === 'console'}
            className="live-browser-side-tab"
            onClick={() => onChangeSideTab('console')}
          >
            <Monitor className="icon" aria-hidden /> {t('Console ({count})', { count: consoleLogs.length })}
            {errorCount > 0 && (
              <span className="badge live-browser-side-err-badge">
                {t('{errorCount} err', { errorCount })}
              </span>
            )}
          </button>
        </TabList>
        <button
          type="button"
          className="btn btn-sm btn-ghost"
          onClick={onClosePanel}
          aria-label={t('Hide panel')}
        >
          <X className="icon" aria-hidden />
        </button>
      </div>

      <div className="live-browser-side-body">
        {sideTab === 'activity' ? (
          agentActions.length === 0 ? (
            <div className="muted small">
              {t('No steps yet. Open More and choose Start playtest or Run QA check to watch one here.')}
            </div>
          ) : (
            agentActions.map((act) => (
              <div key={act.id} className="live-browser-log-card">
                <div className="live-browser-log-head">
                  <div className="live-browser-log-title">
                    <PersonaBadge persona={act.persona} />
                    <span className="live-browser-step">{browserStepText(act)}</span>
                  </div>
                  {act.runId !== 'live-browser' && act.runId !== 'playwright-script' && (
                    <button
                      type="button"
                      className="btn btn-sm btn-ghost"
                      onClick={() => onOpenTerminal(act.runId)}
                    >
                      {t('Open terminal')}
                    </button>
                  )}
                </div>
                <div className="mono muted live-browser-log-meta">
                  {new Date(act.timestamp).toLocaleTimeString(dateLocale)},{' '}
                  {act.runId === 'live-browser' ? t('Live browser') : (act.runTitle ?? act.runId.slice(0, 8))}
                </div>
              </div>
            ))
          )
        ) : consoleLogs.length === 0 ? (
          <div className="muted small">{t('No console output captured yet from the active tab.')}</div>
        ) : (
          consoleLogs.map((entry, idx) => {
            const isErr = entry.level === 'error';
            const isWarn = entry.level === 'warn';
            const cardClass = isErr
              ? 'live-browser-log-card live-browser-log-card-err'
              : isWarn
                ? 'live-browser-log-card live-browser-log-card-warn'
                : 'live-browser-log-card';
            const levelClass = isErr
              ? 'live-browser-level-err'
              : isWarn
                ? 'live-browser-level-warn'
                : 'live-browser-level-info';

            return (
              <div key={`${entry.timestamp}-${idx}`} className={cardClass}>
                <div className="live-browser-log-head">
                  <span className={`mono ${levelClass}`}>
                    [{entry.level.toUpperCase()}] {new Date(entry.timestamp).toLocaleTimeString(dateLocale)}
                  </span>
                  {isErr && (
                    <button type="button" className="btn btn-sm" onClick={() => onFixConsoleError(entry)}>
                      <Wrench className="icon" aria-hidden /> {t('Fix error')}
                    </button>
                  )}
                </div>
                <div className="mono live-browser-log-text">{entry.text}</div>
              </div>
            );
          })
        )}
      </div>
    </div>
  );
}
