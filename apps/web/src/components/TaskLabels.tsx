import type { Ticket } from '@emberline/protocol';
import { useRef, useState } from 'react';
import { api, errorMessage } from '../api';
import { labelsOf } from '../boardFilter';
import { sortedLabels } from '../taskFilter';
import { LabelField } from './LabelField';

/** The labels of a saved task: each change is stored at once. */
export function TaskLabels({
  id,
  ticket,
  tickets,
  onChanged,
}: {
  id: string;
  ticket: Ticket;
  /** The tasks of the project: their labels are offered. */
  tickets: readonly Ticket[];
  onChanged: (ticket: Ticket) => void;
}) {
  // Shown at once; the answer of the last change replaces it.
  const [labels, setLabels] = useState<string[]>();
  const [error, setError] = useState<string>();
  const lastChange = useRef(0);
  const save = async (next: string[]) => {
    const change = ++lastChange.current;
    setLabels(next);
    setError(undefined);
    try {
      onChanged(await api<Ticket>(`/api/tickets/${ticket.id}`, 'PATCH', { labels: next }));
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      if (lastChange.current === change) setLabels(undefined);
    }
  };
  return (
    <>
      <LabelField
        id={id}
        labels={labels ?? ticket.labels}
        known={sortedLabels(tickets.flatMap(labelsOf))}
        onChange={(next) => void save(next)}
      />
      {error && (
        <p className="form-error" role="alert">
          {error}
        </p>
      )}
    </>
  );
}
