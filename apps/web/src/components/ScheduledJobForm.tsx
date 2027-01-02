import type {
  AgentId,
  AgentModelId,
  AgentPersona,
  CronOverlapPolicy,
  CronPermissionMode,
  CronPreviewResponse,
  Project,
  ScheduledJob,
} from '@emberline/protocol';
import { type FormEvent, useEffect, useState } from 'react';
import { Link } from 'wouter';
import { api, errorMessage } from '../api';
import { dateLocale, t, tx } from '../i18n';
import { useKeptForm } from '../keptDrafts';
import { projectPath } from '../projectPaths';
import { personaList, personaMeta } from './PersonaBadge';
import { CRON_MODES, modeHint, modeLabel } from './PermissionModePicker';
import { Select } from './ui/Select';
import { ScheduleTimeFields } from './ScheduleTimeFields';
import { AgentModelFields } from './composer/AgentModelFields';

const PRESETS = [
  {
    label: t('Use nightly check'),
    name: t('Nightly test and lint maintenance'),
    cronExpr: '0 2 * * *',
    persona: 'coder',
    prompt: t(
      'Run the test suite and linter. If any tests or lint checks fail, investigate the root cause and commit a minimal fix.',
    ),
  },
];

const DEFAULT_CRON = '0 2 * * *';

const browserTimeZone = () => Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';

export const formatInZone = (iso: string, timeZone: string) => {
  try {
    return new Date(iso).toLocaleString(dateLocale, { timeZone, dateStyle: 'medium', timeStyle: 'short' });
  } catch {
    return new Date(iso).toLocaleString(dateLocale);
  }
};

/** Where what is typed for a job, or for a new one, is kept. */
export const jobForm = (projects: Project[], id = 'new') =>
  `project/${projects[0]?.id ?? ''}/schedules/${id}`;

/** Adds a scheduled job, or edits `job`. */
export function ScheduledJobForm({
  projects,
  job,
  onSaved,
}: {
  projects: Project[];
  job?: ScheduledJob;
  onSaved: (job: ScheduledJob) => void;
}) {
  const form = useKeptForm(jobForm(projects, job?.id), {
    projectId: job?.projectId ?? projects[0]?.id ?? '',
    name: job?.name ?? '',
    onSchedule: job?.onSchedule ?? true,
    cronExpr: job?.cronExpr ?? DEFAULT_CRON,
    timeZone: job?.timeZone ?? browserTimeZone(),
    prompt: job?.prompt ?? '',
    agent: (job?.agent ?? undefined) as AgentId | undefined,
    model: (job?.model ?? 'auto') as AgentModelId,
    persona: (job?.persona ?? 'coder') as AgentPersona,
    overlapPolicy: (job?.overlapPolicy ?? 'skip') as CronOverlapPolicy,
    // A job from an older version may hold a mode that asks; it is paused, and saving gives it Autonomous.
    permissionMode: (job?.permissionMode === 'bypassPermissions'
      ? 'bypassPermissions'
      : 'auto') as CronPermissionMode,
  });
  const {
    projectId,
    name,
    onSchedule,
    cronExpr,
    timeZone,
    prompt,
    agent,
    model,
    persona,
    overlapPolicy,
    permissionMode,
  } = form.values;
  const [preview, setPreview] = useState<{ runs: string[]; error: string | null }>({ runs: [], error: null });
  const [saving, setSaving] = useState(false);
  /** What a template would replace is the person's own, and not another template's. */
  const typed =
    Boolean(name.trim() || prompt.trim() || cronExpr !== DEFAULT_CRON) &&
    !PRESETS.some((p) => p.name === name && p.prompt === prompt && p.cronExpr === cronExpr);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!onSchedule || !cronExpr.trim()) return;
    let stale = false;
    const timer = setTimeout(() => {
      api<CronPreviewResponse>('/api/cron/preview', 'POST', {
        cronExpr: cronExpr.trim(),
        timeZone: timeZone.trim() || undefined,
      })
        .then((res) => {
          if (!stale) setPreview({ runs: Array.isArray(res?.nextRuns) ? res.nextRuns : [], error: null });
        })
        .catch((err: unknown) => {
          if (!stale) setPreview({ runs: [], error: errorMessage(err) });
        });
    }, 350);
    return () => {
      stale = true;
      clearTimeout(timer);
    };
  }, [onSchedule, cronExpr, timeZone]);

  const save = async (e: FormEvent) => {
    e.preventDefault();
    if (!projectId || !name.trim() || !prompt.trim()) return;
    setSaving(true);
    setError(null);
    const body = {
      name: name.trim(),
      prompt: prompt.trim(),
      permissionMode,
      overlapPolicy,
      agent: agent ?? null,
      model,
      persona,
      onSchedule,
      // Without a schedule the stored one stays, for when it gets one again.
      ...(onSchedule ? { cronExpr: cronExpr.trim(), timeZone: timeZone.trim() || undefined } : {}),
    };
    try {
      const saved = job
        ? await api<ScheduledJob>(`/api/cron/${job.id}`, 'PATCH', body)
        : await api<ScheduledJob>('/api/cron', 'POST', { cronExpr: DEFAULT_CRON, ...body, projectId });
      form.forget();
      onSaved(saved);
    } catch (err) {
      setError(errorMessage(err));
      setSaving(false);
    }
  };

  return (
    <form className="scheduled-job-form" onSubmit={(e) => void save(e)}>
      {!job && (
        <div className="scheduled-job-presets">
          <span className="muted">{t('Templates:')}</span>
          {PRESETS.map((preset) => (
            <button
              key={preset.label}
              type="button"
              className="btn btn-sm btn-ghost"
              onClick={() => {
                if (
                  typed &&
                  !window.confirm(t('Replace the name, time and instructions you typed with this template?'))
                )
                  return;
                form.set({
                  name: preset.name,
                  cronExpr: preset.cronExpr,
                  prompt: preset.prompt,
                  persona: personaList().some((p) => p.id === preset.persona) ? preset.persona : 'coder',
                });
              }}
            >
              {preset.label}
            </button>
          ))}
          <span className="muted">
            {tx('For security and packages, the project can <link>analyze itself</link> regularly.', {
              link: <Link href={projectPath(projectId, 'settings', { tab: 'analysis' })} />,
            })}
          </span>
        </div>
      )}

      <div className="scheduled-job-fields">
        {!job && projects.length > 1 && (
          <label>
            {t('Project')}
            <Select
              className="input"
              value={projectId}
              onChange={(chosen) => form.set({ projectId: chosen })}
              required
            >
              {projects.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </Select>
          </label>
        )}
        <label>
          {t('Job name')}
          <input
            type="text"
            className="input"
            placeholder={t('Job name (e.g. Nightly test and lint)')}
            value={name}
            onChange={(e) => form.set({ name: e.target.value })}
            autoFocus
            required
          />
        </label>
        <label>
          {t('Starts')}
          <Select
            className="input"
            value={onSchedule ? 'schedule' : 'hook'}
            onChange={(chosen) => form.set({ onSchedule: chosen === 'schedule' })}
          >
            <option value="schedule">{t('On a schedule')}</option>
            <option value="hook">{t('Only through its web address')}</option>
          </Select>
        </label>
        {onSchedule && (
          <>
            <ScheduleTimeFields value={cronExpr} onChange={(next) => form.set({ cronExpr: next })} />
            <label>
              {t('Time zone')}
              <input
                type="text"
                className="input mono"
                placeholder={t('Time zone (e.g. UTC)')}
                value={timeZone}
                onChange={(e) => form.set({ timeZone: e.target.value })}
              />
            </label>
          </>
        )}
        <label>
          {t('Persona')}
          <Select
            className="input"
            value={persona}
            onChange={(chosen) => form.set({ persona: chosen as AgentPersona })}
          >
            {personaList().map((p) => (
              <option key={p.id} value={p.id}>
                {p.label}
              </option>
            ))}
          </Select>
          {personaMeta(persona).hint && <span className="muted small">{personaMeta(persona).hint}</span>}
        </label>
        <AgentModelFields
          value={{ agent, model }}
          onChange={(choice) => {
            form.set({ agent: choice.agent, model: choice.model });
          }}
        />
        <label>
          {t('Overlap policy')}
          <Select
            className="input"
            value={overlapPolicy}
            onChange={(chosen) => form.set({ overlapPolicy: chosen as CronOverlapPolicy })}
          >
            <option value="skip">{t('Skip if still running')}</option>
            <option value="queue">{t('Queue another run')}</option>
          </Select>
        </label>
        <label>
          {t('Permissions')}
          <Select
            className="input"
            value={permissionMode}
            onChange={(chosen) => form.set({ permissionMode: chosen as CronPermissionMode })}
          >
            {CRON_MODES.map((mode) => (
              <option key={mode} value={mode}>
                {modeLabel(mode)}
              </option>
            ))}
          </Select>
          <span className="muted small">{modeHint(permissionMode)}</span>
        </label>
      </div>
      <p className="muted scheduled-job-preview">
        {agent
          ? t('The job runs on this agent only. No other one takes over.')
          : t('Automatic uses the agents of this persona ({persona}), from Settings → Agent per persona.', {
              persona: personaMeta(persona).label,
            })}
      </p>

      {onSchedule && (
        <p className="muted mono scheduled-job-preview" aria-live="polite">
          {preview.error
            ? t('Invalid schedule: {error}', { error: preview.error })
            : preview.runs.length > 0
              ? t('Next runs: {runs}', {
                  runs: preview.runs.map((iso) => formatInZone(iso, timeZone)).join(', '),
                })
              : ' '}
        </p>
      )}

      <textarea
        className="input textarea"
        rows={3}
        aria-label={t('What the agent should do')}
        placeholder={t('What should the agent do each time?')}
        value={prompt}
        onChange={(e) => form.set({ prompt: e.target.value })}
        required
      />

      {error && (
        <p className="form-error" role="alert">
          {error}
        </p>
      )}
      <div className="actions">
        <button type="submit" className="btn btn-sm" disabled={saving}>
          {saving ? t('Saving…') : job ? t('Save') : t('Create job')}
        </button>
      </div>
    </form>
  );
}
