import type { WorkspaceDemoTarget } from '@emberline/protocol';
import { tServer } from '../../i18n';

/** A workspace's name. Only main's is Emberline's own text; a run's holds the title a person gave its task. */
export const targetLabel = (target: Pick<WorkspaceDemoTarget, 'kind' | 'label'>): string =>
  target.kind === 'main' ? tServer(target.label) : target.label;
