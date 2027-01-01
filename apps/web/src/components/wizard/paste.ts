import type { ClipboardEvent } from 'react';
import { t } from '../../i18n';
import { toastInfo } from '../../toast';
import { longPaste, type MaterialCandidate, pastedFiles } from './materials';

/** Attaches pasted files, and a text that is too long for the box, which would cut it off unseen. */
export function attachPaste(
  e: ClipboardEvent<HTMLTextAreaElement>,
  add: (candidates: MaterialCandidate[]) => void,
): void {
  const long = longPaste(e.currentTarget, e.clipboardData);
  const pasted = long ? [long] : pastedFiles(e.clipboardData);
  if (pasted.length === 0) return;
  e.preventDefault();
  if (long) toastInfo(t('The pasted text is too long for a message, so it was attached as a file.'));
  add(pasted);
}

/** For a message that waits, which is only its words: why what is pasted cannot go in, if it cannot. */
export function refusePaste(e: ClipboardEvent<HTMLTextAreaElement>): string | undefined {
  const long = longPaste(e.currentTarget, e.clipboardData) !== null;
  if (!long && pastedFiles(e.clipboardData).length === 0) return undefined;
  e.preventDefault();
  return long
    ? t(
        'The pasted text is too long for a message that waits. Send it as a file when the agent has finished.',
      )
    : filesLater();
}

export const filesLater = (): string =>
  t('Files can only be sent once the agent has finished. Add them then.');
