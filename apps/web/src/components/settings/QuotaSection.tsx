import type { QuotaPolicy } from '@emberline/protocol';
import { useScheduler } from '../../hooks/liveData';
import { useClaudeUsage } from '../../hooks/useSettingsQueries';
import { QuotaPanel } from '../QuotaPanel';
import { SectionState } from '../SectionState';
import { SettingRow } from '../ui/SettingRow';
import { CostSection } from './CostSection';
import { SettingsGroup } from './fields';
import './settings-panels.css';
import type { SettingsForm } from './useSettingsForm';
import { Select } from '../ui/Select';
import { t, tx } from '../../i18n';

const choiceOf = ({ newRuns, inFlight }: QuotaPolicy) => (newRuns === inFlight ? newRuns : 'mixed');

/** What a limit does to the work: one choice for tasks that start and tasks that run. */
function LimitPolicy({ form: { settings, save } }: { form: SettingsForm }) {
  const extra = useClaudeUsage(30_000).data?.extraUsage;
  const choice = choiceOf(settings.quotaPolicy);
  return (
    <SettingsGroup
      title={t('When an agent reaches its limit')}
      now={
        choice === 'fallback'
          ? t('Its tasks continue on another agent.')
          : choice === 'wait'
            ? t('Its tasks wait until it resets.')
            : settings.quotaPolicy.newRuns === 'fallback'
              ? t('New tasks switch, running ones wait')
              : t('New tasks wait, running ones switch')
      }
    >
      <SettingRow
        label={t('Its tasks')}
        htmlFor="setting-limit-policy"
        summary={t('Which agent takes over is under Agent per persona.')}
        control={
          <Select
            id="setting-limit-policy"
            className="input"
            value={choice}
            onChange={(chosen) => {
              const next = chosen as QuotaPolicy['newRuns'];
              void save({ quotaPolicy: { newRuns: next, inFlight: next } });
            }}
          >
            <option value="wait">{t('Wait until it resets')}</option>
            <option value="fallback">{t('Continue on another agent')}</option>
            {choice === 'mixed' && (
              <option value="mixed" disabled>
                {settings.quotaPolicy.newRuns === 'fallback'
                  ? t('New tasks switch, running ones wait')
                  : t('New tasks wait, running ones switch')}
              </option>
            )}
          </Select>
        }
      />
      {extra && (
        <p className="muted settings-group-help">
          {extra.enabled
            ? tx(
                'Claude extra usage is on: ${usedUsd} of ${limitUsd} used this month. Claude goes on past its limit until that is used too. <a>Change it on claude.ai</a>',
                {
                  usedUsd: extra.usedUsd.toFixed(2),
                  limitUsd: extra.limitUsd.toFixed(2),
                  a: <a href="https://claude.ai/settings/usage" target="_blank" rel="noreferrer" />,
                },
              )
            : tx('Claude extra usage is off. <a>Change it on claude.ai</a>', {
                a: <a href="https://claude.ai/settings/usage" target="_blank" rel="noreferrer" />,
              })}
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
        loadingText={t('Loading the usage limits…')}
        emptyText={t('Usage is not known yet.')}
        errorPrefix={t('Could not load the usage limits')}
        ariaLabel={t('Usage limits')}
      />
    );
  }
  return (
    <>
      <QuotaPanel />
      <CostSection />
      <LimitPolicy form={form} />
    </>
  );
}
