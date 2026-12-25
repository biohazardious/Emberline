import { type Project, type TestAccount, TEST_ACCOUNTS_MAX } from '@emberline/protocol';
import { type FormEvent, useEffect, useRef, useState } from 'react';
import { useSearch } from 'wouter';
import { api, errorMessage } from '../../api';
import { t } from '../../i18n';
import { firstKept, keep, useKeptForm } from '../../keptDrafts';
import { saySaved } from '../../savedNotice';
import { TEST_ACCOUNTS_VIEW, useTestAccounts } from '../../testAccounts';
import { SettingRow } from '../ui/SettingRow';

function TestAccountForm({
  url,
  keptAs,
  account,
  onSaved,
  onCancel,
}: {
  url: string;
  /** Where what is typed is kept. */
  keptAs: string;
  /** The account being changed; none for a new one. */
  account?: TestAccount;
  onSaved: () => Promise<void>;
  onCancel: () => void;
}) {
  const form = useKeptForm(keptAs, {
    name: account?.name ?? '',
    username: account?.username ?? '',
    note: account?.note ?? '',
  });
  const { name, username, note } = form.values;
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const keepsPassword = account?.hasPassword ?? false;

  const save = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(undefined);
    try {
      await api<TestAccount>(account ? `${url}/${account.id}` : url, account ? 'PATCH' : 'POST', {
        name,
        username,
        note,
        ...(password ? { password } : {}),
      });
      form.forget();
      saySaved();
      await onSaved();
    } catch (err) {
      setError(errorMessage(err));
      setBusy(false);
    }
  };

  return (
    <form className="test-account-form" autoComplete="off" onSubmit={(e) => void save(e)}>
      <label>
        {t('Name')}
        <input
          className="input"
          autoFocus
          required
          maxLength={60}
          placeholder={t('Admin')}
          value={name}
          onChange={(e) => form.set({ name: e.target.value })}
        />
      </label>
      <label>
        {t('Username or email')}
        <input
          className="input"
          required
          maxLength={200}
          autoComplete="off"
          autoCapitalize="none"
          spellCheck={false}
          value={username}
          onChange={(e) => form.set({ username: e.target.value })}
        />
      </label>
      <label>
        {t('Password')}
        <input
          className="input"
          type="password"
          required={!keepsPassword}
          maxLength={200}
          // Keeps the browser from offering, or saving, the person's own password here.
          autoComplete="new-password"
          placeholder={keepsPassword ? t('Leave empty to keep it') : undefined}
          value={password}
          onChange={(e) => setPassword(e.target.value)}
        />
      </label>
      <label>
        {t('Note for the agent (optional)')}
        <input
          className="input"
          maxLength={500}
          placeholder={t('Can approve leave requests')}
          value={note}
          onChange={(e) => form.set({ note: e.target.value })}
        />
      </label>
      <p className="muted small">
        {t('The agent gets this password. Save only a login made for testing, never a real one.')}
      </p>
      {error && (
        <p className="form-error" role="alert">
          {error}
        </p>
      )}
      <div className="test-account-actions">
        <button type="submit" className="btn btn-sm btn-primary" disabled={busy}>
          {busy ? t('Saving…') : t('Save')}
        </button>
        <button
          type="button"
          className="btn btn-sm btn-ghost"
          disabled={busy}
          onClick={() => {
            form.forget();
            onCancel();
          }}
        >
          {t('Cancel')}
        </button>
      </div>
    </form>
  );
}

/** The logins with which an agent signs in to the project's app when it checks it in the browser. */
export function TestAccountsSection({ project }: { project: Project }) {
  const url = `/api/projects/${project.id}/test-accounts`;
  const accounts = useTestAccounts(project.id);
  /** The account being changed, or `new`. */
  const kept = `project/${project.id}/preview/test-account-`;
  const [editing, setEditing] = useState<string | null>(() => firstKept(kept));
  const [deleting, setDeleting] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const section = useRef<HTMLElement>(null);
  const asked = new URLSearchParams(useSearch()).get('view') === TEST_ACCOUNTS_VIEW;
  const list = accounts.data;
  const loaded = list !== undefined;

  // Sent here from a check: at the section, and in the form when there is nothing to look at yet.
  useEffect(() => {
    if (!asked || !loaded) return;
    section.current?.scrollIntoView?.({ block: 'start' });
    if (list.length === 0) setEditing('new');
    // Only on arrival: the list changes while the person works on it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [asked, loaded]);

  const saved = async () => {
    await accounts.refresh();
    setEditing(null);
  };
  const remove = async (id: string) => {
    setBusy(true);
    setError(undefined);
    try {
      await api(`${url}/${id}`, 'DELETE');
      keep(`${kept}${id}`, null);
      await accounts.refresh();
      setDeleting(null);
    } catch (e) {
      setError(errorMessage(e));
    }
    setBusy(false);
  };
  const loadError = accounts.error !== undefined && !list ? errorMessage(accounts.error) : undefined;

  return (
    <section ref={section} className="project-settings-section" aria-labelledby="test-accounts-title">
      <div className="project-settings-section-head">
        <h2 id="test-accounts-title" className="project-settings-section-title">
          {t('Test accounts')}
        </h2>
        {loaded && editing !== 'new' && list.length < TEST_ACCOUNTS_MAX && (
          <button type="button" className="btn btn-sm" onClick={() => setEditing('new')}>
            {t('Add test account')}
          </button>
        )}
      </div>
      <p className="muted small">{t('Agents sign in with these when they check the app.')}</p>
      {editing === 'new' && (
        <TestAccountForm url={url} keptAs={`${kept}new`} onSaved={saved} onCancel={() => setEditing(null)} />
      )}
      {list?.map((account) =>
        editing === account.id ? (
          <TestAccountForm
            key={account.id}
            url={url}
            keptAs={`${kept}${account.id}`}
            account={account}
            onSaved={saved}
            onCancel={() => setEditing(null)}
          />
        ) : (
          <SettingRow
            key={account.id}
            className="test-account-row"
            label={account.name}
            summary={
              account.hasPassword
                ? [account.username, account.note].filter(Boolean).join(' · ')
                : t('Its password was lost with the secrets key. Edit it and enter the password again.')
            }
            control={
              deleting === account.id ? (
                <>
                  <button
                    type="button"
                    className="btn btn-sm danger"
                    disabled={busy}
                    onClick={() => void remove(account.id)}
                  >
                    {t('Yes, delete {name}', { name: account.name })}
                  </button>
                  <button
                    type="button"
                    className="btn btn-sm btn-ghost"
                    disabled={busy}
                    onClick={() => setDeleting(null)}
                  >
                    {t('Cancel')}
                  </button>
                </>
              ) : (
                <>
                  <button
                    type="button"
                    className="btn btn-sm"
                    aria-label={t('Edit the test account {name}', { name: account.name })}
                    onClick={() => setEditing(account.id)}
                  >
                    {t('Edit')}
                  </button>
                  <button
                    type="button"
                    className="btn btn-sm btn-ghost"
                    aria-label={t('Delete the test account {name}', { name: account.name })}
                    onClick={() => setDeleting(account.id)}
                  >
                    {t('Delete')}
                  </button>
                </>
              )
            }
          />
        ),
      )}
      {(loadError ?? error) && (
        <p className="form-error" role="alert">
          {loadError ?? error}
        </p>
      )}
    </section>
  );
}
