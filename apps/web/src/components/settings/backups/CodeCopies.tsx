import type { CodeCopies as CodeCopiesView, CodeCopy } from '@emberline/protocol';
import { useQueryClient } from '@tanstack/react-query';
import { type FormEvent, useEffect, useState } from 'react';
import { Link } from 'wouter';
import { api, errorMessage } from '../../../api';
import { formatBytes } from '../../../buildOutputs';
import { useApi } from '../../../hooks/useApi';
import { dateLocale, t, tServer, tx } from '../../../i18n';
import { SettingRow } from '../../ui/SettingRow';

const STATES: Record<CodeCopy['state'], string> = {
  here: t('The project is here with its folder'),
  missing: t("The project's folder is gone"),
  deleted: t('No project here'),
};

/** The projects' code in the second place, to get one back from. */
export function CodeCopies() {
  const [shown, setShown] = useState(false);
  return (
    <>
      <SettingRow
        label={t('Get code back')}
        summary={t('From its copy in the second place, for a project that lost its folder or was deleted.')}
        control={
          <button type="button" className="btn btn-sm" aria-expanded={shown} onClick={() => setShown(!shown)}>
            {shown ? t('Hide the copies') : t('Show the copies')}
          </button>
        }
      />
      {shown && <Copies />}
    </>
  );
}

function Copies() {
  const { data, error, refresh, setData } = useApi<CodeCopiesView>('/api/backups/code', (now) =>
    now?.working ? 3_000 : false,
  );
  const [naming, setNaming] = useState<{ copy: CodeCopy; name: string } | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const client = useQueryClient();
  const working = data?.working ?? null;
  useEffect(() => {
    // A project has come back, or has its folder again.
    if (working === null) void client.invalidateQueries({ queryKey: ['api', '/api/projects'] });
  }, [working, client]);

  const bring = async (copy: CodeCopy, projectName?: string) => {
    setFailed(null);
    try {
      setData(await api<CodeCopiesView>('/api/backups/code/bring-back', 'POST', { name: copy.name, projectName }));
      setNaming(null);
    } catch (e) {
      setFailed(errorMessage(e));
    }
  };
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (naming) void bring(naming.copy, naming.name);
  };

  if (!data)
    return error === undefined ? (
      <p className="muted small">{t('Loading…')}</p>
    ) : (
      <p className="form-error" role="alert">
        {errorMessage(error)}{' '}
        <button type="button" className="btn btn-sm" onClick={() => void refresh()}>
          {t('Try again')}
        </button>
      </p>
    );
  const { last } = data;
  return (
    <div className="code-copies">
      {data.copies.length === 0 && <p className="muted small">{t('There is no code in the second place.')}</p>}
      <ul>
        {data.copies.map((copy) => (
          <li key={copy.name}>
            <span>
              <strong>{copy.project}</strong>
              <span className="muted small">
                {[
                  STATES[copy.state],
                  copy.at &&
                    new Date(copy.at).toLocaleString(dateLocale, { dateStyle: 'medium', timeStyle: 'short' }),
                  formatBytes(copy.sizeBytes),
                ]
                  .filter(Boolean)
                  .join(' · ')}
              </span>
            </span>
            {copy.state !== 'here' && naming?.copy.name !== copy.name && (
              <button
                type="button"
                className="btn btn-sm"
                disabled={working !== null}
                aria-label={t('Bring back {project}', { project: copy.project })}
                onClick={() =>
                  copy.state === 'missing' ? void bring(copy) : setNaming({ copy, name: copy.project })
                }
              >
                {working === copy.name ? t('Bringing it back…') : t('Bring back')}
              </button>
            )}
            {naming?.copy.name === copy.name && (
              <form onSubmit={submit}>
                <input
                  type="text"
                  className="input"
                  required
                  maxLength={100}
                  aria-label={t('Name of the new project')}
                  value={naming.name}
                  onChange={(e) => setNaming({ copy, name: e.target.value })}
                />
                <button type="submit" className="btn btn-sm btn-primary">
                  {t('Make it a project')}
                </button>
                <button type="button" className="btn btn-sm" onClick={() => setNaming(null)}>
                  {t('Cancel')}
                </button>
              </form>
            )}
          </li>
        ))}
      </ul>
      {failed && (
        <div className="said">
          <p className="form-error" role="alert">
            {failed}
          </p>
        </div>
      )}
      {working === null && last?.error && (
        <p className="form-error" role="alert">
          {t('{project} could not be brought back: {error}', {
            project: last.project,
            error: tServer(last.error),
          })}
        </p>
      )}
      {working === null && last?.projectId && (
        <p className="small" role="status">
          {tx('<link>{project}</link> is back, with every branch and tag of the copy.', {
            project: last.project,
            link: <Link href={`/projects/${last.projectId}`} />,
          })}
        </p>
      )}
    </div>
  );
}
