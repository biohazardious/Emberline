import type { Backup, BackupsResponse, RestoreBackupResponse } from '@emberline/protocol';
import { LoaderCircle } from 'lucide-react';
import { useEffect, useState } from 'react';
import { api, errorMessage } from '../../../api';
import { t } from '../../../i18n';
import { Modal } from '../../ui/Modal';

const ASK_EVERY_MS = 2_000;
/** Longer than core needs to stop and start. */
const SLOW_AFTER_MS = 90_000;

/** Waits for core to come back on the restored database, then loads the page again. */
function Restarting({ at }: { at: string }) {
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    let stopped = false;
    let timer: ReturnType<typeof setTimeout>;
    const ask = async () => {
      try {
        const { lastRestore } = await api<BackupsResponse>('/api/backups');
        if (stopped) return;
        // Everything the page holds is from before.
        if (lastRestore?.at === at) return window.location.reload();
      } catch {
        // Still down.
      }
      if (!stopped) timer = setTimeout(() => void ask(), ASK_EVERY_MS);
    };
    timer = setTimeout(() => void ask(), ASK_EVERY_MS);
    const slowTimer = setTimeout(() => setSlow(true), SLOW_AFTER_MS);
    return () => {
      stopped = true;
      clearTimeout(timer);
      clearTimeout(slowTimer);
    };
  }, [at]);
  return (
    <>
      <p role="status">
        <LoaderCircle className="icon icon-spin" aria-hidden />{' '}
        {t('Emberline restarts with the backup. This page loads again by itself.')}
      </p>
      {slow && (
        <p className="banner banner-warn" role="alert">
          {t(
            'Emberline has not come back yet. If it stays away, start its core container again. The restore finishes when it starts.',
          )}
        </p>
      )}
    </>
  );
}

/** Says what a restore replaces, and follows it until Emberline is back. */
export function RestoreDialog({
  backup,
  time,
  activeRuns,
  onClose,
}: {
  backup: Backup;
  time: string;
  activeRuns: number;
  onClose: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const [restartedAt, setRestartedAt] = useState<string>();

  const restore = async () => {
    setBusy(true);
    setError(undefined);
    try {
      const url = `/api/backups/${encodeURIComponent(backup.name)}/restore`;
      setRestartedAt((await api<RestoreBackupResponse>(url, 'POST')).at);
    } catch (e) {
      setError(errorMessage(e));
      setBusy(false);
    }
  };

  return (
    <Modal id="restore-backup" title={t('Restore the backup of {time}', { time })} onClose={onClose}>
      {restartedAt ? (
        <Restarting at={restartedAt} />
      ) : (
        <>
          <p>
            {t(
              'Projects, tasks, runs, reviews and settings go back to how they were then. What came after is gone from Emberline, but a backup of the present state is made first.',
            )}
          </p>
          <ul className="restore-notes">
            <li>{t('Code, branches and commits stay as they are now.')}</li>
            <li>
              {t(
                'Tasks that were running or queued then are stopped, and no project starts ready tasks automatically until you turn that on again.',
              )}
            </li>
            <li>{t('Your password and the backup schedule stay, and you stay signed in.')}</li>
            <li>{t('Emberline is away for a moment while it restarts.')}</li>
          </ul>
          {activeRuns > 0 && (
            <p className="banner banner-warn">
              {activeRuns === 1
                ? t('{count} task is still running. Wait for it or stop it first.', { count: activeRuns })
                : t('{count} tasks are still running. Wait for them or stop them first.', {
                    count: activeRuns,
                  })}
            </p>
          )}
          <div className="modal-actions">
            <button
              type="button"
              className="btn danger"
              disabled={busy || activeRuns > 0}
              onClick={() => void restore()}
            >
              {busy ? t('Restoring…') : t('Restore this backup')}
            </button>
            <button type="button" className="btn btn-ghost" autoFocus onClick={onClose}>
              {t('Cancel')}
            </button>
          </div>
        </>
      )}
      {error && (
        <p className="form-error" role="alert">
          {error}
        </p>
      )}
    </Modal>
  );
}
