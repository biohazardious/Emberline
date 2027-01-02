import type { Project, ProjectUsageResponse } from '@emberline/protocol';
import { useApi } from '../hooks/useApi';
import { formatTokensCompact } from './QuotaPanel';
import { SectionState } from './SectionState';
import { HelpHint } from './ui/HelpHint';
import '../pages/dashboard-ux.css';
import { t } from '../i18n';
import { dayText } from '../time';

const formatDuration = (sec: number) =>
  sec >= 3600 ? `${(sec / 3600).toFixed(1)}h` : sec >= 60 ? `${Math.round(sec / 60)}m` : `${sec}s`;

/**
 * Per-project usage over the last 7 days and the factory guardrails (daily run budget, ticket
 * depth). Token counts come from agent transcripts when available; otherwise they are estimates
 * and marked as such. The cost has a section of its own (ProjectCostSection).
 */
export function BudgetPanel({ project }: { project: Project }) {
  const usage = useApi<ProjectUsageResponse>(`/api/projects/${project.id}/usage?days=7`, 30_000);
  const data = usage.data;
  if (!data && usage.error)
    return (
      <SectionState
        error={usage.error}
        onRetry={usage.refresh}
        errorPrefix={t('Could not load the usage and budget')}
      />
    );
  if (!data || !Array.isArray(data.days)) return null;
  const totals = data.days.reduce(
    (acc, d) => ({
      runs: acc.runs + d.runs,
      tokens: acc.tokens + d.inputTokens + d.outputTokens,
      duration: acc.duration + d.durationSec,
      estimated: acc.estimated + d.estimatedRuns,
    }),
    { runs: 0, tokens: 0, duration: 0, estimated: 0 },
  );
  const maxTokens = Math.max(1, ...data.days.map((d) => d.inputTokens + d.outputTokens));
  const budget = data.maxAutoRunsPerProjectPerDay;

  return (
    <section className="panel" aria-labelledby="budget-title">
      <header className="panel-head">
        <div>
          <div className="budget-heading-row">
            <h2 id="budget-title">{t('Usage and budget')}</h2>
            <HelpHint topic={t('usage and budget')}>
              {t(
                'Shows 7-day token and run totals for {name}, runs started in the last 24 hours against the daily budget of automatic starts, and the maximum depth of agent-created tickets configured in Settings.',
                { name: project.name },
              )}
            </HelpHint>
          </div>
          <p className="muted budget-summary">
            {totals.estimated > 0
              ? t('7d: {runs} runs, {tokensCompact} tokens, {duration} ({estimated} est.).', {
                  runs: totals.runs,
                  tokensCompact: formatTokensCompact(totals.tokens),
                  duration: formatDuration(totals.duration),
                  estimated: totals.estimated,
                })
              : t('7d: {runs} runs, {tokensCompact} tokens, {duration}.', {
                  runs: totals.runs,
                  tokensCompact: formatTokensCompact(totals.tokens),
                  duration: formatDuration(totals.duration),
                })}
          </p>
        </div>
        <div className="actions">
          <span className={`badge mono${data.budgetExhausted ? ' badge-warn' : ''}`}>
            {data.runsLast24h}/{budget === 0 ? '∞' : budget} (24h)
          </span>
          <span className="badge badge-soft mono">
            {t('depth ≤{maxTicketDepth}', { maxTicketDepth: data.maxTicketDepth })}
          </span>
        </div>
      </header>
      {data.budgetExhausted && (
        <p className="banner banner-warn" role="status">
          {t(
            'Daily run budget reached: automatic starts are paused for this project until older runs leave the 24-hour window. Manual starts still work; raise the limit under Automatic work if this is intended.',
          )}
        </p>
      )}
      <p className="muted small usage-bars-about" id="usage-bars-about">
        {t('Tokens used and runs started on each day. The bar shows the tokens.')}
      </p>
      <div className="usage-bars" role="list" aria-labelledby="usage-bars-about">
        {data.days.map((d) => {
          const tokens = d.inputTokens + d.outputTokens;
          const pct = Math.round((tokens / maxTokens) * 100);
          return (
            <div key={d.date} className="usage-day" role="listitem">
              <div className="usage-bar-track" aria-hidden>
                <div
                  className="usage-bar"
                  ref={(el) => {
                    if (el) el.style.setProperty('--share', `${pct}%`);
                  }}
                />
              </div>
              <span className="usage-day-label">{dayText(d.date, { day: 'numeric', month: 'short' })}</span>
              <span className="usage-day-label">{t('{n} tokens', { n: formatTokensCompact(tokens) })}</span>
              <span className="usage-day-label muted">
                {d.runs === 1 ? t('1 run') : t('{n} runs', { n: d.runs })}
              </span>
            </div>
          );
        })}
      </div>
    </section>
  );
}
