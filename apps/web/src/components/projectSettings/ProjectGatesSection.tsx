import type { Project, ProjectSettingsResponse } from '@emberline/protocol';
import { useState } from 'react';
import { api, errorMessage } from '../../api';
import { saySaved } from '../../savedNotice';
import { useApi } from '../../hooks/useApi';
import { type GateChoice, gateChoices, gateUpdate } from '../../projectSettings';
import { HelpHint } from '../ui/HelpHint';
import { SettingRow } from '../ui/SettingRow';
import { t } from '../../i18n';

/** Native radios styled as segments: one tab stop, arrow keys move and select. */
export function GateRadios<T extends string = GateChoice>({
  name,
  labelledBy,
  options,
  value,
  disabled,
  onChange,
}: {
  name: string;
  labelledBy: string;
  options: { value: T; label: string }[];
  value: T;
  disabled: boolean;
  onChange: (choice: T) => void;
}) {
  return (
    <div className="segmented segmented-radios" role="radiogroup" aria-labelledby={labelledBy}>
      {options.map((o) => (
        <label key={o.value} className={value === o.value ? 'active' : ''}>
          <input
            type="radio"
            name={name}
            value={o.value}
            checked={value === o.value}
            disabled={disabled}
            onChange={() => onChange(o.value)}
          />
          <span>{o.label}</span>
        </label>
      ))}
    </div>
  );
}

export function ProjectGatesSection({ project }: { project: Project }) {
  const settings = useApi<ProjectSettingsResponse>(`/api/projects/${project.id}/settings`, 15_000);
  const [saving, setSaving] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const choose = async (key: Parameters<typeof gateUpdate>[0], choice: GateChoice) => {
    setSaving(key);
    setError(null);
    try {
      await api(`/api/projects/${project.id}/settings`, 'PATCH', gateUpdate(key, choice));
      await settings.refresh();
      saySaved();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setSaving(null);
    }
  };

  const rows = settings.data ? gateChoices(settings.data) : [];

  return (
    <section className="project-settings-section" aria-labelledby="project-gates-title">
      <div className="project-settings-section-head">
        <div className="project-settings-section-title">
          <h2 id="project-gates-title" className="project-settings-section-title">
            {t('Checks')}
          </h2>
          <HelpHint topic={t('project checks')}>
            {t(
              'The default comes from Settings and follows later changes there. On and Off are for this project alone.',
            )}
          </HelpHint>
        </div>
      </div>
      {error && (
        <p className="banner banner-error" role="alert">
          {error}
        </p>
      )}
      {settings.error !== undefined && settings.data && (
        <p className="muted small" role="alert">
          {t("Couldn't refresh the checks ({error}); showing the last values.", {
            error: errorMessage(settings.error),
          })}
        </p>
      )}
      {settings.error !== undefined && !settings.data && (
        <p className="banner banner-error" role="alert">
          {errorMessage(settings.error)}
        </p>
      )}
      {settings.data && (
        <div className="project-settings-rows">
          {rows.map((row) => (
            <SettingRow
              key={row.key}
              label={<span id={`gate-${row.key}`}>{row.label}</span>}
              summary={row.hint}
              control={
                <GateRadios
                  name={`gate-${row.key}`}
                  labelledBy={`gate-${row.key}`}
                  options={row.options}
                  value={row.choice}
                  disabled={saving === row.key}
                  onChange={(choice) => void choose(row.key, choice)}
                />
              }
            />
          ))}
        </div>
      )}
    </section>
  );
}
