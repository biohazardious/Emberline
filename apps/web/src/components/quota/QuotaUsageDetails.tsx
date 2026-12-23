import type {
  AgentId,
  AntigravityQuota,
  ClaudeTokenBucket,
  ClaudeUsageTelemetry,
  ClaudeUsageWindow,
  ProviderRegistryEntry,
} from '@emberline/protocol';
import { Calendar, ChartColumn, Clock, CreditCard, Timer, Zap } from 'lucide-react';
import type { ReactNode } from 'react';
import { formatCountdown } from '../../time';
import { ProviderMark } from '../ProviderMark';
import { Disclosure } from '../ui/Disclosure';
import { dateLocale, language, t, tx } from '../../i18n';

export interface ProviderTelemetryItem {
  providerId: AgentId;
  entry: ProviderRegistryEntry;
  activeCount: number;
  doneCount: number;
  failedCount: number;
  authenticated: boolean;
  authLabel: string;
}

export function formatTokensCompact(n: number): string {
  const short = (value: number, digits: number) =>
    value.toLocaleString(language, {
      minimumFractionDigits: digits,
      maximumFractionDigits: digits,
      useGrouping: false,
    });
  if (n >= 1_000_000_000) return `${short(n / 1_000_000_000, 2)}B`;
  if (n >= 1_000_000) return `${short(n / 1_000_000, 2)}M`;
  if (n >= 1_000) return `${short(n / 1_000, 1)}K`;
  return String(n);
}

export function formatClaudePlanLabel(usage?: ClaudeUsageTelemetry | null): string {
  if (!usage) return 'Claude';
  const sub = (usage.subscriptionType ?? '').toLowerCase();
  const tier = (usage.rateLimitTier ?? '').toLowerCase();
  if (sub === 'max') {
    if (tier.includes('20x')) return 'Claude Max 20x';
    if (tier.includes('5x')) return 'Claude Max 5x';
    return 'Claude Max';
  }
  if (sub === 'pro') return 'Claude Pro';
  if (sub === 'team') return 'Claude Team';
  if (sub) return t('Claude {sub}', { sub: sub.toUpperCase() });
  return 'Claude OAuth';
}

export function quotaTone(pct: number): 'ok' | 'warn' | 'bad' {
  if (pct >= 85) return 'bad';
  if (pct >= 65) return 'warn';
  return 'ok';
}

export const clockShort = (iso: string) =>
  new Date(iso).toLocaleTimeString(dateLocale, { hour: '2-digit', minute: '2-digit' });

export const dateTimeShort = (iso: string) =>
  new Date(iso).toLocaleString(dateLocale, {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });

export function QuotaMeterBar({ percent, className }: { percent: number; className?: string }) {
  const pct = Math.min(100, Math.max(0, Math.round(percent)));
  const tone = quotaTone(pct);
  return (
    <svg
      className={className ?? 'quota-meter-svg'}
      viewBox="0 0 100 8"
      preserveAspectRatio="none"
      aria-hidden="true"
    >
      <rect className={`quota-fill-${tone}`} width={pct} height={8} rx={4} />
    </svg>
  );
}

function LimitGauge({
  icon,
  title,
  percent,
  value,
  remaining,
  resetsAt,
  resetLabel,
  status,
  now,
}: {
  icon: ReactNode;
  title: string;
  percent: number | null;
  value?: string;
  remaining: string;
  resetsAt?: string | null;
  resetLabel?: (iso: string) => string;
  status?: string;
  now: number;
}) {
  const pct = Math.min(100, Math.max(0, percent ?? 0));
  const tone = quotaTone(pct);
  return (
    <div className="quota-gauge">
      <div className="quota-gauge-head">
        <span className="quota-gauge-title">
          {icon} {title}
        </span>
        <strong className={`mono${value ? '' : ` quota-text-${tone}`}`}>
          {value ?? (percent === null ? '—' : `${pct}%`)}
        </strong>
      </div>
      <QuotaMeterBar percent={pct} className="quota-gauge-bar" />
      <div className="quota-gauge-foot muted mono">
        <span>{remaining}</span>
        {resetsAt ? (
          <span>
            {Date.parse(resetsAt) > now
              ? t('Resets in {countdown}', { countdown: formatCountdown(resetsAt, now) })
              : t('Has reset since')}
            {resetLabel ? ` (${resetLabel(resetsAt)})` : ''}
          </span>
        ) : (
          status && <span>{status}</span>
        )}
      </div>
    </div>
  );
}

function TokenBucketCard({
  label,
  sublabel,
  bucket,
}: {
  label: ReactNode;
  sublabel: string;
  bucket: ClaudeTokenBucket;
}) {
  return (
    <div className="quota-bucket-card">
      <div className="quota-bucket-head">
        <span className="quota-bucket-title">{label}</span>
        <span className="muted quota-bucket-sub">
          {t('{sublabel}, {turnCount} turns', { sublabel, turnCount: bucket.turnCount })}
        </span>
      </div>
      <div className="quota-bucket-total">
        <strong>{formatTokensCompact(bucket.totalTokens)}</strong>
        <span className="muted">{t('total tokens')}</span>
      </div>
      <div className="muted quota-bucket-grid">
        <span>{t('In: {tokensCompact}', { tokensCompact: formatTokensCompact(bucket.inputTokens) })}</span>
        <span>{t('Out: {tokensCompact}', { tokensCompact: formatTokensCompact(bucket.outputTokens) })}</span>
        <span>
          {t('Cache read: {tokensCompact}', { tokensCompact: formatTokensCompact(bucket.cacheReadTokens) })}
        </span>
        <span>
          {t('Cache written: {tokensCompact}', {
            tokensCompact: formatTokensCompact(bucket.cacheCreationTokens),
          })}
        </span>
      </div>
    </div>
  );
}

/** Whole percent used, or null when agy did not say. */
export const usedPercent = (w: ClaudeUsageWindow | null | undefined): number | null =>
  w ? Math.min(100, Math.max(0, Math.round(w.utilizationPercent))) : null;

function AntigravityLimits({ quota, now }: { quota: AntigravityQuota | null; now: number }) {
  if (!quota) {
    return (
      <p className="muted quota-details-note">
        {t(
          'Antigravity shows its limits here once you are signed in with agy 1.5.22 or later. Update it under Settings → Agents.',
        )}
      </p>
    );
  }
  return (
    <>
      <p className="muted quota-details-note">
        {t('Antigravity, reported {dateTimeShort}.', { dateTimeShort: dateTimeShort(quota.updatedAt) })}
      </p>
      {quota.groups.map((group) => {
        const five = usedPercent(group.fiveHour);
        const seven = usedPercent(group.sevenDay);
        return (
          <div key={group.name} className="quota-gauges">
            {five !== null && (
              <LimitGauge
                icon={<Timer className="icon" aria-hidden="true" />}
                title={t('{group}, 5 hours', { group: group.name })}
                percent={five}
                remaining={t('{value}% remaining in 5h window', { value: 100 - five })}
                resetsAt={group.fiveHour?.resetsAt ?? null}
                resetLabel={clockShort}
                now={now}
              />
            )}
            {seven !== null && (
              <LimitGauge
                icon={<Calendar className="icon" aria-hidden="true" />}
                title={t('{group}, 7 days', { group: group.name })}
                percent={seven}
                remaining={t('{value}% remaining this week', { value: 100 - seven })}
                resetsAt={group.sevenDay?.resetsAt ?? null}
                resetLabel={dateTimeShort}
                now={now}
              />
            )}
          </div>
        );
      })}
    </>
  );
}

export function QuotaUsageDetails({
  usage,
  fivePct,
  sevenPct,
  providerTelemetry,
  now,
}: {
  usage: ClaudeUsageTelemetry | null;
  fivePct: number;
  sevenPct: number;
  providerTelemetry: readonly ProviderTelemetryItem[];
  now: number;
}) {
  if (!usage && providerTelemetry.length === 0) return null;

  return (
    <Disclosure label={t('Usage details')}>
      <div className="quota-details-stack">
        {usage && (
          <>
            <p className="muted quota-details-note">
              {usage.authenticated
                ? usage.tokenExpiresAt
                  ? usage.limitsUpdatedAt
                    ? t('{claudePlanLabel}, OAuth active (valid {countdown}), reported {dateTimeShort}.', {
                        claudePlanLabel: formatClaudePlanLabel(usage),
                        countdown: formatCountdown(usage.tokenExpiresAt, now),
                        dateTimeShort: dateTimeShort(usage.limitsUpdatedAt),
                      })
                    : t(
                        '{claudePlanLabel}, OAuth active (valid {countdown}), limits appear after the next Claude run.',
                        {
                          claudePlanLabel: formatClaudePlanLabel(usage),
                          countdown: formatCountdown(usage.tokenExpiresAt, now),
                        },
                      )
                  : usage.limitsUpdatedAt
                    ? t('{claudePlanLabel}, OAuth active, reported {dateTimeShort}.', {
                        claudePlanLabel: formatClaudePlanLabel(usage),
                        dateTimeShort: dateTimeShort(usage.limitsUpdatedAt),
                      })
                    : t('{claudePlanLabel}, OAuth active, limits appear after the next Claude run.', {
                        claudePlanLabel: formatClaudePlanLabel(usage),
                      })
                : usage.tokenExpiresAt
                  ? usage.limitsUpdatedAt
                    ? t('{claudePlanLabel}, OAuth inactive (valid {countdown}), reported {dateTimeShort}.', {
                        claudePlanLabel: formatClaudePlanLabel(usage),
                        countdown: formatCountdown(usage.tokenExpiresAt, now),
                        dateTimeShort: dateTimeShort(usage.limitsUpdatedAt),
                      })
                    : t(
                        '{claudePlanLabel}, OAuth inactive (valid {countdown}), limits appear after the next Claude run.',
                        {
                          claudePlanLabel: formatClaudePlanLabel(usage),
                          countdown: formatCountdown(usage.tokenExpiresAt, now),
                        },
                      )
                  : usage.limitsUpdatedAt
                    ? t('{claudePlanLabel}, OAuth inactive, reported {dateTimeShort}.', {
                        claudePlanLabel: formatClaudePlanLabel(usage),
                        dateTimeShort: dateTimeShort(usage.limitsUpdatedAt),
                      })
                    : t('{claudePlanLabel}, OAuth inactive, limits appear after the next Claude run.', {
                        claudePlanLabel: formatClaudePlanLabel(usage),
                      })}
            </p>
            <div className="quota-gauges">
              <LimitGauge
                icon={<Timer className="icon" aria-hidden="true" />}
                title={t('5-hour session limit')}
                percent={usage.fiveHour ? fivePct : null}
                remaining={t('{value}% remaining in 5h window', { value: 100 - fivePct })}
                resetsAt={usage.fiveHour?.resetsAt ?? null}
                resetLabel={clockShort}
                now={now}
              />
              <LimitGauge
                icon={<Calendar className="icon" aria-hidden="true" />}
                title={t('7-day weekly limit')}
                percent={usage.sevenDay ? sevenPct : null}
                remaining={t('{value}% remaining this week', { value: 100 - sevenPct })}
                resetsAt={usage.sevenDay?.resetsAt ?? null}
                resetLabel={dateTimeShort}
                now={now}
              />
              {usage.extraUsage &&
                (usage.extraUsage.enabled ||
                  usage.extraUsage.limitUsd > 0 ||
                  usage.extraUsage.usedUsd > 0) && (
                  <LimitGauge
                    icon={<CreditCard className="icon" aria-hidden="true" />}
                    title={t('Extra usage credits')}
                    percent={Math.round(usage.extraUsage.utilizationPercent ?? 0)}
                    value={`$${usage.extraUsage.usedUsd.toFixed(2)}${usage.extraUsage.limitUsd > 0 ? ` / $${usage.extraUsage.limitUsd.toFixed(2)}` : ''}`}
                    remaining={t('Monthly overflow ({utilizationPercent}%)', {
                      utilizationPercent: Math.round(usage.extraUsage.utilizationPercent ?? 0),
                    })}
                    status={
                      usage.extraUsage.enabled
                        ? t('Active')
                        : usage.extraUsage.disabledReason
                          ? t('Paused ({disabledReason})', {
                              disabledReason: usage.extraUsage.disabledReason,
                            })
                          : t('Disabled')
                    }
                    now={now}
                  />
                )}
            </div>

            <div className="quota-gauges">
              <TokenBucketCard
                label={
                  <>
                    <Zap className="icon" aria-hidden="true" /> {t('Hourly token usage')}
                  </>
                }
                sublabel={t('Last hour')}
                bucket={usage.hourlyTokens}
              />
              <TokenBucketCard
                label={
                  <>
                    <Clock className="icon" aria-hidden="true" /> {t('Daily token usage')}
                  </>
                }
                sublabel={t('Last 24 hours')}
                bucket={usage.dailyTokens}
              />
              <TokenBucketCard
                label={
                  <>
                    <ChartColumn className="icon" aria-hidden="true" /> {t('Weekly token usage')}
                  </>
                }
                sublabel={t('Last 7 days')}
                bucket={usage.weeklyTokens}
              />
            </div>

            {providerTelemetry.some((p) => p.providerId === 'antigravity') && (
              <AntigravityLimits quota={usage.antigravityQuota ?? null} now={now} />
            )}
          </>
        )}

        {providerTelemetry.length > 0 && (
          <div className="quota-buckets-grid">
            {providerTelemetry.map((p) => (
              <div key={p.providerId} className="quota-bucket-card">
                <div className="quota-bucket-head">
                  <span className="quota-bucket-title">
                    <ProviderMark id={p.entry.id} />
                    {p.entry.shortLabel}
                  </span>
                  <span className={`badge ${p.authenticated ? 'quota-state-ok' : 'quota-state-paused'}`}>
                    {p.authenticated ? t('Ready') : t('Unconfigured')}
                  </span>
                </div>
                <span className="muted quota-bucket-sub">{p.authLabel}</span>
                {p.providerId === 'antigravity' && usage?.providerTokens?.antigravity && (
                  <span className="muted quota-bucket-sub">
                    {t('Tokens: {day} in 24 hours, {week} in 7 days', {
                      day: formatTokensCompact(usage.providerTokens.antigravity.dailyTokens.totalTokens),
                      week: formatTokensCompact(usage.providerTokens.antigravity.weeklyTokens.totalTokens),
                    })}
                  </span>
                )}
                <div className="muted quota-provider-counts">
                  <span>
                    {tx('Active: {activeCount}', { activeCount: <strong>{p.activeCount}</strong> })}
                  </span>
                  <span>{tx('Done: {doneCount}', { doneCount: <strong>{p.doneCount}</strong> })}</span>
                  <span>
                    {tx('Failed: {failedCount}', { failedCount: <strong>{p.failedCount}</strong> })}
                  </span>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </Disclosure>
  );
}
