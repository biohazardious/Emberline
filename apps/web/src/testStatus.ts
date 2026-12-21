/** A run status for test fixtures. */
import type { RunStatus } from '@emberline/protocol';

export const testStatus = (patch: Partial<RunStatus> = {}): RunStatus => ({
  kind: 'working',
  reason: 'running',
  detail: null,
  since: '2026-01-01T00:00:00.000Z',
  until: null,
  seen: false,
  ...patch,
});
