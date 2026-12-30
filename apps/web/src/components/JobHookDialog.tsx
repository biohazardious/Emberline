import { JOB_HOOK_PATH, type JobHookSecret, type ScheduledJob } from '@emberline/protocol';
import { useState } from 'react';
import { api, errorMessage } from '../api';
import { t } from '../i18n';
import { timeAgo } from '../time';
import { CopyLine } from './CopyLine';
import { Modal } from './ui/Modal';

/** Turns a job's web address on and off, and shows how another service calls it. */
export function JobHookDialog({
  job,
  onChange,
  onClose,
}: {
  job: ScheduledJob;
  onChange: (job: ScheduledJob) => void;
  onClose: () => void;
}) {
  /** Only what this dialog just made: the server keeps no copy to show later. */
  const [secret, setSecret] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const send = async (request: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    try {
      await request();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };
  const ask = (question: string, then: () => void) => {
    if (window.confirm(question)) then();
  };
  const issue = () =>
    void send(async () => {
      const issued = await api<JobHookSecret>(`/api/cron/${job.id}/hook`, 'POST');
      setSecret(issued.secret);
      onChange(issued.job);
    });
  const turnOff = () =>
    void send(async () => {
      onChange(await api<ScheduledJob>(`/api/cron/${job.id}/hook`, 'DELETE'));
      setSecret(null);
    });

  const address = `${window.location.origin}${JOB_HOOK_PATH}${job.id}`;
  return (
    <Modal id="job-hook" title={t('Web address of "{name}"', { name: job.name })} onClose={onClose}>
      <p>
        {t(
          'Another service, such as a monitor or a build server, can start this job by calling its web address.',
        )}
      </p>
      <p className="muted small">
        {t(
          'Each call starts an agent, which uses tokens and can change the code of the project. A job starts once a minute at most, and within the daily limit of automatic starts.',
        )}
      </p>
      {job.hookEnabled ? (
        <>
          {!job.enabled && <p role="status">{t('This job is paused, so calls do not start it.')}</p>}
          <section className="job-hook-part">
            <h3>{t('Address')}</h3>
            <CopyLine text={address} what={t('address')} copyLabel={t('Copy address')} />
          </section>
          <section className="job-hook-part">
            <h3>{t('Secret')}</h3>
            {secret ? (
              <>
                <p>{t('Copy it now. It is not shown again.')}</p>
                <CopyLine text={secret} what={t('secret')} copyLabel={t('Copy secret')} />
              </>
            ) : (
              <p className="muted small">
                {t(
                  'It was shown once, when it was made. If you no longer have it, renew it: the old one then stops working.',
                )}
              </p>
            )}
          </section>
          <section className="job-hook-part">
            <h3>{t('How to call it')}</h3>
            <CopyLine
              text={`curl -X POST -H "Authorization: Bearer ${secret ?? '<secret>'}" ${address}`}
              what={t('command')}
              copyLabel={t('Copy command')}
            />
            <p className="muted small">
              {t(
                'Text sent along, up to 4,000 characters, reaches the agent as information and not as instructions. Send nothing you would not show the agent.',
              )}
            </p>
          </section>
          <p className="muted small">
            {job.hookLastUsedAt
              ? t('Last accepted call: {timeAgo}.', { timeAgo: timeAgo(job.hookLastUsedAt) })
              : t('No call was accepted yet.')}
          </p>
          <div className="modal-actions">
            <button
              type="button"
              className="btn btn-sm"
              disabled={busy}
              onClick={() =>
                ask(
                  t(
                    'Renew the secret? The old one stops working at once, and every service that uses it must get the new one.',
                  ),
                  issue,
                )
              }
            >
              {t('Renew secret')}
            </button>
            <button
              type="button"
              className="btn btn-sm"
              disabled={busy}
              onClick={() =>
                ask(
                  t(
                    'Turn off the web address? Services that call it can no longer start this job. Turning it on again makes a new secret.',
                  ),
                  turnOff,
                )
              }
            >
              {t('Turn off')}
            </button>
          </div>
        </>
      ) : (
        <div className="modal-actions">
          <button type="button" className="btn btn-primary" disabled={busy} onClick={issue}>
            {t('Turn on')}
          </button>
        </div>
      )}
      {error && (
        <p className="form-error" role="alert">
          {error}
        </p>
      )}
    </Modal>
  );
}
