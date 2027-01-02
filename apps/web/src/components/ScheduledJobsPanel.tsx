import {
  type CronPermissionMode,
  modelLabel,
  type Project,
  type Run,
  type ScheduledJob,
} from '@emberline/protocol';
import { X } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Link } from 'wouter';
import { api, errorMessage } from '../api';
import { agentName } from './composer/StartNotice';
import { ViewErrorBanner, ViewLoadingState } from './ErrorBoundary';
import { JobStarts } from './JobStarts';
import { JobHookDialog } from './JobHookDialog';
import { isKept, keep } from '../keptDrafts';
import { formatInZone, jobForm, ScheduledJobForm } from './ScheduledJobForm';
import { sayCron } from '../scheduleTimes';
import { HelpHint } from './ui/HelpHint';
import { Switch } from './ui/Switch';
import '../pages/dashboard-ux.css';
import { runPath } from '../projectPaths';
import { personaMeta } from './PersonaBadge';
import { CRON_MODES, modeHint, modeLabel } from './PermissionModePicker';
import { Select } from './ui/Select';
import { t, tServer } from '../i18n';

interface Props {
  projects: Project[];
  onRunCreated?: (run: Run) => void;
}

/** The clock and other devices start jobs too, so an open page looks again. */
const LOOK_AGAIN_MS = 15_000;

export function ScheduledJobsPanel({ projects, onRunCreated }: Props) {
  const [jobs, setJobs] = useState<ScheduledJob[]>([]);
  /** Whether the list came; until then it is not known that there are none. */
  const [loaded, setLoaded] = useState(false);
  const [loadError, setLoadError] = useState<unknown>();
  /** The job being edited, or `new`. */
  const [editing, setEditing] = useState<ScheduledJob | 'new' | null>(() =>
    isKept(jobForm(projects)) ? 'new' : null,
  );
  /** The job whose web address is open. */
  const [hookId, setHookId] = useState<string | null>(null);
  /** The paused job that is being turned on again, and how its agent would work. */
  const [waking, setWaking] = useState<{ id: string; mode: CronPermissionMode } | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  /** Counts what was changed here: a list asked for before the last change does not take it back. */
  const changes = useRef(0);
  const change = (next: (prev: ScheduledJob[]) => ScheduledJob[]) => {
    changes.current += 1;
    setJobs(next);
  };
  const loadJobs = useCallback(async () => {
    const before = changes.current;
    try {
      const list = await api<ScheduledJob[]>('/api/cron');
      if (before === changes.current) setJobs(Array.isArray(list) ? list : []);
      setLoaded(true);
      setLoadError(undefined);
    } catch (err) {
      // Asked again soon. A list that came before stays.
      setLoadError(err);
    }
  }, []);

  useEffect(() => {
    void loadJobs();
    const timer = setInterval(() => void loadJobs(), LOOK_AGAIN_MS);
    return () => clearInterval(timer);
  }, [loadJobs]);

  // What was typed for a job before another page was opened comes back with its form.
  const returned = useRef(false);
  useEffect(() => {
    if (returned.current || jobs.length === 0) return;
    returned.current = true;
    const typed = jobs.find((job) => isKept(jobForm(projects, job.id)));
    if (typed) setEditing((now) => now ?? typed);
  }, [jobs, projects]);

  /** What an earlier press came to would stay in sight over the form's fields. */
  const openForm = (what: ScheduledJob | 'new') => {
    setNotice(null);
    setError(null);
    setEditing(what);
  };

  const closeForm = () => {
    if (editing) keep(jobForm(projects, editing === 'new' ? undefined : editing.id), null);
    setEditing(null);
  };

  const visibleJobs = jobs.filter((j) => projects.some((p) => p.id === j.projectId));

  const hookJob = jobs.find((j) => j.id === hookId);
  const replaceJob = (job: ScheduledJob) => change((prev) => prev.map((j) => (j.id === job.id ? job : j)));

  const handleSaved = (job: ScheduledJob) => {
    setEditing(null);
    setError(null);
    if (editing !== 'new') {
      replaceJob(job);
      setNotice(t('Saved "{name}".', { name: job.name }));
      return;
    }
    change((prev) => [...prev, job]);
    if (job.onSchedule) {
      setNotice(t('Scheduled "{name}" ({cronExpr}).', { name: job.name, cronExpr: sayCron(job.cronExpr) }));
    } else {
      // Nothing starts it before its web address is on.
      setNotice(null);
      setHookId(job.id);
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
      replaceJob(updated);
      setWaking(null);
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
      replaceJob(res.job);
      setNotice(t('Triggered "{name}" → run {id} started.', { name: job.name, id: res.run.id.slice(0, 8) }));
      onRunCreated?.(res.run);
    } catch (err) {
      setError(errorMessage(err));
      void loadJobs();
    } finally {
      setBusyId(null);
    }
  };

  const handleDelete = async (job: ScheduledJob) => {
    if (!window.confirm(t('Delete the schedule {name}? This cannot be undone.', { name: job.name }))) return;
    setBusyId(job.id);
    setError(null);
    try {
      await api<void>(`/api/cron/${job.id}`, 'DELETE');
      keep(jobForm(projects, job.id), null);
      change((prev) => prev.filter((j) => j.id !== job.id));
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
          <h2 id="cron-title">{t('Schedules')}</h2>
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
            onClick={() => (editing ? closeForm() : openForm('new'))}
            disabled={projects.length === 0}
          >
            {editing ? t('Cancel') : t('Add schedule')}
          </button>
        </div>
      </header>

      {editing && (
        <ScheduledJobForm
          key={editing === 'new' ? 'new' : editing.id}
          projects={projects}
          job={editing === 'new' ? undefined : editing}
          onSaved={handleSaved}
        />
      )}

      {/* Always there: a screen reader reads only what comes into a region it knows. */}
      <div role="status" className="said">
        {notice && <p className="muted mono scheduled-job-notice">{notice}</p>}
      </div>
      {error && (
        <div className="said">
          <p className="form-error" role="alert">
            {error}
          </p>
        </div>
      )}

      {!loaded && visibleJobs.length === 0 ? (
        loadError ? (
          <ViewErrorBanner label={t('Could not load the schedules')} error={loadError} onRetry={loadJobs} />
        ) : (
          <ViewLoadingState compact />
        )
      ) : visibleJobs.length === 0 ? (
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
                {job.onSchedule && <span className="badge">{sayCron(job.cronExpr)}</span>}
                {job.persona !== 'coder' && (
                  <span className="badge badge-soft">{personaMeta(job.persona).label}</span>
                )}
                {job.agent && (
                  <span className="badge badge-soft">
                    {agentName(job.agent)}
                    {job.model !== 'auto' && ` · ${modelLabel(job.agent, job.model)}`}
                  </span>
                )}
                <span className="badge badge-soft">{modeLabel(job.permissionMode)}</span>
                {job.overlapPolicy === 'queue' && (
                  <span className="badge badge-soft">{t('queues overlaps')}</span>
                )}
                {job.hookEnabled && <span className="badge badge-soft">{t('web address on')}</span>}
                {job.onSchedule ? (
                  <span className="row-meta mono">
                    {t('Next: {inZone}', { inZone: formatInZone(job.nextRunAt, job.timeZone) })}
                  </span>
                ) : (
                  !job.hookEnabled && (
                    <span className="row-meta">{t('Nothing starts it yet: turn on its web address.')}</span>
                  )
                )}
                {job.lastRunId && (
                  <Link href={runPath(job.lastRunId)} className="badge mono">
                    {t('last run')}
                  </Link>
                )}
                {job.lastError && (
                  <span className="row-meta scheduled-job-why">
                    {t('The last start failed: {reason}', { reason: tServer(job.lastError) })}
                  </span>
                )}
                {job.pausedReason && (
                  <span className="row-meta scheduled-job-why">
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
                <button
                  type="button"
                  className="btn btn-sm btn-ghost"
                  aria-label={t('Edit the job {name}', { name: job.name })}
                  disabled={busyId === job.id}
                  onClick={() => openForm(job)}
                >
                  {t('Edit')}
                </button>
                <button
                  type="button"
                  className="btn btn-sm btn-ghost"
                  aria-label={t('Web address of "{name}"', { name: job.name })}
                  disabled={busyId === job.id}
                  onClick={() => setHookId(job.id)}
                >
                  {t('Web address')}
                </button>
                {job.pausedReason ? (
                  <Select
                    className="input scheduled-job-mode-select"
                    aria-label={t('Re-enable {name} with a permission mode', { name: job.name })}
                    value={waking?.id === job.id ? waking.mode : ''}
                    disabled={busyId === job.id}
                    onChange={(chosen) => setWaking({ id: job.id, mode: chosen as CronPermissionMode })}
                  >
                    <option value="" disabled>
                      {t('Enable as…')}
                    </option>
                    {CRON_MODES.map((mode) => (
                      <option key={mode} value={mode}>
                        {modeLabel(mode)}
                      </option>
                    ))}
                  </Select>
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
              {waking?.id === job.id && (
                <div className="scheduled-job-wake" role="group" aria-label={modeLabel(waking.mode)}>
                  <p className="muted small">{modeHint(waking.mode)}</p>
                  <button
                    type="button"
                    className="btn btn-sm btn-primary"
                    disabled={busyId === job.id}
                    onClick={() => void handleToggleEnabled(job, waking.mode)}
                  >
                    {busyId === job.id ? t('One moment…') : t('Turn it on')}
                  </button>
                  <button type="button" className="btn btn-sm btn-ghost" onClick={() => setWaking(null)}>
                    {t('Cancel')}
                  </button>
                </div>
              )}
              {(job.lastRunId || job.lastError) && <JobStarts job={job} />}
            </li>
          ))}
        </ul>
      )}
      {hookJob && (
        <JobHookDialog
          key={hookJob.id}
          job={hookJob}
          onChange={replaceJob}
          onClose={() => {
            setHookId(null);
            // It may have been called meanwhile.
            void loadJobs();
          }}
        />
      )}
    </section>
  );
}
