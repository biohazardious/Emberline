import type { Project, ProjectSettingsResponse } from '@emberline/protocol';
import { useState } from 'react';
import { api, errorMessage } from '../../api';
import { useApi } from '../../hooks/useApi';
import { t } from '../../i18n';
import { saySaved } from '../../savedNotice';
import { SettingRow } from '../ui/SettingRow';
import { Switch } from '../ui/Switch';

/** Lets this project's agents, builds and checks use the Docker engine that all projects share. */
export function DockerAccessSection({ project }: { project: Project }) {
  const settings = useApi<ProjectSettingsResponse>(`/api/projects/${project.id}/settings`, 15_000);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string>();
  if (!settings.data?.dockerEngine) return null;
  const on = settings.data.docker;

  const save = async (docker: boolean) => {
    setSaving(true);
    setError(undefined);
    try {
      await api(`/api/projects/${project.id}/settings`, 'PATCH', { docker });
      await settings.refresh();
      saySaved();
    } catch (e) {
      setError(errorMessage(e));
    }
    setSaving(false);
  };

  return (
    <section className="project-settings-section" aria-labelledby="project-docker-title">
      <h2 id="project-docker-title" className="project-settings-section-title">
        Docker
      </h2>
      <SettingRow
        label={t('Agents may use Docker')}
        summary={t('For tasks, builds and tests that start containers. Previews work without it.')}
        control={
          <Switch
            checked={on}
            busy={saving}
            ariaLabel={t('Agents may use Docker')}
            onChange={(next) => void save(next)}
          />
        }
      />
      {on && (
        <p className="muted small">
          {t(
            'All projects share one Docker engine, so an agent here can also reach the containers and data of other projects in it. What already runs keeps its access until it ends.',
          )}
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
