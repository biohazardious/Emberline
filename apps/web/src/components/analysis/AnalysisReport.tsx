import {
  type Analysis,
  type AnalysisArea,
  type AnalysisFinding,
  type AnalysisIssues,
  DEEP_TOPICS,
  FINDING_LEVELS,
} from '@emberline/protocol';
import { Check, ChevronDown, ExternalLink } from 'lucide-react';
import { useId, useState } from 'react';
import { Link } from 'wouter';
import { api, errorMessage } from '../../api';
import {
  AREA_TEXT,
  findingPlace,
  findingText,
  LEVEL_TEXT,
  reportNote,
  reportTitle,
  stepName,
} from '../../analysisText';
import { useApi } from '../../hooks/useApi';
import { t, tServer } from '../../i18n';
import { projectPath, taskPath } from '../../projectPaths';
import { toastError } from '../../toast';

/** What an analysis found: the short version first, the rest of a finding when it is pressed. */
export function AnalysisReport({
  projectId,
  report,
  onRetry,
  onChanged,
}: {
  projectId: string;
  report: Analysis;
  onRetry: () => Promise<void>;
  onChanged: (report: Analysis) => void;
}) {
  const url = `/api/projects/${projectId}/analyses/${report.id}`;
  const issues = useApi<AnalysisIssues>(`/api/projects/${projectId}/analysis-issues`, false).data;
  const [area, setArea] = useState<AnalysisArea | null>(null);
  const [open, setOpen] = useState<number | null>(null);
  const [withHidden, setWithHidden] = useState(false);
  const [busy, setBusy] = useState(false);

  const act = async (action: () => Promise<void>) => {
    setBusy(true);
    try {
      await action();
    } catch (error) {
      toastError(errorMessage(error));
    } finally {
      setBusy(false);
    }
  };
  const change = (method: 'POST' | 'PATCH', path: string, body: unknown) =>
    act(async () => onChanged(await api<Analysis>(`${url}${path}`, method, body)));
  const makeTasks = (findings: readonly AnalysisFinding[]) =>
    void change('POST', '/tasks', { findings: findings.map((f) => f.id) });

  const visible = report.findings.filter((f) => !f.hidden);
  const hidden = report.findings.length - visible.length;
  const areas = DEEP_TOPICS.filter((a) => visible.some((f) => f.area === a));
  const inArea = area !== null && areas.includes(area) ? area : null;
  const shown = (withHidden ? report.findings : visible).filter((f) => !inArea || f.area === inArea);
  const urgent = visible.filter((f) => f.level === 'urgent');
  const urgentLeft = urgent.filter((f) => !f.task);

  return (
    <div className="analysis-report">
      <section className="analysis-summary">
        <div>
          <h2>{reportTitle(report)}</h2>
          <p className="muted">{reportNote(report)}</p>
        </div>
        {urgentLeft.length > 0 ? (
          <button
            type="button"
            className="btn btn-primary"
            disabled={busy}
            onClick={() => makeTasks(urgentLeft)}
          >
            {urgentLeft.length === 1
              ? t('Make a task of the urgent one')
              : t('Make tasks of the {n} urgent ones', { n: urgentLeft.length })}
          </button>
        ) : (
          urgent.length > 0 && (
            <Link className="analysis-made" href={projectPath(projectId)}>
              <Check className="icon" aria-hidden /> {t('The tasks are on the board')}
            </Link>
          )
        )}
      </section>

      <Unfinished report={report} busy={busy} onRetry={() => void act(onRetry)} />

      {areas.length > 1 && (
        <div className="analysis-areas" role="group" aria-label={t('Topic')}>
          {[null, ...areas].map((a) => (
            <button key={a ?? 'all'} type="button" aria-pressed={inArea === a} onClick={() => setArea(a)}>
              {a ? AREA_TEXT[a] : t('All')}{' '}
              <span>{a ? visible.filter((f) => f.area === a).length : visible.length}</span>
            </button>
          ))}
        </div>
      )}

      {FINDING_LEVELS.map((level) => {
        const findings = shown.filter((f) => f.level === level);
        if (findings.length === 0) return null;
        return (
          <section key={level} className={`analysis-level analysis-level-${level}`}>
            <h3>
              {LEVEL_TEXT[level]} <span className="muted">{findings.length}</span>
            </h3>
            <div className="analysis-card">
              {findings.map((f) => (
                <Finding
                  key={f.id}
                  projectId={projectId}
                  finding={f}
                  issues={issues}
                  open={open === f.id}
                  busy={busy}
                  onToggle={() => setOpen(open === f.id ? null : f.id)}
                  onTask={() => makeTasks([f])}
                  onIssue={(publicOk) => void change('POST', `/findings/${f.id}/issue`, { publicOk })}
                  onHide={() => void change('PATCH', `/findings/${f.id}`, { hidden: !f.hidden })}
                />
              ))}
            </div>
          </section>
        );
      })}

      {hidden > 0 && (
        <button
          type="button"
          className="btn btn-sm btn-ghost analysis-hidden"
          onClick={() => setWithHidden(!withHidden)}
        >
          {withHidden
            ? t('Leave out hidden ones')
            : hidden === 1
              ? t('Show 1 hidden finding')
              : t('Show {n} hidden findings', { n: hidden })}
        </button>
      )}
    </div>
  );
}

/** The parts that did not get to the end, with one button to do them again. */
function Unfinished({ report, busy, onRetry }: { report: Analysis; busy: boolean; onRetry: () => void }) {
  const failed = report.steps.filter((s) => s.state === 'failed');
  if (report.state === 'running' || (failed.length === 0 && report.state !== 'stopped')) return null;
  const stopped = report.steps.filter((s) => s.state === 'stopped');
  return (
    <section className="banner banner-warn analysis-unfinished">
      <div>
        {stopped.length > 0 && (
          <p>{t('Stopped before the end. Left out: {list}.', { list: stopped.map(stepName).join(', ') })}</p>
        )}
        {failed.map((step) => (
          <p key={step.topic}>
            <strong>{t('{name} did not work.', { name: stepName(step) })}</strong>{' '}
            {step.error && <span className="muted">{tServer(step.error)}</span>}
          </p>
        ))}
      </div>
      <button type="button" className="btn btn-sm" disabled={busy} onClick={onRetry}>
        {stopped.length > 0 ? t('Continue') : t('Try again')}
      </button>
    </section>
  );
}

function Finding({
  projectId,
  finding: f,
  issues,
  open,
  busy,
  onToggle,
  onTask,
  onIssue,
  onHide,
}: {
  projectId: string;
  finding: AnalysisFinding;
  issues: AnalysisIssues | undefined;
  open: boolean;
  busy: boolean;
  onToggle: () => void;
  onTask: () => void;
  onIssue: (publicOk: boolean) => void;
  onHide: () => void;
}) {
  const id = useId();
  const place = findingPlace(f);
  // Strangers may read it there: said before, and in the button.
  const exposes = f.sensitive && issues?.public !== false;
  const task = (className: string) =>
    f.task ? (
      <Link className={`analysis-made ${className}`} href={taskPath(projectId, f.task.id)}>
        <Check className="icon" aria-hidden /> {f.task.key}
      </Link>
    ) : (
      <button type="button" className={`btn btn-sm ${className}`} disabled={busy} onClick={onTask}>
        {t('Make a task')}
      </button>
    );
  return (
    <article className={`analysis-finding${f.hidden ? ' analysis-finding-hidden' : ''}`}>
      <div className="analysis-finding-row">
        <button
          type="button"
          className="analysis-finding-main"
          aria-expanded={open}
          aria-controls={open ? id : undefined}
          onClick={onToggle}
        >
          <ChevronDown className="icon" aria-hidden />
          <span>
            <strong>{findingText(f, f.problem)}</strong>
            <span className="muted">{findingText(f, f.fix)}</span>
          </span>
        </button>
        <span className="muted small wide-only">{AREA_TEXT[f.area]}</span>
        {task('wide-only')}
      </div>
      {open && (
        <div className="analysis-finding-more" id={id}>
          <p>{findingText(f, f.why)}</p>
          <p className="muted small">
            {f.file && (
              <>
                <Link className="mono" href={projectPath(projectId, 'code', { file: f.file })}>
                  {place}
                </Link>
                <br />
              </>
            )}
            {t('Found by: {name}', { name: f.by })}
            {f.detail && ` · ${f.detail}`}
          </p>
          {!f.issue && issues?.provider && exposes && (
            <p className="analysis-warning small">
              {issues.public
                ? t('This repository is public. In an issue, everyone reads of the hole before it is fixed.')
                : t(
                    'If this repository is public, everyone reads of the hole in an issue before it is fixed.',
                  )}
            </p>
          )}
          <div className="actions">
            {task('phone-only')}
            {f.issue ? (
              <a className="btn btn-sm" href={f.issue.url} target="_blank" rel="noreferrer">
                <ExternalLink className="icon" aria-hidden /> {t('Issue #{n}', { n: f.issue.number })}
              </a>
            ) : (
              issues?.provider && (
                <button type="button" className="btn btn-sm" disabled={busy} onClick={() => onIssue(exposes)}>
                  {exposes
                    ? t('Open {name} issue anyway', { name: issues.provider })
                    : t('Open {name} issue', { name: issues.provider })}
                </button>
              )
            )}
            <button type="button" className="btn btn-sm btn-ghost" disabled={busy} onClick={onHide}>
              {f.hidden ? t('Show again') : t('Hide')}
            </button>
          </div>
        </div>
      )}
    </article>
  );
}
