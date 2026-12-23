import type { TicketStatus } from '@emberline/protocol';
import { t } from './i18n';

export const BOARD_COLUMNS: { status: TicketStatus; label: string; hint: string }[] = [
  { status: 'backlog', label: t('Backlog'), hint: t('Work that is not ready yet') },
  { status: 'ready', label: t('Ready'), hint: t('Ready for an agent to start') },
  {
    status: 'in_progress',
    label: t('In progress'),
    hint: t('Drop a task here to start an agent on it'),
  },
  { status: 'review', label: t('Review'), hint: t('Finished runs wait here for your review') },
  { status: 'done', label: t('Done'), hint: t('Merged or closed tasks') },
];

/** A task's status as the board calls it. */
export const columnLabel = (status: TicketStatus): string =>
  BOARD_COLUMNS.find((c) => c.status === status)?.label ?? status;
