import type { Project, ProjectSdkVersionsResponse, VersionedSdk } from '@emberline/protocol';
import { useState } from 'react';
import { api, errorMessage } from '../../api';
import { useApi } from '../../hooks/useApi';
import { t } from '../../i18n';
import { saySaved } from '../../savedNotice';
import { Select } from '../ui/Select';
import { SettingRow } from '../ui/SettingRow';

const NAMES: Record<VersionedSdk, string> = { java: 'Java', dotnet: '.NET' };

/** Which version of each SDK this project uses; only those with more than one installed are here. */
export function ProjectSdkVersionsSection({ project }: { project: Project }) {
  const url = `/api/projects/${project.id}/sdk-versions`;
  const { data, setData } = useApi<ProjectSdkVersionsResponse>(url, 60_000);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string>();
  if (!data || data.sdks.length === 0) return null;

  const choose = async (sdk: VersionedSdk, choice: string) => {
    setSaving(true);
    setError(undefined);
    try {
      const major = choice === 'auto' ? null : Number(choice);
      setData(await api<ProjectSdkVersionsResponse>(url, 'PATCH', { sdk, major }));
      saySaved();
    } catch (e) {
      setError(errorMessage(e));
    }
    setSaving(false);
  };

  return (
    <section className="project-settings-section" aria-labelledby="project-sdk-versions-title">
      <h2 id="project-sdk-versions-title" className="project-settings-section-title">
        {t('SDK versions')}
      </h2>
      {data.sdks.map(({ sdk, major, usual, installed }) => (
        <SettingRow
          key={sdk}
          label={NAMES[sdk]}
          htmlFor={`project-sdk-${sdk}`}
          summary={t(
            'Automatic takes the version the project files ask for, else {version}. A version named in {file} always comes first.',
            {
              version: `${NAMES[sdk]} ${usual}`,
              file: sdk === 'java' ? '.java-version' : 'global.json',
            },
          )}
          control={
            <Select
              id={`project-sdk-${sdk}`}
              className="input"
              value={major ?? 'auto'}
              disabled={saving}
              onChange={(choice) => void choose(sdk, choice)}
            >
              <option value="auto">{t('Automatic')}</option>
              {installed.toReversed().map((version) => (
                <option key={version} value={version}>
                  {`${NAMES[sdk]} ${version}`}
                </option>
              ))}
            </Select>
          }
        />
      ))}
      {error && (
        <p className="form-error" role="alert">
          {error}
        </p>
      )}
    </section>
  );
}
