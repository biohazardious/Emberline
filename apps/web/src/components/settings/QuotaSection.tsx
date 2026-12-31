import type { QuotaPolicy } from '@emberline/protocol';
import { Link } from 'wouter';
import { useScheduler } from '../../hooks/liveData';
import { useClaudeUsage } from '../../hooks/useSettingsQueries';
import { QuotaPanel } from '../QuotaPanel';
import { SectionState } from '../SectionState';
import { CostSection } from './CostSection';
import { SettingsGroup } from './fields';
import './settings-panels.css';
import { settingsPath } from './sections';
import type { SettingsForm } from './useSettingsForm';
import { t, tx } from '../../i18n';

const choiceOf = ({ newRuns, inFlight }: QuotaPolicy) => (newRuns === inFlight ? newRuns : 'mixed');

/** What a limit does to the work, as it is chosen under Agent per persona. */
function LimitPolicy({ form: { settings } }: { form: SettingsForm }) {
  const extra = useClaudeUsage(30_000).data?.extraUsage;
  const choice = choiceOf(settings.quotaPolicy);
  return (
    <SettingsGroup title={t('When an agent reaches its limit')}>
      <p className="muted settings-group-help">
        {tx('{now} You change this under <link>Agent per persona</link>.', {
          now:
            choice === 'fallback'
              ? t('Its tasks continue on another agent.')
              : choice === 'wait'
                ? t('Its tasks wait until it resets.')
                : `${
                    settings.quotaPolicy.newRuns === 'fallback'
                      ? t('New tasks switch, running ones wait')
                      : t('New tasks wait, running ones switch')
                  }.`,
          link: <Link href={settingsPath('routing')} />,
        })}
      </p>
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
