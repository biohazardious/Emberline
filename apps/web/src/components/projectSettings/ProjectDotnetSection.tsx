import type { Project, ProjectDotnetResponse } from '@emberline/protocol';
import { useState } from 'react';
import { api, errorMessage } from '../../api';
import { useApi } from '../../hooks/useApi';
import { t } from '../../i18n';
import { saySaved } from '../../savedNotice';
import { SettingRow } from '../ui/SettingRow';
import { GateRadios } from './ProjectGatesSection';

/** Which .NET this project uses; there is something to choose only with more than one installed. */
export function ProjectDotnetSection({ project }: { project: Project }) {
  const url = `/api/projects/${project.id}/dotnet`;
  const dotnet = useApi<ProjectDotnetResponse>(url, 60_000);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string>();
  const { data } = dotnet;
  if (!data || data.installed.length < 2) return null;

  const choose = async (choice: string) => {
    setSaving(true);
    setError(undefined);
    try {
      const major = choice === 'auto' ? null : Number(choice);
      dotnet.setData(await api<ProjectDotnetResponse>(url, 'PATCH', { major }));
      saySaved();
    } catch (e) {
      setError(errorMessage(e));
    }
    setSaving(false);
  };
  // A version that was removed since is no longer used either.
  const chosen = data.installed.some(({ major }) => major === data.major) ? String(data.major) : 'auto';

  return (
    <section className="project-settings-section" aria-labelledby="project-dotnet-title">
      <h2 id="project-dotnet-title" className="project-settings-section-title">
        .NET
      </h2>
      <SettingRow
        label={<span id="project-dotnet">{t('Version for this project')}</span>}
        summary={t(
          'Automatic takes the one the project files ask for, else .NET {major}. A version in global.json always comes first.',
          { major: data.installed[0]!.major },
        )}
        control={
          <GateRadios<string>
            name="project-dotnet"
            labelledBy="project-dotnet"
            options={[
              { value: 'auto', label: t('Automatic') },
              ...data.installed.map(({ major }) => ({ value: String(major), label: `.NET ${major}` })),
            ]}
            value={chosen}
            disabled={saving}
            onChange={(choice) => void choose(choice)}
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
