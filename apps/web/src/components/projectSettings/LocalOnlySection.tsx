import type { ModelEndpoint, Project, ProjectSettingsResponse } from '@emberline/protocol';
import { useState } from 'react';
import { Link } from 'wouter';
import { api, errorMessage } from '../../api';
import { saySaved } from '../../savedNotice';
import { useApi } from '../../hooks/useApi';
import { SettingRow } from '../ui/SettingRow';
import { Switch } from '../ui/Switch';
import { t } from '../../i18n';

/** Keeps every model that works on this project on your own servers. */
export function LocalOnlySection({ project }: { project: Project }) {
  const settings = useApi<ProjectSettingsResponse>(`/api/projects/${project.id}/settings`, 15_000);
  const servers = useApi<ModelEndpoint[]>('/api/model-endpoints', 15_000);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string>();
  const on = settings.data?.localOnly ?? false;
  const ready = servers.data?.some((s) => s.models.some((m) => m.toolApis?.length));

  const save = async (localOnly: boolean) => {
    setSaving(true);
    setError(undefined);
    try {
      await api(`/api/projects/${project.id}/settings`, 'PATCH', { localOnly });
      await settings.refresh();
      saySaved();
    } catch (e) {
      setError(errorMessage(e));
    }
    setSaving(false);
  };

  return (
    <section className="project-settings-section" aria-labelledby="project-local-title">
      <h2 id="project-local-title" className="project-settings-section-title">
        {t('Models')}
      </h2>
      <SettingRow
        label={t('Use only local models')}
        summary={t('Nothing in this project uses a model in the cloud.')}
        control={
          <Switch
            checked={on}
            disabled={!settings.data}
            busy={saving}
            ariaLabel={t('Use only local models')}
            onChange={(next) => void save(next)}
          />
        }
      />
      {on && (
        <p className="muted small">
          {t(
            'This chooses the model and is not a network block. Commands an agent runs, such as an install, can still reach the internet.',
          )}
        </p>
      )}
      {servers.data && !ready && (
        <p className={on ? 'field-warn small' : 'muted small'}>
          {on
            ? t('No local model is ready, so tasks in this project wait to be started. ')
            : t('No local model is ready yet. ')}
          <Link href="/settings?tab=local-models">{t('Set one up')}</Link>
        </p>
      )}
      {error && (
        <p className="form-error" role="alert">
          {error}
        </p>
      )}
    </section>
  );
}
