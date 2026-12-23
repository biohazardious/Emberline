import { askLabel } from '../../homeGroups';
import { AskPanel } from '../run/AskPanel';
import { HomeRow } from './HomeRow';

/** A run's row whose question, if it has one, is answered in place. */
export function AskRow({
  run,
  open,
  onExpand,
  ...row
}: Omit<Parameters<typeof HomeRow>[0], 'action' | 'children'> & { open: boolean; onExpand: () => void }) {
  return (
    <HomeRow
      {...row}
      run={run}
      action={
        run.status.kind !== 'needs_you' ? undefined : open ? null : (
          <button type="button" className="btn btn-sm" aria-expanded={false} onClick={onExpand}>
            {askLabel(run)}
          </button>
        )
      }
    >
      {open && <AskPanel key={run.attention?.occurrence ?? run.id} run={run} />}
    </HomeRow>
  );
}
