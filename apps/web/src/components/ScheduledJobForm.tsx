import type {
  AgentId,
  AgentModelId,
  CronOverlapPolicy,
  CronPermissionMode,
  CronPreviewResponse,
  Project,
  ScheduledJob,
} from '@emberline/protocol';
import { type FormEvent, useEffect, useState } from 'react';
import { api, errorMessage } from '../api';
import { dateLocale, t } from '../i18n';
import { AgentModelFields } from './composer/AgentModelFields';

const PRESETS = [
  {
    label: t('Use nightly check'),
    name: 'Nightly test and lint maintenance',
    cronExpr: '0 2 * * *',
    prompt:
      'Run the test suite and linter. If any tests or lint checks fail, investigate the root cause and commit a minimal fix.',
  },
  {
    label: t('Use weekly audit'),
    name: 'Weekly security and dependency audit',
    cronExpr: '0 4 * * 1',
    prompt:
      'Audit project dependencies and recent changes for security vulnerabilities or outdated packages, and summarize findings.',
  },
];

const browserTimeZone = () => Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';

export const formatInZone = (iso: string, timeZone: string) => {
  try {
    return new Date(iso).toLocaleString(dateLocale, { timeZone, dateStyle: 'medium', timeStyle: 'short' });
  } catch {
    return new Date(iso).toLocaleString(dateLocale);
  }
};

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
  const [projectId, setProjectId] = useState(job?.projectId ?? projects[0]?.id ?? '');
  const [name, setName] = useState(job?.name ?? '');
  const [onSchedule, setOnSchedule] = useState(job?.onSchedule ?? true);
  const [cronExpr, setCronExpr] = useState(job?.cronExpr ?? '0 2 * * *');
  const [timeZone, setTimeZone] = useState(() => job?.timeZone ?? browserTimeZone());
  const [prompt, setPrompt] = useState(job?.prompt ?? '');
  const [agent, setAgent] = useState<AgentId | undefined>(job?.agent ?? undefined);
  const [model, setModel] = useState<AgentModelId>(job?.model ?? 'auto');
  const [overlapPolicy, setOverlapPolicy] = useState<CronOverlapPolicy>(job?.overlapPolicy ?? 'skip');
  // A job from an older version may hold a mode that asks; it is paused, and saving gives it Autonomous.
  const [permissionMode, setPermissionMode] = useState<CronPermissionMode>(
    job?.permissionMode === 'bypassPermissions' ? 'bypassPermissions' : 'auto',
  );
  const [preview, setPreview] = useState<{ runs: string[]; error: string | null }>({ runs: [], error: null });
  const [saving, setSaving] = useState(false);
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
      onSchedule,
      // Without a schedule the stored one stays, for when it gets one again.
      ...(onSchedule ? { cronExpr: cronExpr.trim(), timeZone: timeZone.trim() || undefined } : {}),
    };
    try {
      onSaved(
        job
          ? await api<ScheduledJob>(`/api/cron/${job.id}`, 'PATCH', body)
          : await api<ScheduledJob>('/api/cron', 'POST', { cronExpr: '0 2 * * *', ...body, projectId }),
      );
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
                setName(preset.name);
                setCronExpr(preset.cronExpr);
                setPrompt(preset.prompt);
              }}
            >
              {preset.label}
            </button>
          ))}
        </div>
      )}

      <div className="scheduled-job-fields">
        {!job && projects.length > 1 && (
          <label>
            {t('Project')}
            <select
              className="input"
              value={projectId}
              onChange={(e) => setProjectId(e.target.value)}
              required
            >
              {projects.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
          </label>
        )}
        <label>
          {t('Job name')}
          <input
            type="text"
            className="input"
            placeholder={t('Job name (e.g. Nightly test and lint)')}
            value={name}
            onChange={(e) => setName(e.target.value)}
            autoFocus
            required
          />
        </label>
        <label>
          {t('Starts')}
          <select
            className="input"
            value={onSchedule ? 'schedule' : 'hook'}
            onChange={(e) => setOnSchedule(e.target.value === 'schedule')}
          >
            <option value="schedule">{t('On a schedule')}</option>
            <option value="hook">{t('Only through its web address')}</option>
          </select>
        </label>
        {onSchedule && (
          <>
            <label>
              {t('Schedule')}
              <input
                type="text"
                className="input mono"
                placeholder={t('Cron (e.g. 0 2 * * * or @daily)')}
                value={cronExpr}
                onChange={(e) => setCronExpr(e.target.value)}
                required
              />
            </label>
            <label>
              {t('Time zone')}
              <input
                type="text"
                className="input mono"
                placeholder={t('Time zone (e.g. UTC)')}
                value={timeZone}
                onChange={(e) => setTimeZone(e.target.value)}
              />
            </label>
          </>
        )}
        <AgentModelFields
          agent={agent}
          model={model}
          onChange={(choice) => {
            setAgent(choice.agent);
            setModel(choice.model);
          }}
        />
        <label>
          {t('Overlap policy')}
          <select
            className="input"
            value={overlapPolicy}
            onChange={(e) => setOverlapPolicy(e.target.value as CronOverlapPolicy)}
          >
            <option value="skip">{t('Skip if still running')}</option>
            <option value="queue">{t('Queue another run')}</option>
          </select>
        </label>
        <label>
          {t('Permissions')}
          <select
            className="input"
            value={permissionMode}
            onChange={(e) => setPermissionMode(e.target.value as CronPermissionMode)}
          >
            <option value="auto">{t('Autonomous')}</option>
            <option value="bypassPermissions">{t('Bypass permissions')}</option>
          </select>
        </label>
      </div>
      <p className="muted scheduled-job-preview">
        {agent
          ? t('The job runs on this agent only. No other one takes over.')
          : t('Automatic uses the agents of the Coder, from Settings → Agent per persona.')}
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
        onChange={(e) => setPrompt(e.target.value)}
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
