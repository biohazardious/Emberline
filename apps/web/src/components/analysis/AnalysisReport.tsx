import {
  type Analysis,
  type AnalysisArea,
  type AnalysisFinding,
  type AnalysisIssues,
  type AnalysisSummary,
  DEEP_TOPICS,
  FINDING_LEVELS,
  type TicketStatus,
} from '@emberline/protocol';
import { ChevronDown, ExternalLink, ListPlus, Play } from 'lucide-react';
import { useId, useState } from 'react';
import { Link } from 'wouter';
import { api, errorMessage } from '../../api';
import {
  AREA_TEXT,
  canStart,
  comparable,
  findingPlace,
  findingText,
  LEVEL_TEXT,
  replacements,
  reportLimit,
  reportNote,
  reportTitle,
  stepName,
  taskText,
} from '../../analysisText';
import { columnLabel } from '../../boardColumns';
import { useApi } from '../../hooks/useApi';
import { t, tServer } from '../../i18n';
import { projectPath, taskPath } from '../../projectPaths';
import { projectSettingsPath } from '../../projectSettingsSections';
import { toastError, toastInfo } from '../../toast';
import { SelectAction, SelectBar } from '../ui/SelectBar';
import { AnalysisCharts } from './AnalysisCharts';

/** What an analysis found: the short version first, the rest of a finding when it is pressed. */
export function AnalysisReport({
  projectId,
  report,
  analyses,
  onOpen,
  onRetry,
  onChanged,
}: {
  projectId: string;
  report: Analysis;
  analyses: readonly AnalysisSummary[];
  onOpen: (id: number) => void;
  onRetry: () => Promise<void>;
  onChanged: (report: Analysis) => void;
}) {
  const url = `/api/projects/${projectId}/analyses/${report.id}`;
  const issues = useApi<AnalysisIssues>(`/api/projects/${projectId}/analysis-issues`, false).data;
  const [area, setArea] = useState<AnalysisArea | null>(null);
  const [open, setOpen] = useState<number | null>(null);
  const [withHidden, setWithHidden] = useState(false);
  const [withAlarms, setWithAlarms] = useState(false);
  /** Null: nothing is being picked. */
  const [picked, setPicked] = useState<ReadonlySet<number> | null>(null);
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
  const change = (method: 'POST' | 'PATCH', path: string, body?: unknown) =>
    act(async () => onChanged(await api<Analysis>(`${url}${path}`, method, body)));
  const makeTasks = (findings: readonly AnalysisFinding[], start: boolean) =>
    void act(async () => {
      const body = { findings: findings.map((f) => f.id), start };
      onChanged(await api<Analysis>(`${url}/tasks`, 'POST', body));
      setPicked(null);
    });
  const judge = (f: AnalysisFinding) =>
    void act(async () => {
      onChanged(await api<Analysis>(`${url}/findings/${f.id}`, 'PATCH', { falseAlarm: !f.falseAlarm }));
      toastInfo(
        f.falseAlarm
          ? t('It is back among the findings.')
          : t('It is now with the false alarms at the end of the report.'),
      );
    });

  const limit = reportLimit(report);
  const notHidden = report.findings.filter((f) => !f.hidden);
  const hidden = report.findings.length - notHidden.length;
  const visible = notHidden.filter((f) => !f.falseAlarm);
  const areas = DEEP_TOPICS.filter((a) => visible.some((f) => f.area === a));
  const inArea = area !== null && areas.includes(area) ? area : null;
  const inView = (withHidden ? report.findings : notHidden).filter((f) => !inArea || f.area === inArea);
  const shown = inView.filter((f) => !f.falseAlarm);
  const alarms = inView.filter((f) => f.falseAlarm);
  const left = visible.filter(canStart);
  const urgentLeft = left.filter((f) => f.level === 'urgent');
  const chosen = left.filter((f) => picked?.has(f.id));
  const row = (f: AnalysisFinding) => (
    <Finding
      key={f.id}
      projectId={projectId}
      finding={f}
      issues={issues}
      open={open === f.id}
      busy={busy}
      onToggle={() => setOpen(open === f.id ? null : f.id)}
      onTask={(start) => makeTasks([f], start)}
      onIssue={(publicOk) => void change('POST', `/findings/${f.id}/issue`, { publicOk })}
      onHide={() => void change('PATCH', `/findings/${f.id}`, { hidden: !f.hidden })}
      onJudge={() => judge(f)}
    />
  );

  return (
    <div className="analysis-report">
      <section className="analysis-summary">
        <div>
          <h2>{reportTitle(report)}</h2>
          <p className="muted">{reportNote(report)}</p>
          {limit !== null && (
            <p className="muted small">
              {limit === 1
                ? t('Limit: 1 new finding for each topic an agent reads.')
                : t('Limit: {n} new findings for each topic an agent reads.', { n: limit })}{' '}
              <Link href={projectSettingsPath(projectId, 'analysis')}>{t('Change')}</Link>
            </p>
          )}
        </div>
        <div className="analysis-start">
          {left.length > 1 && left.length > urgentLeft.length && (
            <button
              type="button"
              className={`btn${urgentLeft.length === 0 ? ' btn-primary' : ''}`}
              disabled={busy}
              onClick={() => makeTasks(left, true)}
            >
              {t('Start all {n}', { n: left.length })}
            </button>
          )}
          {urgentLeft.length > 0 && (
            <button
              type="button"
              className="btn btn-primary"
              disabled={busy}
              onClick={() => makeTasks(urgentLeft, true)}
            >
              {urgentLeft.length === 1
                ? t('Start the urgent one')
                : t('Start the {n} urgent ones', { n: urgentLeft.length })}
            </button>
          )}
        </div>
      </section>

      <Unfinished report={report} busy={busy} onRetry={() => void act(onRetry)} />
      <InPlaceOf report={report} />
      <Work
        projectId={projectId}
        report={report}
        busy={busy}
        onLeave={() => void change('POST', '/tasks/leave')}
      />

      {visible.length > 0 && (
        <AnalysisCharts
          report={report}
          earlier={comparable(report, analyses)}
          areas={areas}
          area={inArea}
          onArea={setArea}
          onOpen={onOpen}
        />
      )}

      {picked ? (
        <SelectBar
          count={chosen.length}
          label={t('Selected findings')}
          onSelectAll={() => setPicked(new Set([...picked, ...shown.filter(canStart).map((f) => f.id)]))}
          onDone={() => setPicked(null)}
        >
          <SelectAction
            label={t('Start')}
            icon={<Play className="icon" aria-hidden />}
            disabled={busy || chosen.length === 0}
            onClick={() => makeTasks(chosen, true)}
          />
          <SelectAction
            label={t('Only make tasks')}
            icon={<ListPlus className="icon" aria-hidden />}
            disabled={busy || chosen.length === 0}
            onClick={() => makeTasks(chosen, false)}
          />
        </SelectBar>
      ) : (
        (inArea || left.length > 1) && (
          <div className="analysis-list-head">
            {inArea && (
              <>
                <strong>{AREA_TEXT[inArea]}</strong>
                <button type="button" className="btn btn-sm btn-ghost" onClick={() => setArea(null)}>
                  {t('Show all')}
                </button>
              </>
            )}
            {left.length > 1 && (
              <button type="button" className="btn btn-sm" onClick={() => setPicked(new Set())}>
                {t('Select')}
              </button>
            )}
          </div>
        )
      )}

      {FINDING_LEVELS.map((level) => {
        const findings = shown.filter((f) => f.level === level);
        if (findings.length === 0) return null;
        return (
          <section key={level} className="analysis-level">
            <h3>
              <span className={`analysis-dot analysis-dot-${level}`}>{LEVEL_TEXT[level]}</span>{' '}
              <span className="muted">{findings.length}</span>
            </h3>
            <div className="analysis-card">
              {findings.map((f) =>
                picked ? (
                  <Choice
                    key={f.id}
                    finding={f}
                    checked={picked.has(f.id) && canStart(f)}
                    onChange={() => {
                      const next = new Set(picked);
                      if (!next.delete(f.id)) next.add(f.id);
                      setPicked(next);
                    }}
                  />
                ) : (
                  row(f)
                ),
              )}
            </div>
          </section>
        );
      })}

      {alarms.length > 0 && !picked && (
        <section className="analysis-level">
          <h3>
            <button
              type="button"
              className="analysis-alarms"
              aria-expanded={withAlarms}
              onClick={() => setWithAlarms(!withAlarms)}
            >
              <ChevronDown className="icon" aria-hidden />
              {t('False alarms')} <span className="muted">{alarms.length}</span>
            </button>
          </h3>
          {withAlarms && (
            <>
              <p className="muted small">
                {t(
                  'Nothing can happen here, as far as the agent or you can tell. They do not count, and no agent starts on them.',
                )}
              </p>
              <div className="analysis-card">{alarms.map(row)}</div>
            </>
          )}
        </section>
      )}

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

/** How far the tasks of the findings are, and a way to keep the rest from starting. */
function Work({
  projectId,
  report,
  busy,
  onLeave,
}: {
  projectId: string;
  report: Analysis;
  busy: boolean;
  onLeave: () => void;
}) {
  const tasks = report.findings.flatMap((f) => f.task ?? []);
  if (tasks.length === 0) return null;
  const queued = tasks.filter((task) => task.queued).length;
  const count = (status: TicketStatus) =>
    tasks.filter((x) => x.status === status && !x.queued && !x.needsYou).length;
  const states: [string, number][] = [
    [t('Not started'), count('backlog') + count('ready')],
    [t('Next in line'), queued],
    [t('Needs you'), tasks.filter((x) => x.needsYou).length],
    [columnLabel('in_progress'), count('in_progress')],
    [columnLabel('review'), count('review')],
    [columnLabel('done'), count('done')],
  ];
  return (
    <section className="analysis-work" aria-label={t('Tasks')}>
      <p>
        {states.map(
          ([name, n]) =>
            n > 0 && (
              <span key={name}>
                <span className="muted">{name}</span> <strong>{n}</strong>
              </span>
            ),
        )}
        <Link href={projectPath(projectId)}>{t('Open board')}</Link>
        {queued > 0 && (
          <button type="button" className="btn btn-sm btn-ghost" disabled={busy} onClick={onLeave}>
            {t('Do not start the rest')}
          </button>
        )}
      </p>
      {queued > 0 && report.dayLimit && (
        <p className="muted small">
          {t("This project's agents reached their limit for a day. The rest starts by itself later.")}
        </p>
      )}
    </section>
  );
}

function Choice({
  finding: f,
  checked,
  onChange,
}: {
  finding: AnalysisFinding;
  checked: boolean;
  onChange: () => void;
}) {
  const possible = canStart(f);
  return (
    <label className="analysis-choice">
      <input type="checkbox" checked={checked} disabled={!possible} onChange={onChange} />
      <span>
        <strong>{findingText(f, f.problem)}</strong>
        <span className="muted">{findingText(f, f.fix)}</span>
      </span>
      {!possible && f.task && <span className="muted small">{taskText(f.task)}</span>}
    </label>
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

/** The parts that another agent did than the one asked first, and why. */
function InPlaceOf({ report }: { report: Analysis }) {
  const swaps = replacements(report.steps);
  if (report.state === 'running' || swaps.length === 0) return null;
  return (
    <section className="banner banner-warn">
      {swaps.map(({ parts, by, instead, reasons }) => (
        <div key={parts}>
          <p>
            <strong>{t('{parts}: {by} did this instead of {instead}.', { parts, by, instead })}</strong>
          </p>
          {reasons.map((why) => (
            <p key={why} className="muted small">
              {tServer(why)}
            </p>
          ))}
        </div>
      ))}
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
  onJudge,
}: {
  projectId: string;
  finding: AnalysisFinding;
  issues: AnalysisIssues | undefined;
  open: boolean;
  busy: boolean;
  onToggle: () => void;
  onTask: (start: boolean) => void;
  onIssue: (publicOk: boolean) => void;
  onHide: () => void;
  onJudge: () => void;
}) {
  const id = useId();
  const place = findingPlace(f);
  // Strangers may read it there: said before, and in the button.
  const exposes = f.sensitive && issues?.public !== false;
  const startable = canStart(f);
  // What to do says nothing where there is nothing to do.
  const inShort = !f.falseAlarm
    ? findingText(f, f.fix)
    : f.alarmReason
      ? tServer(f.alarmReason)
      : f.judge === 'person'
        ? t('You called it a false alarm.')
        : null;
  const task = f.task && (
    <Link className="analysis-made" href={taskPath(projectId, f.task.id)}>
      {f.task.key} <span className={f.task.needsYou ? 'analysis-needs' : 'muted'}>{taskText(f.task)}</span>
    </Link>
  );
  const start = (className: string) =>
    startable && (
      <button
        type="button"
        className={`btn btn-sm ${className}`}
        disabled={busy}
        onClick={() => onTask(true)}
      >
        {t('Start')}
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
            {inShort && <span className="muted">{inShort}</span>}
            {f.task && !startable && (
              <span className={`small phone-only ${f.task.needsYou ? 'analysis-needs' : 'muted'}`}>
                {taskText(f.task)}
              </span>
            )}
          </span>
        </button>
        <span className="muted small wide-only">{AREA_TEXT[f.area]}</span>
        {startable ? start('wide-only') : <span className="wide-only">{task}</span>}
      </div>
      {open && (
        <div className="analysis-finding-more" id={id}>
          <p>{findingText(f, f.why)}</p>
          {!f.falseAlarm && f.judge === 'agent' && f.alarmReason && (
            <p>
              {t(
                'The agent takes this for a false alarm. It stays here until you decide, because it could be a real password or key.',
              )}
            </p>
          )}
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
          {!f.falseAlarm && !f.issue && issues?.provider && exposes && (
            <p className="analysis-warning small">
              {issues.public
                ? t('This repository is public. In an issue, everyone reads of the hole before it is fixed.')
                : t(
                    'If this repository is public, everyone reads of the hole in an issue before it is fixed.',
                  )}
            </p>
          )}
          <div className="actions">
            {start('phone-only')}
            {task ??
              (startable && (
                <button type="button" className="btn btn-sm" disabled={busy} onClick={() => onTask(false)}>
                  {t('Only make a task')}
                </button>
              ))}
            {f.issue ? (
              <a className="btn btn-sm" href={f.issue.url} target="_blank" rel="noreferrer">
                <ExternalLink className="icon" aria-hidden /> {t('Issue #{n}', { n: f.issue.number })}
              </a>
            ) : (
              !f.falseAlarm &&
              issues?.provider && (
                <button type="button" className="btn btn-sm" disabled={busy} onClick={() => onIssue(exposes)}>
                  {exposes
                    ? t('Open {name} issue anyway', { name: issues.provider })
                    : t('Open {name} issue', { name: issues.provider })}
                </button>
              )
            )}
            <button
              type="button"
              className={`btn btn-sm${f.falseAlarm ? '' : ' btn-ghost'}`}
              disabled={busy}
              onClick={onJudge}
            >
              {f.falseAlarm ? t('Not a false alarm') : t('False alarm')}
            </button>
            {(!f.falseAlarm || f.hidden) && (
              <button type="button" className="btn btn-sm btn-ghost" disabled={busy} onClick={onHide}>
                {f.hidden ? t('Show again') : t('Hide')}
              </button>
            )}
          </div>
        </div>
      )}
    </article>
  );
}
