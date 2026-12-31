import type { FirstVersion as FirstVersionView } from '@emberline/protocol';
import { useState } from 'react';
import { api, errorMessage } from '../../api';
import { formatBytes } from '../../buildOutputs';
import { useApi } from '../../hooks/useApi';
import { t } from '../../i18n';
import { Disclosure } from '../ui/Disclosure';

function Names({ names, total = names.length }: { names: readonly string[]; total?: number }) {
  return (
    <ul className="first-version-files mono small">
      {names.map((name) => (
        <li key={name}>{name}</li>
      ))}
      {total > names.length && <li>{t('and {count} more', { count: total - names.length })}</li>}
    </ul>
  );
}

/** Starts version history in a chosen folder that has none, after showing what goes in. */
export function FirstVersion({ folder, onSaved }: { folder: string; onSaved: () => void }) {
  const url = `/api/workspaces/folders/${encodeURIComponent(folder)}/first-version`;
  const { data, error, refresh } = useApi<FirstVersionView>(url);
  const [saving, setSaving] = useState(false);
  const [failed, setFailed] = useState<string | null>(null);

  const save = async () => {
    if (!data) return;
    setSaving(true);
    setFailed(null);
    try {
      await api(url, 'POST', { seen: data.seen });
      onSaved();
    } catch (e) {
      setFailed(errorMessage(e));
      void refresh();
    }
    setSaving(false);
  };

  const size = { n: data?.fileCount ?? 0, size: formatBytes(data?.bytes ?? 0) };
  const out = { n: data?.leftOut.length ?? 0 };
  return (
    <section className="first-version" aria-label={t('Version history')}>
      <p>
        {t(
          'This folder has no version history (Git) yet. Emberline needs one, so that every change can be looked at and undone. Your files stay as they are.',
        )}
      </p>
      {!data && error === undefined && <p className="muted small">{t('Looking at the files…')}</p>}
      {!data && error !== undefined && (
        <p className="form-error" role="alert">
          {errorMessage(error)}{' '}
          <button type="button" className="btn btn-sm" onClick={() => void refresh()}>
            {t('Try again')}
          </button>
        </p>
      )}
      {data && (
        <>
          <Disclosure
            label={
              data.fileCount === 1
                ? t('{n} file goes in ({size})', size)
                : t('{n} files go in ({size})', size)
            }
          >
            <Names names={data.files} total={data.fileCount} />
          </Disclosure>
          {data.leftOut.length > 0 && (
            <Disclosure
              label={
                data.leftOut.length === 1
                  ? t('{n} stays out: a file for keys, or a folder with its own history', out)
                  : t('{n} stay out: files for keys, or folders with their own history', out)
              }
            >
              <Names names={data.leftOut} />
            </Disclosure>
          )}
          {data.withKeys.length > 0 && (
            <div className="banner banner-warn" role="status">
              {t(
                'These files go in, but something in them looks like a key or a password. Take it out first:',
              )}
              <Names names={data.withKeys} />
              <button type="button" className="btn btn-sm" onClick={() => void refresh()}>
                {t('Look again')}
              </button>
            </div>
          )}
          <button
            type="button"
            className="btn btn-sm btn-primary"
            disabled={saving}
            onClick={() => void save()}
          >
            {saving ? t('Saving…') : t('Save the first version')}
          </button>
        </>
      )}
      {failed && (
        <p className="form-error" role="alert">
          {failed}
        </p>
      )}
    </section>
  );
}
