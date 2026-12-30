import type { TerminalActivity } from '@emberline/protocol';
import { type ReactNode, useState } from 'react';
import { api, errorMessage } from '../api';
import { t } from '../i18n';
import { Modal } from './ui/Modal';

/** Ends a terminal; one in which something still runs asks first. `dialog` is that question, with `text`. */
export function useEndTerminal(
  text: string,
  onEnded: (id: string) => void | Promise<void>,
): {
  end: (id: string) => void;
  ending: boolean;
  error: string | undefined;
  dialog: ReactNode;
} {
  const [asking, setAsking] = useState<string>();
  const [ending, setEnding] = useState(false);
  const [error, setError] = useState<string>();

  const end = async (id: string, sure: boolean) => {
    setEnding(true);
    setError(undefined);
    try {
      if (!sure && (await api<TerminalActivity>(`/api/terminals/${id}/activity`)).busy) {
        setAsking(id);
        return;
      }
      await api(`/api/terminals/${id}`, 'DELETE');
      setAsking(undefined);
      await onEnded(id);
    } catch (e) {
      setAsking(undefined);
      setError(errorMessage(e));
    } finally {
      setEnding(false);
    }
  };

  const back = () => setAsking(undefined);
  return {
    end: (id) => void end(id, false),
    ending,
    error,
    dialog: asking && (
      <Modal id="end-terminal-dialog" title={t('End this terminal?')} onClose={back}>
        <p>{text}</p>
        <div className="modal-actions">
          <button
            type="button"
            className="btn danger"
            disabled={ending}
            onClick={() => void end(asking, true)}
          >
            {t('End terminal')}
          </button>
          <button type="button" className="btn btn-ghost" autoFocus onClick={back}>
            {t('Cancel')}
          </button>
        </div>
      </Modal>
    ),
  };
}
