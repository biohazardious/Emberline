import {
  type AnalysisSettingsView,
  MAX_FINDING_LIMIT,
  type Project,
  type UpdateAnalysisSettingsBody,
} from '@emberline/protocol';
import { type FormEvent, useState } from 'react';
import { api, errorMessage } from '../../api';
import { useApi } from '../../hooks/useApi';
import { t } from '../../i18n';
import { clockTime } from '../../runStatus';
import { saySaved } from '../../savedNotice';
import { sayCron } from '../../scheduleTimes';
import { ScheduleTimeFields } from '../ScheduleTimeFields';
import { SwitchRow } from '../settings/fields';
import { Select } from '../ui/Select';
import { SettingRow } from '../ui/SettingRow';

const LIMITS = [5, 10, 15, 25, 35, MAX_FINDING_LIMIT];

/** When the project is analyzed by itself, and how much an agent may write down. */
export function AnalysisSettingsSection({ project }: { project: Project }) {
  const url = `/api/projects/${project.id}/analysis-settings`;
  const settings = useApi<AnalysisSettingsView>(url, 60_000);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string>();
  /** The time while it is being changed. */
  const [draft, setDraft] = useState<string | null>(null);
  const { data } = settings;

  const save = async (change: UpdateAnalysisSettingsBody) => {
    setSaving(true);
    setError(undefined);
    try {
      settings.setData(await api<AnalysisSettingsView>(url, 'PATCH', change));
      if (change.cron !== undefined) setDraft(null);
      saySaved();
    } catch (e) {
      setError(errorMessage(e));
    }
    setSaving(false);
  };
  const saveTime = (event: FormEvent) => {
    event.preventDefault();
    if (draft !== null) void save({ cron: draft });
  };

  const loadError = settings.error !== undefined && !data ? errorMessage(settings.error) : undefined;
  // One set over the API need not be among the choices.
  const limits =
    !data || LIMITS.includes(data.maxFindings) ? LIMITS : [...LIMITS, data.maxFindings].sort((a, b) => a - b);

  return (
    <section className="project-settings-section" aria-label={t('Analysis')}>
      {data && (
        <>
          <SwitchRow
            label={t('Analyze by itself')}
            summary={
              data.nextAt
                ? t('{when}. Next: {time}', {
                    when: sayCron(data.cron),
                    time: clockTime(data.nextAt, Date.now()),
                  })
                : t('Emberline looks the project over regularly, at the time you choose.')
            }
            details={t(
              'It looks for what you chose in the last analysis, or for everything if there was none. You get a message only when it finds something new. No agent starts on what it finds. Reading the project uses tokens each time.',
            )}
            checked={data.scheduled}
            onChange={(scheduled) => void save({ scheduled })}
          />
          {data.scheduled && (
            <form className="scheduled-job-form" onSubmit={saveTime}>
              <div className="scheduled-job-fields">
                <ScheduleTimeFields value={draft ?? data.cron} onChange={setDraft} />
              </div>
              {draft !== null && draft !== data.cron && (
                <button type="submit" className="btn btn-primary" disabled={saving}>
                  {t('Save')}
                </button>
              )}
              <p className="muted small">{t('Time zone: {timeZone}', { timeZone: data.timeZone })}</p>
            </form>
          )}
          <SettingRow
            htmlFor="analysis-limit"
            label={t('New findings for each topic, at most')}
            summary={t('A limit, not a goal: the agent may write fewer, or none when all is well.')}
            control={
              <Select
                id="analysis-limit"
                className="input"
                value={data.maxFindings}
                disabled={saving}
                onChange={(chosen) => void save({ maxFindings: Number(chosen) })}
              >
                {limits.map((n) => (
                  <option key={n} value={n}>
                    {n}
                  </option>
                ))}
              </Select>
            }
          />
        </>
      )}
      {(loadError ?? error) && (
        <p className="form-error" role="alert">
          {loadError ?? error}
        </p>
      )}
    </section>
  );
}
