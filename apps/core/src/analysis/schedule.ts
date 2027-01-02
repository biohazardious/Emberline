/** A project's settings for its analyses: how much is written down, and when one starts by itself. */
import { AnalysisSettings, type AnalysisSettingsView, UpdateAnalysisSettingsBody } from '@emberline/protocol';
import { isNull } from 'drizzle-orm';
import { computeNextCronDate, previewCronRuns } from '../cron/schedule.js';
import type { Db } from '../db/index.js';
import { readProjectSettings, writeProjectSettings } from '../db/project-settings.js';
import { projects } from '../db/schema.js';
import { badRequest } from '../errors.js';
import { DEFAULT_LIMIT } from './reader.js';

const KEY = 'analysisSettings';
const DEFAULTS: AnalysisSettings = {
  scheduled: false,
  cron: '0 3 * * 1',
  topics: null,
  maxFindings: DEFAULT_LIMIT,
  scope: 'changes',
};
/** An analysis can take an hour and many tokens. */
const LEAST_GAP_MS = 60 * 60_000;

/** `since`: the next one is the first that is due after this, the last start or when the time was set. */
interface Stored extends AnalysisSettings {
  since: string | null;
}

function read(db: Db, projectId: string): Stored {
  const stored = (readProjectSettings(db, projectId)[KEY] ?? {}) as Partial<Stored>;
  const settings = AnalysisSettings.safeParse({ ...DEFAULTS, ...stored });
  return { ...(settings.success ? settings.data : DEFAULTS), since: stored.since ?? null };
}

const nextOf = ({ scheduled, cron, since }: Stored, timeZone: string): Date | null =>
  scheduled && since ? computeNextCronDate(cron, new Date(since), timeZone) : null;

export function analysisSettings(db: Db, projectId: string, timeZone: string): AnalysisSettingsView {
  const { since, ...settings } = read(db, projectId);
  return {
    ...settings,
    nextAt: nextOf({ ...settings, since }, timeZone)?.toISOString() ?? null,
    timeZone,
  };
}

export function changeAnalysisSettings(db: Db, projectId: string, input: unknown, timeZone: string): void {
  const change = UpdateAnalysisSettingsBody.safeParse(input);
  if (!change.success) throw badRequest(change.error.issues.map((i) => i.message).join('; '));
  const before = read(db, projectId);
  const next = { ...before, ...change.data };
  if (next.cron !== before.cron) {
    let times: Date[];
    try {
      times = previewCronRuns(next.cron, timeZone, 25);
    } catch (error) {
      throw badRequest((error as Error).message);
    }
    if (times.some((at, i) => i > 0 && at.getTime() - times[i - 1]!.getTime() < LEAST_GAP_MS))
      throw badRequest('An analysis can start by itself once an hour at most.');
  }
  // A new time counts from now: what was due before does not start at once.
  if (next.cron !== before.cron || next.scheduled !== before.scheduled) next.since = new Date().toISOString();
  writeProjectSettings(db, projectId, { [KEY]: next });
}

/** The projects whose analysis is due. Each is told once; its next one is counted from `now`. */
export function dueAnalyses(db: Db, timeZone: string, now: Date): { id: string; name: string }[] {
  return db
    .select({ id: projects.id, name: projects.name })
    .from(projects)
    .where(isNull(projects.archivedAt))
    .all()
    .filter(({ id }) => {
      const stored = read(db, id);
      const next = nextOf(stored, timeZone);
      if (!next || next > now) return false;
      writeProjectSettings(db, id, { [KEY]: { ...stored, since: now.toISOString() } });
      return true;
    });
}
