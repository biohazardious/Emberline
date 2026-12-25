import { type CustomSdk, type CustomSdkInput, customSdkId } from '@emberline/protocol';
import { Plus } from 'lucide-react';
import { type FormEvent, useState } from 'react';
import { api } from '../../api';
import { useKeptForm } from '../../keptDrafts';
import { t } from '../../i18n';
import { SettingRow } from '../ui/SettingRow';
import { useAct } from './notifications/useAct';

type Draft = Omit<CustomSdk, 'variables'> & { variables: string };

const SDK_FORM = 'settings/sdks/new';

const EMPTY: Draft = { name: '', url: '', sha256: '', programs: 'bin', variables: '' };

const draftOf = (sdk: CustomSdk): Draft => ({
  ...sdk,
  variables: sdk.variables.map(({ name, value }) => `${name}=${value}`).join('\n'),
});

/** One variable a line; core says what is wrong with a line that is none. */
const sdkOf = (draft: Draft): CustomSdkInput => ({
  ...draft,
  variables: draft.variables
    .split('\n')
    .filter((line) => line.trim())
    .map((line) => {
      const [name = '', ...value] = line.split('=');
      return { name, value: value.join('=') };
    }),
});

/** Adds an SDK Emberline does not know: typed in here, or as an agent suggested it. */
export function AddSdk({
  suggested,
  disabled,
  onChanged,
  onInstall,
}: {
  suggested: CustomSdk[];
  disabled: boolean;
  onChanged: () => Promise<void> | void;
  onInstall: (id: string) => Promise<void>;
}) {
  const form = useKeptForm(SDK_FORM, EMPTY);
  const [open, setOpen] = useState(form.dirty);
  const draft = open ? form.values : null;
  const close = () => {
    form.forget();
    setOpen(false);
  };
  const { act, busy, message } = useAct();
  const { set } = form;

  const add = (event: FormEvent, sdk: Draft) => {
    event.preventDefault();
    void act(async () => {
      await api('/api/toolchain/custom-sdks', 'POST', sdkOf(sdk));
      close();
      await onInstall(`custom-${customSdkId(sdk.name)}`);
      return null;
    });
  };
  const dismiss = ({ name }: CustomSdk) =>
    act(async () => {
      await api(`/api/toolchain/suggested-sdks/${customSdkId(name)}`, 'DELETE');
      await onChanged();
      return null;
    });

  return (
    <div className="sdk-add">
      {!draft &&
        suggested.map((sdk) => (
          <SettingRow
            key={sdk.name}
            label={t('Suggested by an agent: {name}', { name: sdk.name })}
            summary={new URL(sdk.url).host}
            control={
              <span className="sdk-row-actions">
                <button
                  type="button"
                  className="btn btn-sm btn-ghost"
                  disabled={busy}
                  onClick={() => void dismiss(sdk)}
                >
                  {t('Dismiss')}
                </button>
                <button
                  type="button"
                  className="btn btn-sm"
                  onClick={() => {
                    set(draftOf(sdk));
                    setOpen(true);
                  }}
                >
                  {t('Check and add')}
                </button>
              </span>
            }
          />
        ))}
      {draft ? (
        <form className="form settings-subform sdk-form" onSubmit={(event) => add(event, draft)}>
          <h3>{t('Add an SDK')}</h3>
          <p className="muted small">
            {t(
              'For a toolchain that comes as a Linux archive. Every agent and check can use its programs, so add only what you trust.',
            )}
          </p>
          <label className="field">
            <span>{t('Name')}</span>
            <input
              className="input"
              required
              maxLength={40}
              placeholder="Arm GCC 14"
              value={draft.name}
              onChange={(e) => set({ name: e.target.value })}
            />
          </label>
          <label className="field">
            <span>{t('Archive address')}</span>
            <input
              className="input mono"
              type="url"
              required
              placeholder="https://"
              value={draft.url}
              onChange={(e) => set({ url: e.target.value })}
            />
            <small className="muted">{t('A .zip or .tar file that downloads without signing in.')}</small>
          </label>
          <label className="field">
            <span>{t('SHA-256 checksum')}</span>
            <input
              className="input mono"
              required
              spellCheck={false}
              value={draft.sha256}
              onChange={(e) => set({ sha256: e.target.value })}
            />
            <small className="muted">
              {t('Copy it from the publisher’s own page. A file that differs is not installed.')}
            </small>
          </label>
          <label className="field">
            <span>{t('Program folder')}</span>
            <input
              className="input mono"
              required
              spellCheck={false}
              value={draft.programs}
              onChange={(e) => set({ programs: e.target.value })}
            />
            <small className="muted">
              {t('Where its programs are in the archive. Write a dot for the top folder.')}
            </small>
          </label>
          <label className="field">
            <span>{t('Variables (optional)')}</span>
            <textarea
              className="input mono"
              rows={2}
              spellCheck={false}
              placeholder="SDK_HOME={folder}"
              value={draft.variables}
              onChange={(e) => set({ variables: e.target.value })}
            />
            <small className="muted">
              {t('One on each line. {folder} stands for where the SDK is unpacked.', { folder: '{folder}' })}
            </small>
          </label>
          <div className="settings-form-actions">
            <button type="button" className="btn btn-sm btn-ghost" onClick={close}>
              {t('Cancel')}
            </button>
            <button type="submit" className="btn btn-sm btn-primary" disabled={busy || disabled}>
              {t('Add and install')}
            </button>
          </div>
        </form>
      ) : (
        <div>
          <button type="button" className="btn btn-sm" onClick={() => setOpen(true)}>
            <Plus className="icon" aria-hidden="true" /> {t('Add an SDK')}
          </button>
        </div>
      )}
      {message}
    </div>
  );
}
