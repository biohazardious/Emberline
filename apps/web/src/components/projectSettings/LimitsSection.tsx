import type { Project, ProjectLimits, UpdateProjectLimitsBody } from '@emberline/protocol';
import { useState } from 'react';
import { api, errorMessage } from '../../api';
import { useApi } from '../../hooks/useApi';
import { t } from '../../i18n';
import { saySaved } from '../../savedNotice';
import { Disclosure } from '../ui/Disclosure';
import { Select } from '../ui/Select';
import { SettingRow } from '../ui/SettingRow';

const SAME_TIME = [1, 2, 3, 4];
const PER_DAY = [5, 10, 20, 40, 80, 150, 300, 0];

const perDayLabel = (n: number): string => (n === 0 ? t('No limit') : String(n));

/** How much of the project goes on by itself, where it is another number than the general one. */
export function LimitsSection({ project }: { project: Project }) {
  const url = `/api/projects/${project.id}/limits`;
  const limits = useApi<ProjectLimits>(url, 60_000);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string>();
  const { data } = limits;

  const save = async (change: UpdateProjectLimitsBody) => {
    setSaving(true);
    setError(undefined);
    try {
      limits.setData(await api<ProjectLimits>(url, 'PUT', change));
      saySaved();
    } catch (e) {
      setError(errorMessage(e));
    }
    setSaving(false);
  };

  const field = (
    key: 'sameTime' | 'perDay',
    label: string,
    numbers: readonly number[],
    name: (n: number) => string,
  ) => {
    if (!data) return null;
    const own = data[key];
    return (
      <SettingRow
        htmlFor={`limit-${key}`}
        label={label}
        control={
          <Select
            id={`limit-${key}`}
            className="input"
            value={own ?? ''}
            disabled={saving}
            onChange={(chosen) => void save({ [key]: chosen === '' ? null : Number(chosen) })}
          >
            <option value="">{t('As in Settings ({value})', { value: name(data.general[key]) })}</option>
            {/* One set over the API need not be among the choices. */}
            {(own === null || numbers.includes(own) ? numbers : [own, ...numbers]).map((n) => (
              <option key={n} value={n}>
                {name(n)}
              </option>
            ))}
          </Select>
        }
      />
    );
  };

  const loadError = limits.error !== undefined && !data ? errorMessage(limits.error) : undefined;
  return (
    <section className="project-settings-section" aria-label={t('Automatic work')}>
      {data && (
        <Disclosure label={t('Automatic work')}>
          {field('sameTime', t('Tasks at the same time'), SAME_TIME, String)}
          {field('perDay', t('Automatic starts per day'), PER_DAY, perDayLabel)}
        </Disclosure>
      )}
      {(loadError ?? error) && (
        <p className="form-error" role="alert">
          {loadError ?? error}
        </p>
      )}
    </section>
  );
}
