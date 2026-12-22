import type { QuotaPolicy } from '@emberline/protocol';
import { useScheduler } from '../../hooks/liveData';
import { useClaudeUsage } from '../../hooks/useSettingsQueries';
import { QuotaPanel } from '../QuotaPanel';
import { SectionState } from '../SectionState';
import { SettingRow } from '../ui/SettingRow';
import { SettingsGroup } from './fields';
import './settings-panels.css';
import type { SettingsForm } from './useSettingsForm';

const choiceOf = ({ newRuns, inFlight }: QuotaPolicy) => (newRuns === inFlight ? newRuns : 'mixed');

/** What a limit does to the work: one choice for tasks that start and tasks that run. */
function LimitPolicy({ form: { settings, save } }: { form: SettingsForm }) {
  const extra = useClaudeUsage(30_000).data?.extraUsage;
  const choice = choiceOf(settings.quotaPolicy);
  return (
    <SettingsGroup title="When an agent reaches its limit">
      <SettingRow
        label="Its tasks"
        htmlFor="setting-limit-policy"
        summary="Which agent takes over is under Agent per persona."
        control={
          <select
            id="setting-limit-policy"
            className="input"
            value={choice}
            onChange={(e) => {
              const next = e.target.value as QuotaPolicy['newRuns'];
              void save({ quotaPolicy: { newRuns: next, inFlight: next } });
            }}
          >
            <option value="wait">Wait until it resets</option>
            <option value="fallback">Continue on another agent</option>
            {choice === 'mixed' && (
              <option value="mixed" disabled>
                {settings.quotaPolicy.newRuns === 'fallback'
                  ? 'New tasks switch, running ones wait'
                  : 'New tasks wait, running ones switch'}
              </option>
            )}
          </select>
        }
      />
      {extra && (
        <p className="muted settings-group-help">
          Claude extra usage is{' '}
          {extra.enabled
            ? `on: $${extra.usedUsd.toFixed(2)} of $${extra.limitUsd.toFixed(2)} used this month. Claude goes on past its limit until that is used too.`
            : 'off.'}{' '}
          <a href="https://claude.ai/settings/usage" target="_blank" rel="noreferrer">
            Change it on claude.ai
          </a>
        </p>
      )}
    </SettingsGroup>
  );
}

export function QuotaSection({ form }: { form: SettingsForm }) {
  const { scheduler, loading, error, refresh } = useScheduler();
  if (!scheduler) {
    return (
      <SectionState
        loading={loading}
        error={error}
        onRetry={refresh}
        loadingText="Loading the usage limits…"
        emptyText="Usage is not known yet."
        errorPrefix="Could not load the usage limits"
        ariaLabel="Usage limits"
      />
    );
  }
  return (
    <>
      <QuotaPanel />
      <LimitPolicy form={form} />
    </>
  );
}
