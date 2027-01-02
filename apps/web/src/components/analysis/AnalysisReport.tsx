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
import { type FormEvent, type ReactNode, useId, useState } from 'react';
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
  const [withOlder, setWithOlder] = useState(olderShown);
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

  const leave = (f: AnalysisFinding, reason: string) =>
    void act(async () => {
      const body = f.hidden ? { hidden: false } : { hidden: true, reason };
      onChanged(await api<Analysis>(`${url}/findings/${f.id}`, 'PATCH', body));
      toastInfo(
        f.hidden
          ? t('It is back among the findings.')
          : t('It stays as it is. You find it at the end of the report.'),
      );
    });
  const list = (findings: readonly AnalysisFinding[]) => (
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
  );

  const limit = reportLimit(report);
  const alarms = report.findings.filter((f) => f.falseAlarm);
  const leftAlone = report.findings.filter((f) => f.hidden && !f.falseAlarm);
  const standing = report.findings.filter((f) => !f.hidden && !f.falseAlarm);
  const older = standing.filter((f) => f.fresh === false).length;
  const wanted = withOlder ? standing : standing.filter((f) => f.fresh !== false);
  const ideas = newFirst(wanted.filter((f) => f.area === 'ideas'));
  const visible = newFirst(wanted.filter((f) => f.area !== 'ideas'));
  const areas = DEEP_TOPICS.filter((a) => visible.some((f) => f.area === a));
  const inArea = area !== null && areas.includes(area) ? area : null;
  const shown = visible.filter((f) => !inArea || f.area === inArea);
  const left = visible.filter(canStart);
  const pickable = [...shown, ...(inArea ? [] : ideas)].filter(canStart);
  const urgentLeft = left.filter((f) => f.level === 'urgent');
  const chosen = [...left, ...ideas.filter(canStart)].filter((f) => picked?.has(f.id));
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
      onLeave={(reason) => leave(f, reason)}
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
          visible={visible}
          report={report}
          earlier={comparable(report, analyses)}
          areas={areas}
          area={inArea}
          onArea={setArea}
          onOpen={onOpen}
        />
      )}

      {older > 0 && (
        <button
          type="button"
          className="btn btn-sm analysis-older"
          onClick={() => {
            setWithOlder(!withOlder);
            keepOlder(!withOlder);
          }}
        >
          {withOlder
            ? t('Hide the older ones ({n})', { n: older })
            : t('Show the older ones ({n})', { n: older })}
        </button>
      )}

      {picked ? (
        <SelectBar
          count={chosen.length}
          label={t('Selected findings')}
          onSelectAll={() => setPicked(new Set([...picked, ...pickable.map((f) => f.id)]))}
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
        (inArea || pickable.length > 1) && (
          <div className="analysis-list-head">
            {inArea && (
              <>
                <strong>{AREA_TEXT[inArea]}</strong>
                <button type="button" className="btn btn-sm btn-ghost" onClick={() => setArea(null)}>
                  {t('Show all')}
                </button>
              </>
            )}
            {pickable.length > 1 && (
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
            {list(findings)}
          </section>
        );
      })}

      {ideas.length > 0 && !inArea && (
        <section className="analysis-level">
          <h3>
            {t('Suggestions')} <span className="muted">{ideas.length}</span>
          </h3>
          <p className="muted small">
            {t(
              'Nothing is wrong here. These could make the project better, so they do not count as findings.',
            )}
          </p>
          {list(ideas)}
        </section>
      )}

      {!picked && (
        <>
          <Aside
            title={t('Left as they are')}
            about={t('You decided to leave these. They do not count, and later reports keep them here.')}
            findings={leftAlone}
            row={row}
          />
          <Aside
            title={t('False alarms')}
            about={t(
              'Nothing can happen here, as far as the agent or you can tell. They do not count, and no agent starts on them.',
            )}
            findings={alarms}
            row={row}
          />
        </>
      )}
    </div>
  );
}

const OLDER_KEY = 'emberline.analysis.older';
/** Shown until the person hides them, on this device. */
const olderShown = (): boolean => {
  try {
    return localStorage.getItem(OLDER_KEY) !== 'hidden';
  } catch {
    return true;
  }
};
const keepOlder = (shown: boolean) => {
  try {
    if (shown) localStorage.removeItem(OLDER_KEY);
    else localStorage.setItem(OLDER_KEY, 'hidden');
  } catch {
    // It holds until the page is left.
  }
};

const newFirst = (findings: readonly AnalysisFinding[]): AnalysisFinding[] =>
  [...findings].sort((a, b) => Number(a.fresh === false) - Number(b.fresh === false));

/** A closed list at the end of the report, for what does not count. */
function Aside({
  title,
  about,
  findings,
  row,
}: {
  title: string;
  about: string;
  findings: readonly AnalysisFinding[];
  row: (finding: AnalysisFinding) => ReactNode;
}) {
  const [open, setOpen] = useState(false);
  if (findings.length === 0) return null;
  return (
    <section className="analysis-level">
      <h3>
        <button type="button" className="analysis-alarms" aria-expanded={open} onClick={() => setOpen(!open)}>
          <ChevronDown className="icon" aria-hidden />
          {title} <span className="muted">{findings.length}</span>
        </button>
      </h3>
      {open && (
        <>
          <p className="muted small">{about}</p>
          <div className="analysis-card">{findings.map(row)}</div>
        </>
      )}
    </section>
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
  onLeave,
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
  onLeave: (reason: string) => void;
  onJudge: () => void;
}) {
  const id = useId();
  /** Why it stays as it is, while that is written. */
  const [reason, setReason] = useState<string | null>(null);
  const place = findingPlace(f);
  // Strangers may read it there: said before, and in the button.
  const exposes = f.sensitive && issues?.public !== false;
  const startable = canStart(f);
  // What to do says nothing where there is nothing to do.
  const inShort = !f.falseAlarm
    ? f.hidden
      ? f.leftReason
      : findingText(f, f.fix)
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
            <strong>
              {f.fresh && <span className="analysis-new">{t('New')}</span>} {findingText(f, f.problem)}
            </strong>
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
            {!f.falseAlarm && reason === null && (
              <button
                type="button"
                className={`btn btn-sm${f.hidden ? '' : ' btn-ghost'}`}
                disabled={busy}
                onClick={() => (f.hidden ? onLeave('') : setReason(''))}
              >
                {f.hidden ? t('Take it up again') : t('Leave as it is')}
              </button>
            )}
          </div>
          {reason !== null && !f.hidden && (
            <form
              className="analysis-leave"
              onSubmit={(event: FormEvent) => {
                event.preventDefault();
                onLeave(reason.trim());
              }}
            >
              <label htmlFor={`${id}-why`}>{t('Why does it stay? (optional)')}</label>
              <input
                id={`${id}-why`}
                className="input"
                autoFocus
                maxLength={300}
                value={reason}
                onChange={(event) => setReason(event.target.value)}
              />
              <div className="actions">
                <button type="submit" className="btn btn-sm btn-primary" disabled={busy}>
                  {t('Leave as it is')}
                </button>
                <button type="button" className="btn btn-sm btn-ghost" onClick={() => setReason(null)}>
                  {t('Cancel')}
                </button>
              </div>
            </form>
          )}
        </div>
      )}
    </article>
  );
}
