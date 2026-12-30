import type { Project, ProjectSettingsResponse } from '@emberline/protocol';
import { useState } from 'react';
import { api, errorMessage } from '../../api';
import { useApi } from '../../hooks/useApi';
import { t } from '../../i18n';
import { saySaved } from '../../savedNotice';
import { SettingRow } from '../ui/SettingRow';
import { Switch } from '../ui/Switch';

/** Keeps the project off phones and out of ntfy and webhooks. */
export function MuteSection({ project }: { project: Project }) {
  const url = `/api/projects/${project.id}/settings`;
  const settings = useApi<ProjectSettingsResponse>(url, 15_000);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string>();

  const save = async (notificationsMuted: boolean) => {
    setSaving(true);
    setError(undefined);
    try {
      settings.setData(await api<ProjectSettingsResponse>(url, 'PATCH', { notificationsMuted }));
      saySaved();
    } catch (e) {
      setError(errorMessage(e));
    }
    setSaving(false);
  };

  return (
    <section className="project-settings-section" aria-labelledby="project-mute-title">
      <h2 id="project-mute-title" className="project-settings-section-title">
        {t('Notifications')}
      </h2>
      <SettingRow
        label={t('No notifications about this project')}
        summary={t('Nothing is sent when its agents ask, finish or fail. Emberline itself still shows it.')}
        control={
          <Switch
            checked={settings.data?.notificationsMuted ?? false}
            disabled={!settings.data}
            busy={saving}
            ariaLabel={t('No notifications about this project')}
            onChange={(next) => void save(next)}
          />
        }
      />
      {error && (
        <p className="form-error" role="alert">
          {error}
        </p>
      )}
    </section>
  );
}
