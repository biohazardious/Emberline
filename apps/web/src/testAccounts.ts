/** The test logins of a project's app: where they are kept, and which one a check signs in with. */
import {
  ALL_TEST_ACCOUNTS,
  NO_TEST_ACCOUNT,
  type TestAccount,
  type TestAccountChoice,
} from '@emberline/protocol';
import { type ApiQuery, useApi } from './hooks/useApi';
import { t } from './i18n';
import { projectPath } from './projectPaths';

/** The `view` of Project settings that opens on the test accounts. */
export const TEST_ACCOUNTS_VIEW = 'test-accounts';

export const testAccountsPath = (projectId: string): string =>
  projectPath(projectId, 'settings', { tab: 'preview', view: TEST_ACCOUNTS_VIEW });

export const useTestAccounts = (projectId: string): ApiQuery<TestAccount[]> =>
  useApi<TestAccount[]>(`/api/projects/${projectId}/test-accounts`, 15_000);

/** The choices for a check, and the one that stands: the first account until a person picks. */
export function testAccountOptions(
  accounts: readonly TestAccount[],
  chosen: TestAccountChoice,
): { value: string; options: { value: string; label: string }[] } {
  const usable = accounts.filter((a) => a.hasPassword);
  const options = [
    ...usable.map((a) => ({ value: a.id, label: a.name })),
    ...(usable.length > 1 ? [{ value: ALL_TEST_ACCOUNTS, label: t('Each account in turn') }] : []),
    { value: NO_TEST_ACCOUNT, label: t('No account') },
  ];
  const stands = options.some((o) => o.value === chosen);
  return { value: stands ? chosen! : options[0]!.value, options };
}
