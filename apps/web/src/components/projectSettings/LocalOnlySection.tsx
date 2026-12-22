import type { ModelEndpoint, Project, ProjectSettingsResponse } from '@emberline/protocol';
import { useState } from 'react';
import { Link } from 'wouter';
import { api, errorMessage } from '../../api';
import { useApi } from '../../hooks/useApi';
import { SettingRow } from '../ui/SettingRow';
import { Switch } from '../ui/Switch';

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
    } catch (e) {
      setError(errorMessage(e));
    }
    setSaving(false);
  };

  return (
    <section className="project-settings-section" aria-labelledby="project-local-title">
      <h2 id="project-local-title" className="project-settings-section-title">
        Models
      </h2>
      <SettingRow
        label="Use only local models"
        summary="No agent, review, suggested answer or plan in this project uses a model in the cloud."
        control={
          <Switch
            checked={on}
            disabled={!settings.data}
            busy={saving}
            ariaLabel="Use only local models"
            onChange={(next) => void save(next)}
          />
        }
      />
      {on && (
        <p className="muted small">
          This chooses the model and is not a network block. Commands an agent runs, such as an install, can
          still reach the internet.
        </p>
      )}
      {servers.data && !ready && (
        <p className={on ? 'field-warn small' : 'muted small'}>
          {on
            ? 'No local model is ready, so tasks in this project wait to be started. '
            : 'No local model is ready yet. '}
          <Link href="/settings?tab=local-models">Set one up</Link>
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
