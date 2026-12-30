import {
  type AgentId,
  type ClaudeUsageTelemetry,
  type ClaudeUsageWindow,
  type FactorySettings,
  LOCAL_MODELS_USAGE,
  type MonthlyCosts,
  PROVIDER_REGISTRY,
  type ProviderTokenTelemetry,
} from '@emberline/protocol';
import { useState } from 'react';
import { Link } from 'wouter';
import { useApi } from '../../hooks/useApi';
import { dateLocale, t } from '../../i18n';
import { costText, dollars } from '../../money';
import { shortResetText } from '../../time';
import { ProviderMark } from '../ProviderMark';
import { formatClaudePlanLabel, formatTokensCompact, QuotaMeterBar } from '../quota/QuotaUsageDetails';
import { settingsPath } from '../settings/sections';
import { HelpHint } from '../ui/HelpHint';
import './usage-card.css';

interface Limits {
  fiveHour: ClaudeUsageWindow | null;
  sevenDay: ClaudeUsageWindow | null;
}

/** What core answers; `antigravityQuota` is there once agy reports its limits (one entry per group of models). */
type Usage = ClaudeUsageTelemetry & { antigravityQuota?: { groups: Limits[] } | null };

export interface AgentUsage {
  id: AgentId;
  name: string;
  tokens: ProviderTokenTelemetry;
  limits: Limits | null;
}

/** Agents whose own logs hold no token counts. */
const SILENT: readonly AgentId[] = ['copilot', 'aider'];

/** The agents with something to show: a figure of the last 7 days, or a limit. */
export function agentUsage(usage: Usage | undefined): AgentUsage[] {
  const tokens = usage?.providerTokens;
  if (!usage || !tokens) return [];
  const all: { id: AgentId; key: string; name: string; limits?: Limits | null }[] = [
    {
      id: 'claude',
      key: 'claude',
      name: usage.authenticated ? formatClaudePlanLabel(usage) : PROVIDER_REGISTRY.claude.shortLabel,
      limits: usage,
    },
    {
      id: 'antigravity',
      key: 'antigravity',
      name: PROVIDER_REGISTRY.antigravity.shortLabel,
      // Its own models lead the list; Settings shows every group.
      limits: usage.antigravityQuota?.groups[0],
    },
    { id: 'codex', key: 'codex', name: PROVIDER_REGISTRY.codex.shortLabel, limits: usage.codexLimits },
    { id: 'opencode', key: LOCAL_MODELS_USAGE, name: t('Your own models') },
  ];
  return all.flatMap(({ id, key, name, limits }) => {
    const own = tokens[key];
    const known = limits?.fiveHour || limits?.sevenDay ? limits : null;
    return own && (known || own.weeklyTokens.totalTokens > 0)
      ? [{ id, name, tokens: own, limits: known }]
      : [];
  });
}

const sum = (agents: readonly AgentUsage[], of: (tokens: ProviderTokenTelemetry) => number) =>
  agents.reduce((total, a) => total + of(a.tokens), 0);
const onDay = (tokens: ProviderTokenTelemetry, date: string) =>
  tokens.days?.find((d) => d.date === date)?.totalTokens ?? 0;
const speedText = (n: number) =>
  t('{n} tokens/s', { n: n.toLocaleString(dateLocale, { maximumFractionDigits: n < 10 ? 1 : 0 }) });
/** A date of core's calendar, read as noon so that no time zone moves it. */
const dayText = (date: string, options: Intl.DateTimeFormatOptions) =>
  new Date(`${date}T12:00:00`).toLocaleDateString(dateLocale, options);

function Figure({ label, value, note }: { label: string; value: string; note?: string }) {
  return (
    <div className="home-usage-figure">
      <dt>{label}</dt>
      <dd>
        <strong>{value}</strong>
        {note && <span className="muted">{note}</span>}
      </dd>
    </div>
  );
}

/** What the month cost on API keys; for someone who only uses plans, what that work was worth. */
function CostFigure({ costs: { paidUsd, planUsd, limitUsd } }: { costs: MonthlyCosts }) {
  if (paidUsd > 0 || limitUsd !== null)
    return (
      <Figure
        label={t('Cost this month')}
        value={costText(paidUsd)}
        note={
          limitUsd === null ? t('estimated') : t('estimated, limit {limit}', { limit: dollars(limitUsd) })
        }
      />
    );
  if (planUsd === 0) return null;
  return <Figure label={t('Worth this month')} value={costText(planUsd)} note={t('covered by your plans')} />;
}

/** One column for each day; the one pointed at, focused or tapped is told in words above them. */
function WeekChart({ agents }: { agents: readonly AgentUsage[] }) {
  const [picked, setPicked] = useState<string>();
  const days = (agents[0]?.tokens.days ?? []).map(({ date }) => {
    const parts = agents
      .map((a) => ({ name: a.name, tokens: onDay(a.tokens, date) }))
      .filter((p) => p.tokens > 0);
    return { date, parts, total: parts.reduce((n, p) => n + p.tokens, 0) };
  });
  if (days.length === 0) return null;
  const most = Math.max(1, ...days.map((d) => d.total));
  const inWords = ({ date, total, parts }: (typeof days)[number]) => {
    const day = dayText(date, { weekday: 'long', day: 'numeric', month: 'long' });
    const tokens = formatTokensCompact(total);
    return parts.length > 1
      ? t('{day}: {tokens} tokens ({parts})', {
          day,
          tokens,
          parts: parts.map((p) => `${p.name} ${formatTokensCompact(p.tokens)}`).join(', '),
        })
      : t('{day}: {tokens} tokens', { day, tokens });
  };
  const shown = days.find((d) => d.date === picked);
  return (
    <div className="home-usage-week" onMouseLeave={() => setPicked(undefined)}>
      <p className="home-usage-week-caption">
        {shown
          ? inWords(shown)
          : t('Last 7 days: {tokens} tokens', {
              tokens: formatTokensCompact(days.reduce((n, d) => n + d.total, 0)),
            })}
      </p>
      <div className="home-usage-week-days">
        {days.map((day, i) => (
          <button
            key={day.date}
            type="button"
            className="home-usage-day"
            aria-label={inWords(day)}
            data-today={i === days.length - 1 || undefined}
            data-picked={day.date === picked || undefined}
            onMouseEnter={() => setPicked(day.date)}
            onFocus={() => setPicked(day.date)}
            onBlur={() => setPicked(undefined)}
            onClick={() => setPicked(day.date)}
          >
            <span className="home-usage-day-track">
              <span
                className="home-usage-day-bar"
                ref={(el) => {
                  if (el) el.style.height = `${(day.total / most) * 100}%`;
                }}
              />
            </span>
            <span className="home-usage-day-name">{dayText(day.date, { weekday: 'short' })}</span>
          </button>
        ))}
      </div>
    </div>
  );
}

function Limit({ label, window, now }: { label: string; window: ClaudeUsageWindow | null; now: number }) {
  if (!window) return null;
  // Once the window has started again, the last report says nothing about the new one.
  const over = window.resetsAt !== null && Date.parse(window.resetsAt) <= now;
  const n = Math.min(100, Math.max(0, Math.round(window.utilizationPercent)));
  return (
    <div className="home-usage-limit">
      <span className="home-usage-limit-head">
        <span>{label}</span>
        <strong>{over ? '–' : t('{n}% used', { n })}</strong>
      </span>
      <QuotaMeterBar percent={over ? 0 : n} className="home-usage-meter" />
      {window.resetsAt && <span className="muted">{shortResetText(window.resetsAt, now)}</span>}
    </div>
  );
}

/** Tokens, speed and limits of every agent at a glance. Nothing until an agent has worked. */
export function UsageCard({ now }: { now: number }) {
  const { data: usage } = useApi<Usage>('/api/factory/claude-usage', 60_000);
  const { data: settings } = useApi<FactorySettings>('/api/factory/settings', false);
  const { data: costs } = useApi<MonthlyCosts>('/api/costs', 60_000);
  const agents = agentUsage(usage);
  if (agents.length === 0) return null;

  const total = sum(agents, (a) => a.dailyTokens.totalTokens);
  const cached = sum(agents, (a) => a.dailyTokens.cacheReadTokens);
  const timed = agents
    .filter((a) => a.tokens.tokensPerSecond)
    .sort((a, b) => b.tokens.dailyTokens.outputTokens - a.tokens.dailyTokens.outputTokens)[0];
  const silent = SILENT.filter((id) => settings?.enabledProviders?.includes(id)).map(
    (id) => PROVIDER_REGISTRY[id].shortLabel,
  );

  return (
    <section className="home-group" aria-labelledby="home-usage">
      <div className="home-usage-head">
        <h2 id="home-usage">{t('Usage')}</h2>
        <HelpHint topic={t('usage')}>
          {t(
            "These numbers come from the agents' own logs, for all projects. Tokens include what an agent reads again from its cache. Speed is how fast the model wrote in the last 24 hours, its wait for the first word included.",
          )}
        </HelpHint>
        <Link to={settingsPath('quota')}>{t('Details')}</Link>
      </div>
      <div className="home-card ui-card home-usage-card">
        <div className="home-usage-top">
          <dl className="home-usage-figures">
            <Figure
              label={t('Last 24 hours')}
              value={formatTokensCompact(total)}
              note={
                total > 0
                  ? t('tokens, {n}% from cache', { n: Math.round((cached / total) * 100) })
                  : t('tokens')
              }
            />
            <Figure
              label={t('Written')}
              value={formatTokensCompact(sum(agents, (a) => a.dailyTokens.outputTokens))}
              note={t('tokens in 24 hours')}
            />
            {timed && (
              <Figure
                label={t('Speed')}
                value={speedText(timed.tokens.tokensPerSecond ?? 0)}
                note={timed.name}
              />
            )}
            {costs && <CostFigure costs={costs} />}
          </dl>
          <WeekChart agents={agents} />
        </div>
        <ul className="home-usage-agents">
          {agents.map(({ id, name, tokens, limits }) => (
            <li key={id}>
              <span className="home-usage-agent">
                <span className="home-usage-agent-name">
                  <ProviderMark id={id} />
                  {name}
                </span>
                <span className="muted">
                  {tokens.dailyTokens.totalTokens === 0
                    ? t('Not used in the last 24 hours')
                    : t('{tokens} tokens in 24 hours', {
                        tokens: formatTokensCompact(tokens.dailyTokens.totalTokens),
                      })}
                  {Boolean(tokens.tokensPerSecond) && `, ${speedText(tokens.tokensPerSecond ?? 0)}`}
                </span>
              </span>
              {limits ? (
                <>
                  <Limit label={t('5 hours')} window={limits.fiveHour} now={now} />
                  <Limit label={t('7 days')} window={limits.sevenDay} now={now} />
                </>
              ) : (
                <span className="home-usage-no-limit muted">
                  {id === 'opencode' ? t('No usage limit') : t('Usage limits not reported')}
                </span>
              )}
            </li>
          ))}
        </ul>
        {silent.length > 0 && (
          <p className="home-usage-silent muted">
            {t('Not counted, because they do not report tokens: {agents}.', { agents: silent.join(', ') })}
          </p>
        )}
      </div>
    </section>
  );
}
