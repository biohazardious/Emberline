import {
  type AgentId,
  type ClaudeUsageTelemetry,
  type ClaudeUsageWindow,
  type FactorySettings,
  MAX_CONCURRENCY,
  PROVIDER_REGISTRY,
  type QuotaWindow,
  type SchedulerState,
} from '@emberline/protocol';
import { RotateCw } from 'lucide-react';
import { useMemo, useState } from 'react';
import { Link } from 'wouter';
import { api, errorMessage } from '../api';
import { useRuns, useScheduler } from '../hooks/liveData';
import { TOLD_MS, useApi } from '../hooks/useApi';
import { formatCountdown, resetText, useNow } from '../time';
import { ProviderMark } from './ProviderMark';
import { laneLabel, QuotaLanes } from './QuotaLanes';
import {
  clockShort,
  formatClaudePlanLabel,
  formatTokensCompact,
  type ProviderTelemetryItem,
  QuotaMeterBar,
  QuotaUsageDetails,
  usedPercent,
} from './quota/QuotaUsageDetails';
import './settings/settings-panels.css';
import { HelpHint } from './ui/HelpHint';
import { Select } from './ui/Select';
import { settingsPath } from './settings/sections';
import { t, tServer, tx } from '../i18n';

export { formatClaudePlanLabel, formatTokensCompact };

function LaneMeter({
  fiveHour,
  sevenDay,
  now,
}: {
  fiveHour: ClaudeUsageWindow | null;
  sevenDay: ClaudeUsageWindow | null;
  now: number;
}) {
  const fivePct = usedPercent(fiveHour) ?? 0;
  const sevenPct = usedPercent(sevenDay) ?? 0;
  return (
    <span className="quota-lane-meter">
      <QuotaMeterBar percent={fivePct} />
      <span>
        {fiveHour
          ? fiveHour.resetsAt
            ? t('5 hours {fivePct}%, {resetText}', { fivePct, resetText: resetText(fiveHour.resetsAt, now) })
            : t('5 hours {fivePct}%', { fivePct })
          : t('5 hours —')}
      </span>
      <span className="muted">
        {sevenDay
          ? sevenDay.resetsAt
            ? t('7 days {sevenPct}%, {resetText}', {
                sevenPct,
                resetText: resetText(sevenDay.resetsAt, now),
              })
            : t('7 days {sevenPct}%', { sevenPct })
          : t('7 days —')}
      </span>
    </span>
  );
}

export function QuotaPanel({ compact = false }: { compact?: boolean }) {
  const { scheduler, setScheduler } = useScheduler();
  const { runs } = useRuns();
  const usagePoll = useApi<ClaudeUsageTelemetry>('/api/factory/claude-usage', 30_000);
  const settingsPoll = useApi<FactorySettings>('/api/factory/settings', TOLD_MS);
  const [manualUsage, setManualUsage] = useState<ClaudeUsageTelemetry | null>(null);
  const [refreshingUsage, setRefreshingUsage] = useState(false);
  const now = useNow(1_000);
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);

  const usage = manualUsage ?? usagePoll.data ?? null;

  const providerTelemetry = useMemo((): ProviderTelemetryItem[] => {
    const enabled: AgentId[] = settingsPoll.data?.enabledProviders?.length
      ? settingsPoll.data.enabledProviders
      : ['claude'];
    const authMap = settingsPoll.data?.providerAuth;
    // OpenCode has no subscription: it works on servers of your own.
    const metered = enabled.filter((id) => id !== 'opencode');
    return metered.map((providerId) => {
      const entry = PROVIDER_REGISTRY[providerId];
      const providerRuns = (runs ?? []).filter((r) => r.agent === providerId);
      const activeCount = providerRuns.filter(
        (r) => !r.endedAt && r.state !== 'done' && r.state !== 'failed',
      ).length;
      const doneCount = providerRuns.filter((r) => r.state === 'done').length;
      const failedCount = providerRuns.filter((r) => r.state === 'failed').length;
      const auth = authMap?.[providerId];
      return {
        providerId,
        entry,
        activeCount,
        doneCount,
        failedCount,
        authenticated:
          auth?.authenticated ?? (providerId === 'claude' ? Boolean(usage?.authenticated) : true),
        authLabel:
          auth?.label ??
          (providerId === 'claude'
            ? formatClaudePlanLabel(usage)
            : t('{shortLabel} Ready', { shortLabel: entry.shortLabel })),
      };
    });
  }, [settingsPoll.data, runs, usage]);

  if (!scheduler) return null;
  // The cost limit closes several lanes at once; it is told once.
  const windows = scheduler.windows.filter((w) => w.resetSource !== 'cost_limit');
  const atCostLimit = windows.length < scheduler.windows.length;
  const window = windows.length > 0 ? windows[0] : undefined;

  const call = async (fn: () => Promise<SchedulerState>) => {
    setBusy(true);
    setError(undefined);
    try {
      setScheduler(await fn());
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  const handleRefreshUsage = async () => {
    setRefreshingUsage(true);
    try {
      const fresh = await api<ClaudeUsageTelemetry>('/api/factory/claude-usage?refresh=1');
      setManualUsage(fresh);
      await settingsPoll.refresh();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setRefreshingUsage(false);
    }
  };

  const resumeWindow = (w: QuotaWindow) =>
    call(() =>
      api<SchedulerState>('/api/scheduler/resume', 'POST', {
        agent: w.agent,
        credential: w.credential,
        pool: w.pool,
      }),
    );

  const fivePct = Math.min(100, Math.max(0, Math.round(usage?.fiveHour?.utilizationPercent ?? 0)));
  const sevenPct = Math.min(100, Math.max(0, Math.round(usage?.sevenDay?.utilizationPercent ?? 0)));

  if (compact) {
    if (!window && !atCostLimit) return null;
    return (
      <section id="quota-panel" className="quota quota-paused quota-compact" aria-label={t('Usage limits')}>
        <div className="quota-main">
          <span className="quota-orb" aria-hidden="true" />
          <div className="quota-text">
            {atCostLimit && (
              <span>
                <strong>{t('Monthly cost limit reached')}</strong>{' '}
                {tx('Work on API keys waits. <a>Change the limit</a>', {
                  a: <Link href={settingsPath('quota')} />,
                })}
              </span>
            )}
            {window && <strong>{t('Usage limit reached')}</strong>}
            <QuotaLanes windows={windows} compact />
          </div>
        </div>

        <div className="quota-side">
          <span className="quota-stat">
            {t('{rateLimited} at a limit, {queued} waiting', {
              rateLimited: scheduler.rateLimited,
              queued: scheduler.queued,
            })}
          </span>
        </div>
        {error && <p className="form-error quota-error">{error}</p>}
      </section>
    );
  }

  const coveredWindowIds = new Set<string>();
  const lanes = providerTelemetry.map((p) => {
    const matching = windows.find((w) => w.agent === p.providerId);
    if (matching) coveredWindowIds.add(matching.id);
    // Antigravity's own models lead its list of groups; the details show every group.
    const windowsOf =
      p.providerId === 'claude'
        ? usage
        : p.providerId === 'antigravity'
          ? usage?.antigravityQuota?.groups[0]
          : undefined;
    const meter =
      windowsOf?.fiveHour || windowsOf?.sevenDay
        ? { fiveHour: windowsOf.fiveHour, sevenDay: windowsOf.sevenDay }
        : null;
    const isKnownAvailable =
      !matching &&
      (p.providerId === 'claude'
        ? Boolean(usage?.authenticated || meter)
        : p.providerId === 'antigravity'
          ? Boolean(meter)
          : p.authenticated);
    const stateKind: 'paused' | 'ok' | 'unknown' = matching ? 'paused' : isKnownAvailable ? 'ok' : 'unknown';
    const stateText = matching
      ? t('Paused until {clockShort}', { clockShort: clockShort(matching.resetsAt ?? matching.resumeAt) })
      : stateKind === 'ok'
        ? t('Available')
        : t('Unknown');
    return {
      provider: p,
      window: matching ?? null,
      meter,
      stateKind,
      stateText,
    };
  });
  const extraWindows = windows.filter((w) => !coveredWindowIds.has(w.id));

  return (
    <section
      id="quota-panel"
      className={`quota quota-panel settings-panel ${window ? 'quota-paused' : 'quota-ok'}`}
      aria-label={t('Usage limits')}
    >
      <header className="settings-panel-head">
        <div className="settings-panel-title-group">
          <div className="settings-panel-heading-row">
            <span className="quota-orb" aria-hidden="true" />
            <h2 id="quota-title" className="settings-own-title">
              {t('Usage limits')}
            </h2>
            <HelpHint topic={t('usage limits')}>
              {t(
                'An agent that reaches the limit of its subscription waits until it resets and then goes on by itself. Tasks at the same time counts all projects; tasks on your own model servers come on top.',
              )}
            </HelpHint>
          </div>
          <p className="muted">
            {scheduler.queued > 0
              ? scheduler.rateLimited > 0
                ? t(
                    '{busy} of {maxConcurrentRuns} places taken, {queued} waiting, {rateLimited} at a limit.',
                    {
                      busy: scheduler.busy,
                      maxConcurrentRuns: scheduler.maxConcurrentRuns,
                      queued: scheduler.queued,
                      rateLimited: scheduler.rateLimited,
                    },
                  )
                : t('{busy} of {maxConcurrentRuns} places taken, {queued} waiting.', {
                    busy: scheduler.busy,
                    maxConcurrentRuns: scheduler.maxConcurrentRuns,
                    queued: scheduler.queued,
                  })
              : scheduler.rateLimited > 0
                ? t('{busy} of {maxConcurrentRuns} places taken, {rateLimited} at a limit.', {
                    busy: scheduler.busy,
                    maxConcurrentRuns: scheduler.maxConcurrentRuns,
                    rateLimited: scheduler.rateLimited,
                  })
                : t('{busy} of {maxConcurrentRuns} places taken.', {
                    busy: scheduler.busy,
                    maxConcurrentRuns: scheduler.maxConcurrentRuns,
                  })}
          </p>
        </div>

        <div className="quota-side">
          <label className="quota-slots">
            {t('Tasks at the same time')}
            <Select
              className="input"
              value={scheduler.maxConcurrentRuns}
              disabled={busy}
              onChange={(chosen) =>
                void call(() =>
                  api<SchedulerState>('/api/scheduler', 'PATCH', {
                    maxConcurrentRuns: Number(chosen),
                  }),
                )
              }
            >
              {Array.from({ length: MAX_CONCURRENCY }, (_, i) => i + 1).map((n) => (
                <option key={n} value={n}>
                  {n}
                </option>
              ))}
            </Select>
          </label>
          <button
            type="button"
            className="btn btn-sm btn-ghost"
            disabled={refreshingUsage}
            onClick={() => void handleRefreshUsage()}
          >
            <RotateCw className="icon" aria-hidden="true" />
            {refreshingUsage ? t('Refreshing…') : t('Refresh usage')}
          </button>
        </div>
      </header>

      <ul className="quota-lane-list" aria-label={t('Agents')}>
        {lanes.map(({ provider: p, window: laneWindow, meter, stateKind, stateText }) => (
          <li key={p.providerId} className="quota-lane-row">
            <div className="quota-lane-identity">
              <ProviderMark id={p.entry.id} />
              <span>{p.providerId === 'claude' ? formatClaudePlanLabel(usage) : p.entry.shortLabel}</span>
            </div>

            <div className="quota-lane-metrics">
              <span className={`badge quota-state-${stateKind}`}>{stateText}</span>

              {meter && <LaneMeter {...meter} now={now} />}

              {!meter && laneWindow && (
                <span className="muted">
                  {t('Resets in {countdown}', { countdown: formatCountdown(laneWindow.resumeAt, now) })}
                </span>
              )}

              {laneWindow?.message && (
                <span className="quota-lane-message muted small">{tServer(laneWindow.message)}</span>
              )}
            </div>

            {laneWindow && (
              <div className="quota-lane-actions">
                <button
                  type="button"
                  className="btn btn-sm btn-ghost"
                  aria-label={t('Resume {laneLabel} now', { laneLabel: laneLabel(laneWindow) })}
                  disabled={busy}
                  onClick={() => void resumeWindow(laneWindow)}
                >
                  {t('Resume now')}
                </button>
              </div>
            )}
          </li>
        ))}
      </ul>

      {extraWindows.length > 0 && <QuotaLanes windows={extraWindows} />}

      <QuotaUsageDetails
        usage={usage}
        fivePct={fivePct}
        sevenPct={sevenPct}
        providerTelemetry={providerTelemetry}
        now={now}
      />

      {error && (
        <p className="form-error quota-error" role="alert">
          {error}
        </p>
      )}
    </section>
  );
}
