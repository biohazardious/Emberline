import {
  RELEASE_VERSION,
  type GitPageStatus,
  type ReleaseDraft,
  type ReleaseJob,
  type StartReleaseBody,
} from '@emberline/protocol';
import { useQueryClient } from '@tanstack/react-query';
import { Check, CircleDashed, LoaderCircle, Minus, X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { api, ApiRequestError } from '../../api';
import {
  canUndoPromote,
  factoryMergesWaitText,
  releaseBlockedText,
  releaseChecksText,
  releasePlan,
  releaseStepText,
  releaseSummaryText,
  suggestedVersion,
} from '../../gitPage';
import { Disclosure } from '../ui';
import { GitProblemBanner, type Problem, problemOf } from './GitStatusStrip';
import { t, tServer } from '../../i18n';

const STEP_ICON = {
  pending: CircleDashed,
  running: LoaderCircle,
  done: Check,
  skipped: Minus,
  failed: X,
} as const;

/** The same for who cannot see the icon. */
const STEP_STATUS = {
  pending: t('not started'),
  running: t('running'),
  done: t('done'),
  skipped: t('skipped'),
  failed: t('failed'),
} as const;

/** A job's steps with their statuses and details, in the order they run. */
function JobSteps({ job, status }: { job: ReleaseJob; status: GitPageStatus }) {
  return (
    <ol className="git-release-steps" aria-label={t('Release progress')}>
      {job.steps.map((step) => {
        const Icon = STEP_ICON[step.status];
        return (
          <li key={step.name} className={`git-release-step git-release-step-${step.status}`}>
            <Icon className={`icon${step.status === 'running' ? ' icon-spin' : ''}`} aria-hidden />
            <span>
              {releaseStepText(step.name, status, job.version, job.working)}
              <span className="sr-only"> ({STEP_STATUS[step.status]})</span>
              {step.detail && <span className="muted small"> {tServer(step.detail)}</span>}
            </span>
          </li>
        );
      })}
    </ol>
  );
}

interface ReleaseForm {
  version: string;
  notes: string;
  /** The draft the fields were last filled from, and its version and notes: told apart from the person's edits. */
  appliedAt: string | null;
  appliedVersion: string;
  appliedNotes: string;
}

const seedFrom = (draft: ReleaseDraft | null, suggestion: string): ReleaseForm => {
  const ready = draft?.status === 'ready' ? draft : null;
  const version = ready?.version ?? suggestion;
  return {
    version,
    notes: ready?.notes ?? '',
    appliedAt: ready?.at ?? null,
    appliedVersion: version,
    appliedNotes: ready?.notes ?? '',
  };
};

const formKey = (projectId: string) => `emberline.git.release.${projectId}`;
function readForm(projectId: string): ReleaseForm | null {
  try {
    const raw = window.sessionStorage.getItem(formKey(projectId));
    return raw ? (JSON.parse(raw) as ReleaseForm) : null;
  } catch {
    return null;
  }
}
function clearForm(projectId: string): void {
  try {
    window.sessionStorage.removeItem(formKey(projectId));
  } catch {
    // Nothing stored, nothing to clear.
  }
}
// Which finished job already reset the form, so that opening the tab again does not reset the next edits.
const endedKey = (projectId: string) => `emberline.git.release.ended.${projectId}`;
function endedJobOf(projectId: string): string | null {
  try {
    return window.sessionStorage.getItem(endedKey(projectId));
  } catch {
    return null;
  }
}
function markEnded(projectId: string, jobId: string): void {
  try {
    window.sessionStorage.setItem(endedKey(projectId), jobId);
  } catch {
    // Without storage the form is reset again when the tab is opened.
  }
}
function writeForm(projectId: string, form: ReleaseForm): void {
  try {
    window.sessionStorage.setItem(formKey(projectId), JSON.stringify(form));
  } catch {
    // Without storage the edits only last while the tab is open.
  }
}

/** The release tab: what a release carries, the version and notes, the plan, and the job's progress. */
export function GitReleaseTab({ projectId, status }: { projectId: string; status: GitPageStatus }) {
  const client = useQueryClient();
  const base = `/api/projects/${projectId}/git`;
  const { releaseJob: job, releaseDraft: draft, releaseSummary: summary } = status;
  const suggestion = suggestedVersion(status.latestTag);
  const [form, setForm] = useState<ReleaseForm>(() => readForm(projectId) ?? seedFrom(draft, suggestion));
  const { version, notes } = form;
  const [mode, setMode] = useState<StartReleaseBody['mode']>('publish');
  const [problem, setProblem] = useState<Problem | null>(null);
  const [busy, setBusy] = useState(false);
  // Set when Retry answered `restart_needed`: the failed job is then replaced by a new start.
  const [restart, setRestart] = useState(false);

  // The person's edits outlive a tab switch, except the form a finished release reset (see below).
  const fresh = useRef<ReleaseForm | null>(null);
  useEffect(() => {
    if (form !== fresh.current) writeForm(projectId, form);
  }, [projectId, form]);

  // A release that is over leaves nothing to carry on: the next one starts from the new suggestion,
  // not from the version and notes of the last. A draft already shown counts as applied.
  const newDraft = draft?.status === 'ready' && draft.at !== form.appliedAt ? draft : null;
  const latestRef = useRef({ suggestion, draftAt: draft?.at ?? null, newDraft });
  latestRef.current = { suggestion, draftAt: draft?.at ?? null, newDraft };
  const jobId = job?.id ?? null;
  const jobEnded = job?.state === 'done' || job?.state === 'undone';
  useEffect(() => {
    if (!jobId || !jobEnded || endedJobOf(projectId) === jobId) return;
    markEnded(projectId, jobId);
    clearForm(projectId);
    const { suggestion: nextSuggestion, draftAt } = latestRef.current;
    const next: ReleaseForm = {
      version: nextSuggestion,
      notes: '',
      appliedAt: draftAt,
      appliedVersion: nextSuggestion,
      appliedNotes: '',
    };
    fresh.current = next;
    setForm(next);
  }, [projectId, jobId, jobEnded]);

  // A new draft fills the fields only while the person has edited neither the notes nor the version;
  // otherwise it waits behind "Use new draft", so a draft that finishes late never overwrites their text.
  const newDraftAt = newDraft?.at ?? null;
  const untouched = form.notes === form.appliedNotes && form.version === form.appliedVersion;
  useEffect(() => {
    const currentDraft = latestRef.current.newDraft;
    if (currentDraft && untouched) setForm(seedFrom(currentDraft, latestRef.current.suggestion));
  }, [newDraftAt, untouched]);
  useEffect(() => setRestart(false), [jobId]);

  const act = async (work: () => Promise<unknown>) => {
    setBusy(true);
    setProblem(null);
    try {
      await work();
    } catch (e) {
      const p = problemOf(e);
      if (e instanceof ApiRequestError && e.code === 'head_moved')
        p.text = t(
          '{workingBranch} has new commits since this page loaded. Review the summary again before you release.',
          { workingBranch: status.workingBranch },
        );
      setProblem(p);
      if (e instanceof ApiRequestError && e.code === 'restart_needed') setRestart(true);
    } finally {
      // After a refusal too: the page must show the tip the server now has.
      await client.invalidateQueries({ queryKey: ['git', projectId] });
      setBusy(false);
    }
  };

  const working = status.workingBranch;
  const separate = working !== status.defaultBranch;
  const separateMode = separate ? mode : 'publish';
  const versionText = version.trim();
  const versionOk = RELEASE_VERSION.test(versionText);
  const blocked =
    releaseBlockedText(status) ?? (summary.head === null ? t('The working branch has no commits.') : null);
  const drafting = draft?.status === 'drafting';
  const stale = draft?.status === 'ready' && draft.head !== summary.head;
  const start = (mode: StartReleaseBody['mode']) => {
    if (summary.head === null) return;
    const head = summary.head;
    void act(() =>
      api(`${base}/release`, 'POST', {
        mode,
        ...(mode === 'publish' ? { version: versionText, notes } : {}),
        head,
      } satisfies StartReleaseBody),
    );
  };

  const jobOpen = job !== null && !restart && (job.state === 'running' || job.state === 'failed');
  const jobPanel = job && (
    <section className="panel git-release-job" aria-label={t('Release job')}>
      <h3>
        {job.mode === 'publish' ? t('Release {version}', { version: job.version ?? '' }) : t('Promote')}{' '}
        <span className="muted small">
          {job.state === 'running'
            ? t('running')
            : job.state === 'failed'
              ? t('failed')
              : job.state === 'done'
                ? t('done')
                : t('undone')}
        </span>
      </h3>
      <JobSteps job={job} status={status} />
      {job.state === 'running' && factoryMergesWaitText(status, job.working) && (
        <p className="muted small">{factoryMergesWaitText(status, job.working)}</p>
      )}
      {job.error && (
        <div className="banner banner-error" role="alert">
          {tServer(job.error)}
        </div>
      )}
      {job.state === 'done' && job.releaseUrl && (
        <p>
          <a href={job.releaseUrl} target="_blank" rel="noreferrer">
            {t('Release {version} on the forge', { version: job.version ?? '' })}
          </a>
        </p>
      )}
      {job.state === 'failed' && !restart && (
        <div className="git-release-actions">
          <button
            type="button"
            className="btn"
            disabled={busy}
            onClick={() => void act(() => api(`${base}/release/retry`, 'POST'))}
          >
            {t('Retry')}
          </button>
          {canUndoPromote(job) && (
            <button
              type="button"
              className="btn btn-ghost"
              disabled={busy}
              onClick={() => void act(() => api(`${base}/release/undo-promote`, 'POST'))}
            >
              {t('Undo promote')}
            </button>
          )}
        </div>
      )}
    </section>
  );

  // Beside the buttons: those of a release that goes on are at the top, the one that starts it is at the end.
  const banner = problem && <GitProblemBanner projectId={projectId} problem={problem} />;
  const step = job?.state === 'running' && job.steps.find((s) => s.status === 'running');
  const jobTitle =
    job && (job.mode === 'publish' ? t('Release {version}', { version: job.version ?? '' }) : t('Promote'));
  return (
    <div className="git-release">
      {/* Always there: a screen reader reads only what comes into a region it knows. */}
      <p className="sr-only" role="status">
        {step
          ? releaseStepText(step.name, status, job.version, job.working)
          : job?.state === 'done' && `${jobTitle}: ${t('done')}`}
      </p>
      <p className="sr-only" role="status">
        {separateMode === 'publish' &&
          (drafting
            ? t('Drafting…')
            : newDraft
              ? t('A new draft is ready.')
              : draft?.status === 'ready' && t('The draft is in the release notes.'))}
      </p>
      {jobOpen && banner}
      {jobPanel}
      {!jobOpen && (
        <>
          <section aria-label={t('Summary')}>
            <p>
              <strong>{releaseSummaryText(status)}</strong>
            </p>
            <p className="muted small">{releaseChecksText(status)}</p>
          </section>

          {/* Promote only makes no release: no version, no notes and no draft of them. */}
          {separateMode === 'publish' && (
            <>
              <label className="git-release-field">
                <span>{t('Version')}</span>
                <input
                  className="input mono"
                  aria-label={t('Version')}
                  value={version}
                  onChange={(e) => setForm({ ...form, version: e.target.value })}
                />
              </label>
              {!versionOk && (
                <p className="muted small" role="alert">
                  {t('A version looks like v1.2.3 (or 1.2.3, with an optional pre-release such as -rc.1).')}
                </p>
              )}

              <label className="git-release-field">
                <span>{t('Release notes')}</span>
                <textarea
                  className="input wizard-textarea"
                  rows={10}
                  aria-label={t('Release notes')}
                  value={notes}
                  onChange={(e) => setForm({ ...form, notes: e.target.value })}
                />
              </label>
              <div className="git-release-actions">
                <button
                  type="button"
                  className="btn btn-sm"
                  disabled={busy || drafting || summary.head === null}
                  onClick={() => void act(() => api(`${base}/release/draft`, 'POST'))}
                >
                  {t('Draft notes')}
                </button>
                {drafting && (
                  <span className="muted small">
                    <LoaderCircle className="icon icon-spin" aria-hidden /> {t('Drafting…')}
                  </span>
                )}
              </div>
              {draft?.status === 'failed' && (
                <p className="muted small" role="alert">
                  {t('The draft failed: {error}', { error: draft.error ?? t('no reason was given.') })}
                </p>
              )}
              {newDraft && (
                <p className="small">
                  {t('A new draft is ready.')}{' '}
                  <button
                    type="button"
                    className="btn btn-sm"
                    onClick={() => setForm(seedFrom(newDraft, suggestion))}
                  >
                    {t('Use new draft')}
                  </button>
                </p>
              )}
              {stale && (
                <p className="muted small">
                  {t('The draft was written for an older tip of {working}.', { working })}
                </p>
              )}
            </>
          )}

          {separate && (
            <fieldset className="git-release-mode">
              <legend className="sr-only">{t('What to do')}</legend>
              <label>
                <input
                  type="radio"
                  name="release-mode"
                  checked={mode === 'publish'}
                  onChange={() => setMode('publish')}
                />{' '}
                {t('Approve and publish')}
              </label>
              <label>
                <input
                  type="radio"
                  name="release-mode"
                  checked={mode === 'promote_only'}
                  onChange={() => setMode('promote_only')}
                />{' '}
                {t('Promote only')}
              </label>
            </fieldset>
          )}

          <Disclosure label={t('What happens')}>
            <ol className="git-release-plan" aria-label={t('What happens')}>
              {releasePlan(status, separateMode, versionOk ? versionText : null).map((l) => (
                <li key={l.name}>{l.text}</li>
              ))}
            </ol>
            {factoryMergesWaitText(status) && <p className="muted small">{factoryMergesWaitText(status)}</p>}
          </Disclosure>

          {blocked && <p className="muted small">{blocked}</p>}
          {banner}
          <div className="git-release-actions">
            <button
              type="button"
              className="btn btn-primary"
              disabled={busy || blocked !== null || (separateMode === 'publish' && !versionOk)}
              onClick={() => start(separateMode)}
            >
              {separateMode === 'publish' ? t('Approve and publish') : t('Promote only')}
            </button>
          </div>
        </>
      )}
    </div>
  );
}
