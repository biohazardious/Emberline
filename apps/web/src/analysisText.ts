import {
  type Analysis,
  type AnalysisArea,
  type AnalysisFinding,
  type AnalysisStep,
  type AnalysisSummary,
  type AnalysisTopic,
  FINDING_LEVELS,
  type FindingLevel,
  isScanTopic,
} from '@emberline/protocol';
import { columnLabel } from './boardColumns';
import { dateLocale, t, tc, tServer } from './i18n';
import { dayName } from './time';

export const TOPIC_TEXT: Record<AnalysisTopic, { name: string; about: string }> = {
  packages: {
    name: t('Vulnerable packages'),
    about: t('Known vulnerabilities in the packages you use'),
  },
  keys: { name: t('Leaked keys'), about: t('Passwords and keys in the code or its history') },
  code: { name: t('Risky code'), about: t('Code patterns that can open a hole') },
  security: { name: t('Security'), about: t('Who can see what, and who can do what') },
  bugs: { name: t('Bugs'), about: t('Places that work wrongly or can crash') },
  ui: { name: t('Design and use'), about: t('Places that confuse, or are hard to use on a phone') },
  speed: { name: t('Speed'), about: t('Places that slow it down or work for nothing') },
  ideas: { name: t('Suggestions'), about: t('What could be added or made simpler') },
};

export const AREA_TEXT: Record<AnalysisArea, string> = {
  security: t('Security'),
  bugs: t('Bugs'),
  ui: t('Design and use'),
  speed: t('Speed'),
  ideas: t('Suggestions'),
};

export const LEVEL_TEXT: Record<FindingLevel, string> = {
  urgent: tc('finding', 'Urgent'),
  important: tc('finding', 'Important'),
  minor: tc('finding', 'Improvement'),
};

export const stepName = (step: AnalysisStep): string =>
  step.topic === 'explain' ? t('Plain words') : TOPIC_TEXT[step.topic].name;

/** The steps that `by` did because those asked before could not; one entry for the same swap. */
export function replacements(
  steps: readonly AnalysisStep[],
): { parts: string; by: string; instead: string; reasons: string[] }[] {
  const swaps = new Map<string, { names: string[]; by: string; instead: string; reasons: string[] }>();
  for (const step of steps) {
    if (step.state !== 'done' || !step.by || !step.passed?.length) continue;
    const instead = [...new Set(step.passed.map((p) => p.name))].join(', ');
    const reasons = [...new Set(step.passed.map((p) => p.why))];
    const key = JSON.stringify([step.by, instead, reasons]);
    const same = swaps.get(key);
    if (same) same.names.push(stepName(step));
    else swaps.set(key, { names: [stepName(step)], by: step.by, instead, reasons });
  }
  return [...swaps.values()].map(({ names, ...swap }) => ({ parts: names.join(', '), ...swap }));
}

export function stepText(step: AnalysisStep): string {
  switch (step.state) {
    case 'waiting':
      return t('Next in line');
    case 'running':
      if (step.topic === 'explain') return t('Explains what was found');
      return isScanTopic(step.topic) ? t('Scans the project') : t('Reads the code');
    case 'failed':
      return t('Did not work');
    case 'stopped':
      return t('Stopped');
    case 'done':
      if (step.topic === 'explain') return t('Done');
      if (step.nothing) return t('Nothing to look at');
      if (step.found === 0) return t('No problems');
      return step.found === 1 ? t('1 finding') : t('{n} findings', { n: step.found });
  }
}

export function progressText(steps: readonly AnalysisStep[]): string {
  const values = {
    n: steps.length,
    done: steps.filter((s) => s.state !== 'waiting' && s.state !== 'running').length,
  };
  return values.n === 1
    ? t('You can close the page. You get a message when it is done.')
    : t('{done} of {n} are done. You can close the page. You get a message when all are.', values);
}

export const countsText = (counts: AnalysisSummary['counts']): string =>
  FINDING_LEVELS.map((level) => `${LEVEL_TEXT[level]} ${counts[level]}`).join(', ');

/** An agent can begin on it: nobody works on it, and it does not wait for its turn. */
export const canStart = ({ hidden, falseAlarm, task }: AnalysisFinding): boolean =>
  !hidden &&
  !falseAlarm &&
  (!task || (!task.queued && (task.status === 'backlog' || task.status === 'ready')));

export const taskText = ({ status, queued, needsYou }: NonNullable<AnalysisFinding['task']>): string =>
  needsYou ? t('Needs you') : queued ? t('Next in line') : columnLabel(status);

/** Those that looked for the same as this one can be compared with it; oldest first. */
export function comparable(
  report: AnalysisSummary,
  analyses: readonly AnalysisSummary[],
): readonly AnalysisSummary[] {
  const looked = (a: AnalysisSummary) =>
    a.steps
      .flatMap((s) => (s.topic !== 'explain' && s.state === 'done' ? s.topic : []))
      .sort()
      .join();
  return analyses
    .filter((a) => a.state !== 'running' && a.id <= report.id && looked(a) === looked(report))
    .slice(0, 8)
    .reverse();
}

const total = ({ counts }: AnalysisSummary): number => counts.urgent + counts.important + counts.minor;

/** The report in one sentence. */
export function reportTitle(report: AnalysisSummary): string {
  const { urgent, important, minor } = report.counts;
  if (urgent > 0) {
    if (important + minor === 0)
      return urgent === 1 ? t('1 thing is urgent.') : t('{n} things are urgent.', { n: urgent });
    return urgent === 1
      ? t('1 thing is urgent, the rest can wait.')
      : t('{n} things are urgent, the rest can wait.', { n: urgent });
  }
  if (important > 0)
    return important === 1
      ? t('Nothing is urgent. 1 thing is important.')
      : t('Nothing is urgent. {n} things are important.', { n: important });
  if (minor > 0) return t('Nothing is urgent. There is only something to improve.');
  if (report.state === 'running') return t('Nothing found so far.');
  return report.steps.some((s) => s.state === 'done') ? t('No problems found.') : t('Nothing was looked at.');
}

/** The limit that held for this report; null when no agent looked for anything, or it is not known. */
export const reportLimit = ({ steps }: AnalysisSummary): number | null =>
  steps.find((step) => step.limit !== undefined)?.limit ?? null;

export function reportNote(report: AnalysisSummary): string {
  const n = total(report);
  const parts = n === 0 ? [] : [n === 1 ? t('1 finding.') : t('{n} findings.', { n })];
  if (report.scheduled) parts.push(t('This analysis started by itself.'));
  if (report.falseAlarms > 0)
    parts.push(
      report.falseAlarms === 1
        ? t('1 false alarm is listed at the end.')
        : t('{n} false alarms are listed at the end.', { n: report.falseAlarms }),
    );
  if (report.closed)
    parts.push(
      report.closed === 1
        ? t('1 finding is gone since the last analysis.')
        : t('{n} findings are gone since the last analysis.', { n: report.closed }),
    );
  return parts.join(' ');
}

export const reportWhen = ({ createdAt }: Pick<Analysis, 'createdAt'>): string =>
  `${dayName(createdAt)} ${new Date(createdAt).toLocaleTimeString(dateLocale, { hour: '2-digit', minute: '2-digit' })}`;

/** The words of a finding: a scanner's come from Emberline in English, an agent's are in the person's language. */
export const findingText = (f: AnalysisFinding, text: string): string =>
  isScanTopic(f.topic) ? tServer(text) : text;

export const findingPlace = (f: AnalysisFinding): string | null =>
  f.file && (f.line ? t('{file}, line {n}', { file: f.file, n: f.line }) : f.file);
