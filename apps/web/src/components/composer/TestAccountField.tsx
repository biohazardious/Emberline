import type { TestAccountChoice } from '@emberline/protocol';
import type { MouseEvent } from 'react';
import { Link } from 'wouter';
import { t, tx } from '../../i18n';
import { Select } from '../ui/Select';
import { testAccountOptions, testAccountsPath, useTestAccounts } from '../../testAccounts';

/** Which test account a check of the app signs in with, or the way to save one. */
export function TestAccountField({
  projectId,
  value,
  onChange,
  disabled = false,
  onLeave,
}: {
  projectId: string;
  value: TestAccountChoice;
  onChange: (choice: TestAccountChoice) => void;
  disabled?: boolean;
  /** The person goes to the project's settings. */
  onLeave?: (event: MouseEvent) => void;
}) {
  const accounts = useTestAccounts(projectId).data;
  if (!accounts) return null;
  if (!accounts.some((a) => a.hasPassword))
    return (
      <p className="test-account-none muted small">
        {tx(
          'No test account is saved, so the check stops where the app asks to sign in. <link>Add one</link>',
          {
            link: <Link href={testAccountsPath(projectId)} onClick={onLeave} />,
          },
        )}
      </p>
    );
  const { value: stands, options } = testAccountOptions(accounts, value);
  return (
    <label className="test-account-field">
      <span>{t('Signs in as')}</span>
      <Select className="input" value={stands} disabled={disabled} onChange={(chosen) => onChange(chosen)}>
        {options.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </Select>
    </label>
  );
}
