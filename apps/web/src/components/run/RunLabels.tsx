import type { Ticket } from '@emberline/protocol';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Tag } from 'lucide-react';
import { useState } from 'react';
import { liveKeys, ticketsQuery } from '../../hooks/liveData';
import { t } from '../../i18n';
import { TaskLabels } from '../TaskLabels';
import { Modal } from '../ui/Modal';

/** The labels of the run's task, and the way to change them: a task that has run opens here, not in its details. */
export function RunLabels({ ticket }: { ticket: Ticket }) {
  const client = useQueryClient();
  const { data: tickets = [] } = useQuery(ticketsQuery(ticket.projectId));
  const [open, setOpen] = useState(false);
  const { labels } = ticket;
  return (
    <>
      <button
        type="button"
        className="run-labels"
        aria-haspopup="dialog"
        aria-label={labels.length > 0 ? t('Change labels: {list}', { list: labels.join(', ') }) : undefined}
        onClick={() => setOpen(true)}
      >
        <Tag className="icon" aria-hidden />
        {labels.length > 0
          ? labels.map((label) => (
              <span key={label} className="badge">
                {label}
              </span>
            ))
          : t('Add label')}
      </button>
      {open && (
        <Modal
          id="run-labels"
          title={t('Labels of {key}', { key: ticket.key })}
          onClose={() => setOpen(false)}
        >
          <TaskLabels
            id="run-labels-field"
            ticket={ticket}
            tickets={tickets}
            onChanged={(changed) =>
              client.setQueryData<Ticket[]>(liveKeys.tickets(changed.projectId), (list) =>
                list?.map((each) => (each.id === changed.id ? changed : each)),
              )
            }
          />
        </Modal>
      )}
    </>
  );
}
