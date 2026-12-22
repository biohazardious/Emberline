import { useForgeAccounts, useSshKeys } from '../../hooks/useSettingsQueries';
import { ForgeAccountsPanel } from '../ForgeAccountsPanel';
import { SectionState } from '../SectionState';
import { SshKeyPanel } from '../SshKeyPanel';
import './settings-panels.css';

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
          loadingText="Loading forge accounts…"
          emptyText="No forge accounts yet."
          errorPrefix="Could not load forge accounts"
          ariaLabel="Forge accounts"
        />
      )}
      {shared.data ? (
        <SshKeyPanel />
      ) : (
        <SectionState
          loading={shared.loading}
          error={shared.error}
          onRetry={shared.refresh}
          loadingText="Loading the SSH key…"
          emptyText="No SSH key yet."
          errorPrefix="Could not load the SSH key"
          ariaLabel="SSH key"
        />
      )}
    </>
  );
}
