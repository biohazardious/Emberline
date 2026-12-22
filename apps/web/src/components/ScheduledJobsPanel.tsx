import type {
  CronOverlapPolicy,
  CronPermissionMode,
  CronPreviewResponse,
  Project,
  Run,
  ScheduledJob,
} from '@emberline/protocol';
import { X } from 'lucide-react';
import { type FormEvent, useCallback, useEffect, useState } from 'react';
import { Link } from 'wouter';
import { api, errorMessage } from '../api';
import { HelpHint } from './ui/HelpHint';
import { Switch } from './ui/Switch';
import '../pages/dashboard-ux.css';
import { runPath } from '../projectPaths';
import { dateLocale, t } from '../i18n';

interface Props {
  projects: Project[];
  onRunCreated?: (run: Run) => void;
}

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

const MODE_LABELS: Record<ScheduledJob['permissionMode'], string> = {
  auto: t('Autonomous'),
  bypassPermissions: t('Bypass permissions'),
  default: t('Ask'),
  acceptEdits: t('Accept edits'),
  plan: t('Plan only'),
};

const browserTimeZone = () => Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';

const formatInZone = (iso: string, timeZone: string) => {
  try {
    return new Date(iso).toLocaleString(dateLocale, { timeZone, dateStyle: 'medium', timeStyle: 'short' });
  } catch {
    return new Date(iso).toLocaleString(dateLocale);
  }
};

export function ScheduledJobsPanel({ projects, onRunCreated }: Props) {
  const [jobs, setJobs] = useState<ScheduledJob[]>([]);
  const [formOpen, setFormOpen] = useState(false);
  const [projectId, setProjectId] = useState<string>(projects[0]?.id ?? '');
  const [name, setName] = useState('');
  const [cronExpr, setCronExpr] = useState('0 2 * * *');
  const [prompt, setPrompt] = useState('');
  const [permissionMode, setPermissionMode] = useState<CronPermissionMode>('auto');
  const [timeZone, setTimeZone] = useState(browserTimeZone);
  const [overlapPolicy, setOverlapPolicy] = useState<CronOverlapPolicy>('skip');
  const [preview, setPreview] = useState<{ runs: string[]; error: string | null }>({ runs: [], error: null });
  const [busyId, setBusyId] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const loadJobs = useCallback(async () => {
    try {
      const list = await api<ScheduledJob[]>('/api/cron');
      setJobs(Array.isArray(list) ? list : []);
    } catch {
      // ignore initial load error
    }
  }, []);

  useEffect(() => {
    void loadJobs();
  }, [loadJobs]);

  useEffect(() => {
    if (projects[0] && !projects.some((p) => p.id === projectId)) {
      setProjectId(projects[0].id);
    }
  }, [projects, projectId]);

  useEffect(() => {
    if (!formOpen || !cronExpr.trim()) return;
    let stale = false;
    const timer = setTimeout(() => {
      api<CronPreviewResponse>('/api/cron/preview', 'POST', {
        cronExpr: cronExpr.trim(),
        timeZone: timeZone.trim(),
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
  }, [formOpen, cronExpr, timeZone]);

  const visibleJobs = jobs.filter((j) => projects.some((p) => p.id === j.projectId));

  const handleCreate = async (e: FormEvent) => {
    e.preventDefault();
    if (!projectId || !name.trim() || !cronExpr.trim() || !prompt.trim()) return;
    setCreating(true);
    setError(null);
    setNotice(null);
    try {
      const created = await api<ScheduledJob>('/api/cron', 'POST', {
        projectId,
        name: name.trim(),
        cronExpr: cronExpr.trim(),
        prompt: prompt.trim(),
        permissionMode,
        enabled: true,
        timeZone: timeZone.trim() || undefined,
        overlapPolicy,
      });
      setJobs((prev) => [...prev, created]);
      setName('');
      setPrompt('');
      setFormOpen(false);
      setNotice(t('Scheduled "{name}" ({cronExpr}).', { name: created.name, cronExpr: created.cronExpr }));
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setCreating(false);
    }
  };

  const handleToggleEnabled = async (job: ScheduledJob, mode?: CronPermissionMode) => {
    setBusyId(job.id);
    setError(null);
    try {
      const updated = await api<ScheduledJob>(`/api/cron/${job.id}`, 'PATCH', {
        enabled: !job.enabled,
        ...(mode ? { permissionMode: mode } : {}),
      });
      setJobs((prev) => prev.map((j) => (j.id === job.id ? updated : j)));
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusyId(null);
    }
  };

  const handleTriggerNow = async (job: ScheduledJob) => {
    setBusyId(job.id);
    setError(null);
    setNotice(null);
    try {
      const res = await api<{ job: ScheduledJob; run: Run }>(`/api/cron/${job.id}/trigger`, 'POST', {});
      setJobs((prev) => prev.map((j) => (j.id === job.id ? res.job : j)));
      setNotice(t('Triggered "{name}" → run {id} started.', { name: job.name, id: res.run.id.slice(0, 8) }));
      onRunCreated?.(res.run);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusyId(null);
    }
  };

  const handleDelete = async (job: ScheduledJob) => {
    setBusyId(job.id);
    setError(null);
    try {
      await api<void>(`/api/cron/${job.id}`, 'DELETE');
      setJobs((prev) => prev.filter((j) => j.id !== job.id));
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusyId(null);
    }
  };

  const projectName = (id: string) => projects.find((p) => p.id === id)?.name ?? 'project';

  return (
    <section className="panel" aria-labelledby="cron-title">
      <header className="panel-head">
        <div className="budget-heading-row">
          <h2 id="cron-title">{t('Scheduled jobs')}</h2>
          <HelpHint topic={t('scheduled jobs')}>
            {t(
              'Recurring maintenance, nightly test runs, and audits. Pauses automatically during usage limits.',
            )}
          </HelpHint>
        </div>
        <div className="scheduled-jobs-head-meta">
          {visibleJobs.length > 0 && (
            <span className="badge mono">
              {t('{count} active', { count: visibleJobs.filter((j) => j.enabled).length })}
            </span>
          )}
          <button
            type="button"
            className="btn btn-sm"
            onClick={() => setFormOpen((v) => !v)}
            disabled={projects.length === 0}
          >
            {formOpen ? t('Cancel') : t('Add job')}
          </button>
        </div>
      </header>

      {formOpen && (
        <form className="scheduled-job-form" onSubmit={(e) => void handleCreate(e)}>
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

          <div className="scheduled-job-fields">
            <select
              className="input"
              aria-label={t('Project')}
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
            <input
              type="text"
              className="input"
              aria-label={t('Job name')}
              placeholder={t('Job name (e.g. Nightly test and lint)')}
              value={name}
              onChange={(e) => setName(e.target.value)}
              required
            />
            <input
              type="text"
              className="input mono"
              aria-label={t('Schedule')}
              placeholder={t('Cron (e.g. 0 2 * * * or @daily)')}
              value={cronExpr}
              onChange={(e) => setCronExpr(e.target.value)}
              required
            />
            <input
              type="text"
              className="input mono"
              aria-label={t('Time zone')}
              placeholder={t('Time zone (e.g. UTC)')}
              value={timeZone}
              onChange={(e) => setTimeZone(e.target.value)}
            />
            <select
              className="input"
              aria-label={t('Overlap policy')}
              value={overlapPolicy}
              onChange={(e) => setOverlapPolicy(e.target.value as CronOverlapPolicy)}
            >
              <option value="skip">{t('Skip if still running')}</option>
              <option value="queue">{t('Queue another run')}</option>
            </select>
            <select
              className="input"
              aria-label={t('Permission mode')}
              value={permissionMode}
              onChange={(e) => setPermissionMode(e.target.value as CronPermissionMode)}
            >
              <option value="auto">{t('Autonomous')}</option>
              <option value="bypassPermissions">{t('Bypass permissions')}</option>
            </select>
          </div>

          <p className="muted mono scheduled-job-preview" aria-live="polite">
            {preview.error
              ? t('Invalid schedule: {error}', { error: preview.error })
              : preview.runs.length > 0
                ? t('Next runs: {runs}', {
                    runs: preview.runs.map((iso) => formatInZone(iso, timeZone)).join(', '),
                  })
                : ' '}
          </p>

          <textarea
            className="input textarea"
            rows={2}
            aria-label={t('Scheduled prompt')}
            placeholder={t('Prompt to execute on each scheduled run…')}
            value={prompt}
            onChange={(e) => setPrompt(e.target.value)}
            required
          />

          <div className="actions">
            <button type="submit" className="btn btn-sm" disabled={creating}>
              {creating ? t('Saving…') : t('Create job')}
            </button>
          </div>
        </form>
      )}

      {notice && <p className="muted mono scheduled-job-notice">{notice}</p>}
      {error && (
        <p className="form-error" role="alert">
          {error}
        </p>
      )}

      {visibleJobs.length === 0 ? (
        <div className="empty">
          <p>{t('No scheduled jobs.')}</p>
        </div>
      ) : (
        <ul className="list">
          {visibleJobs.map((job) => (
            <li key={job.id} className="row scheduled-job-row">
              <div className="row-main">
                <span className={`dot ${job.enabled ? 'dot-running' : 'dot-exited'}`} />
                <span className="row-title">{job.name}</span>
                <span className="badge badge-soft">{projectName(job.projectId)}</span>
                <span className="badge mono">{job.cronExpr}</span>
                <span className="badge badge-soft">{MODE_LABELS[job.permissionMode]}</span>
                {job.overlapPolicy === 'queue' && (
                  <span className="badge badge-soft">{t('queues overlaps')}</span>
                )}
                <span className="row-meta mono">
                  {t('Next: {inZone}', { inZone: formatInZone(job.nextRunAt, job.timeZone) })}
                </span>
                {job.lastRunId && (
                  <Link href={runPath(job.lastRunId)} className="badge mono">
                    {t('last run')}
                  </Link>
                )}
                {job.pausedReason && (
                  <span className="row-meta">
                    {t('Paused: {pausedReason}.', { pausedReason: job.pausedReason })}
                  </span>
                )}
              </div>
              <div className="scheduled-job-actions">
                <button
                  type="button"
                  className="btn btn-sm"
                  disabled={busyId === job.id || Boolean(job.pausedReason)}
                  onClick={() => void handleTriggerNow(job)}
                >
                  {t('Run now')}
                </button>
                {job.pausedReason ? (
                  <select
                    className="input scheduled-job-mode-select"
                    aria-label={t('Re-enable {name} with a permission mode', { name: job.name })}
                    value=""
                    disabled={busyId === job.id}
                    onChange={(e) => void handleToggleEnabled(job, e.target.value as CronPermissionMode)}
                  >
                    <option value="" disabled>
                      {t('Enable as…')}
                    </option>
                    <option value="auto">{t('Autonomous')}</option>
                    <option value="bypassPermissions">{t('Bypass permissions')}</option>
                  </select>
                ) : (
                  <Switch
                    checked={job.enabled}
                    busy={busyId === job.id}
                    ariaLabel={t('Enable {name}', { name: job.name })}
                    onChange={() => void handleToggleEnabled(job)}
                  />
                )}
                <button
                  type="button"
                  className="icon-btn"
                  aria-label={t('Delete {name}', { name: job.name })}
                  disabled={busyId === job.id}
                  onClick={() => void handleDelete(job)}
                >
                  <X className="icon" aria-hidden />
                </button>
              </div>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
