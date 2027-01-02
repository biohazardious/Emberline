import type { DeployChange, DeployChanges } from '@emberline/protocol';
import { errorMessage } from '../../api';
import { useApi } from '../../hooks/useApi';
import { t } from '../../i18n';

function List({ changes }: { changes: readonly DeployChange[] }) {
  return (
    <ul className="deploy-changes">
      {changes.map(({ commit, key, title }) => (
        <li key={commit}>
          <code>{key ?? commit.slice(0, 8)}</code> {title}
        </li>
      ))}
    </ul>
  );
}

/** What changes at a place when `to` takes the place of `from`, before the person says yes to it. */
export function DeployChangeList({ projectId, from, to }: { projectId: string; from: string; to: string }) {
  const { data, error } = useApi<DeployChanges>(
    `/api/projects/${encodeURIComponent(projectId)}/deploy/changes?from=${from}&to=${to}`,
  );
  if (!data)
    return (
      <p className="muted small" role={error ? 'alert' : undefined}>
        {error ? errorMessage(error) : t('Reading what changes…')}
      </p>
    );
  const { added, removed, more } = data;
  return (
    <>
      {added.length > 0 && (
        <section>
          <h4>
            {added.length === 1
              ? t('1 change goes there')
              : t('{count} changes go there', { count: added.length })}
          </h4>
          <List changes={added} />
        </section>
      )}
      {removed.length > 0 && (
        <section>
          <h4>
            {removed.length === 1
              ? t('1 change is taken away there')
              : t('{count} changes are taken away there', { count: removed.length })}
          </h4>
          <List changes={removed} />
        </section>
      )}
      {added.length + removed.length === 0 && (
        <p className="muted small">{t('No task or commit differs from what runs there.')}</p>
      )}
      {more && <p className="muted small">{t('There are more, older ones.')}</p>}
    </>
  );
}
