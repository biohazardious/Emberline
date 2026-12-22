import { useUpdatesStatus } from '../../hooks/useSettingsQueries';
import { SectionState } from '../SectionState';
import { UpdatesPanel } from '../UpdatesPanel';
import './settings-panels.css';
import { t } from '../../i18n';

export function UpdatesSection() {
  const query = useUpdatesStatus();
  if (!query.data) {
    return (
      <SectionState
        loading={query.loading}
        error={query.error}
        onRetry={query.refresh}
        loadingText={t('Loading update status…')}
        emptyText={t('No update information available yet.')}
        errorPrefix={t('Could not load update status')}
        ariaLabel={t('Updates')}
      />
    );
  }
  return <UpdatesPanel />;
}
