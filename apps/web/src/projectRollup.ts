import { RUN_STATUS_LABELS, rollupStatus, type Run, type RunStatusKind } from '@emberline/protocol';
import { t } from './i18n';

export interface ProjectRollup {
  /** The most urgent status among the project's runs; null when nothing is open. */
  kind: Exclude<RunStatusKind, 'done'> | null;
  /** Open runs by status, most urgent first, without the empty ones. */
  counts: { kind: RunStatusKind; count: number }[];
}

const IDLE: ProjectRollup = { kind: null, counts: [] };

/** One status for a project, or for all projects of a group, taken from their runs like a task takes its own. */
export function projectRollup(runs: readonly Run[], ...projectIds: string[]): ProjectRollup {
  const kinds = runs.filter((r) => projectIds.includes(r.projectId)).map((r) => r.status.kind);
  const kind = rollupStatus(kinds);
  if (kind === null || kind === 'done') return IDLE;
  const order = ['needs_you', 'ready', 'working', 'waiting'] as const;
  return {
    kind,
    counts: order
      .map((k) => ({ kind: k, count: kinds.filter((x) => x === k).length }))
      .filter((c) => c.count > 0),
  };
}

/** The roll-up in words: "Needs you: 1, Working: 2", or that nothing is open. */
export const rollupText = (rollup: ProjectRollup): string =>
  rollup.kind === null
    ? t('Nothing open')
    : rollup.counts.map((c) => `${t(RUN_STATUS_LABELS[c.kind])}: ${c.count}`).join(', ');
