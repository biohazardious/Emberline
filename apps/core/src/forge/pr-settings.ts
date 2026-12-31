/** What a project does with pull requests by itself: opens them, and sends their feedback to the agent. */
import { PrFeedbackSettings } from '@emberline/protocol';
import type { Db } from '../db/index.js';
import { readProjectSettings, writeProjectSettings } from '../db/project-settings.js';

const SETTINGS_KEY = 'prFeedback';

export function readPrFeedbackSettings(db: Db, projectId: string): PrFeedbackSettings {
  const parsed = PrFeedbackSettings.safeParse(readProjectSettings(db, projectId)[SETTINGS_KEY]);
  return parsed.success ? parsed.data : { automatic: false, open: false };
}

export function writePrFeedbackSettings(
  db: Db,
  projectId: string,
  change: Partial<PrFeedbackSettings>,
): void {
  writeProjectSettings(db, projectId, {
    [SETTINGS_KEY]: { ...readPrFeedbackSettings(db, projectId), ...change },
  });
}
