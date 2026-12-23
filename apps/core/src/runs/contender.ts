import type { Run } from '@emberline/protocol';
import { conflict } from '../errors.js';

/**
 * Refuses what takes a run's work further (a merge, a pull request, closing it) while two agents stand
 * side by side on its task, and for good on the result that was not kept.
 */
export function refuseContender(run: Partial<Pick<Run, 'contender'>>): void {
  if (run.contender)
    throw conflict(
      'Two agents worked on this task. Keep one of the two results first; only that one can be merged.',
      'compare_open',
    );
}
