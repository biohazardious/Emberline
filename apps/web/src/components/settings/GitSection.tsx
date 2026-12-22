import { useForgeAccounts, useSshKeys } from '../../hooks/useSettingsQueries';
import { ForgeAccountsPanel } from '../ForgeAccountsPanel';
import { SectionState } from '../SectionState';
import { SshKeyPanel } from '../SshKeyPanel';
import './settings-panels.css';
import { t } from '../../i18n';

/** What Emberline signs in to git servers with. */
export function GitSection() {
  const accounts = useForgeAccounts();
  const { shared } = useSshKeys();
  return (
    <>
      {accounts.data ? (
        <ForgeAccountsPanel />
      ) : (
        <SectionState
          loading={accounts.loading}
          error={accounts.error}
          onRetry={accounts.refresh}
          loadingText={t('Loading forge accounts…')}
          emptyText={t('No forge accounts yet.')}
          errorPrefix={t('Could not load forge accounts')}
          ariaLabel={t('Git accounts')}
        />
      )}
      {shared.data ? (
        <SshKeyPanel />
      ) : (
        <SectionState
          loading={shared.loading}
          error={shared.error}
          onRetry={shared.refresh}
          loadingText={t('Loading the SSH key…')}
          emptyText={t('No SSH key yet.')}
          errorPrefix={t('Could not load the SSH key')}
          ariaLabel={t('SSH key')}
        />
      )}
    </>
  );
}
