import type { RepositoryStatus, UpdateRepositoryBody } from '@emberline/protocol';
import { type FormEvent, useState } from 'react';
import { useKeptForm } from '../keptDrafts';
import { identityText } from '../repository';
import { SettingRow } from './ui/SettingRow';
import { t, tx } from '../i18n';

type Save = (key: string, patch: UpdateRepositoryBody) => void;

/** Project settings → Repository: the project's own commit identity, or the factory's. */
export function CommitIdentityFields({
  projectId,
  s,
  busy,
  onSave,
}: {
  projectId: string;
  s: RepositoryStatus;
  busy: boolean;
  onSave: Save;
}) {
  const shown = s.commitIdentity ?? s.factoryCommitIdentity;
  const form = useKeptForm(`project/${projectId}/repository/identity`, {
    name: shown.name,
    email: shown.email,
  });
  const { name, email } = form.values;
  const [editing, setEditing] = useState(form.dirty);
  const save = (e: FormEvent) => {
    e.preventDefault();
    const identity = { name: name.trim(), email: email.trim() };
    form.set(identity);
    onSave('identity', { commitIdentity: identity });
  };
  return (
    <>
      <SettingRow
        label={t('Commit identity')}
        summary={
          <>
            <span className="mono">{identityText(shown)}</span> (
            {s.commitIdentity ? t('project') : t('factory')})
          </>
        }
        control={
          <button
            type="button"
            className="btn btn-sm btn-ghost"
            aria-expanded={editing}
            aria-label={t('Edit commit identity')}
            onClick={() => {
              form.forget();
              setEditing((v) => !v);
            }}
          >
            {editing ? t('Close') : t('Edit')}
          </button>
        }
      />
      {editing && (
        <div className="repo-inline-editor">
          <p className="muted small">
            {s.commitIdentity
              ? tx('Merges and agent commits use {identityText}.', {
                  identityText: <span className="mono">{identityText(shown)}</span>,
                })
              : tx('Merges and agent commits use {identityText} (factory default from Settings).', {
                  identityText: <span className="mono">{identityText(shown)}</span>,
                })}
          </p>
          <form className="repo-form-constrained" onSubmit={save}>
            <label className="field">
              {t('Name')}
              <input
                className="input"
                value={name}
                maxLength={100}
                autoComplete="off"
                disabled={busy}
                onChange={(e) => form.set({ name: e.target.value })}
              />
            </label>
            <label className="field">
              {t('Email')}
              <input
                className="input mono"
                type="email"
                value={email}
                maxLength={254}
                autoComplete="off"
                disabled={busy}
                onChange={(e) => form.set({ email: e.target.value })}
              />
            </label>
            <div className="repo-actions">
              <button type="submit" className="btn btn-sm" disabled={busy || !name.trim() || !email.trim()}>
                {t('Use for this project')}
              </button>
              {s.commitIdentity && (
                <button
                  type="button"
                  className="btn btn-sm btn-ghost"
                  disabled={busy}
                  onClick={() => {
                    form.forget();
                    onSave('identity', { commitIdentity: null });
                  }}
                >
                  {t("Use the factory's")}
                </button>
              )}
            </div>
          </form>
        </div>
      )}
    </>
  );
}
