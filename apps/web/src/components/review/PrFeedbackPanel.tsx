import type { PrFeedback, PrFeedbackItem, Run } from '@emberline/protocol';
import { PR_FEEDBACK_ROUNDS } from '@emberline/protocol';
import { useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { api, errorMessage } from '../../api';
import { formatAgentDisplayName } from '../../agentLabel';
import { PROVIDER_LABEL } from '../../forgeAccounts';
import { liveKeys } from '../../hooks/liveData';
import { useApi } from '../../hooks/useApi';
import { t, tServer } from '../../i18n';
import { Disclosure } from '../ui/Disclosure';

type Answer = { feedback: PrFeedback | null };

function itemLabel(item: PrFeedbackItem): string {
  if (item.kind === 'check') return t('Failed check: {name}', { name: item.title ?? '' });
  if (!item.path) return t('Comment by {author}', { author: item.author ?? '' });
  const place = item.line === null ? item.path : `${item.path}:${item.line}`;
  return t('Comment by {author} on {place}', { author: item.author ?? '', place });
}

/** What the run's pull request got back, and one press to send it to the agent. */
export function PrFeedbackPanel({ run, say }: { run: Run; say: (notice: string) => void }) {
  const client = useQueryClient();
  const url = `/api/runs/${run.id}/pr-feedback`;
  const { data, error: loadError, setData } = useApi<Answer>(url, 60_000);
  const [busy, setBusy] = useState<'send' | 'push'>();
  const [error, setError] = useState<string>();
  const feedback = data?.feedback;
  if (loadError !== undefined && !data)
    return (
      <p className="form-error" role="alert">
        {t('The feedback on the pull request could not be read. {reason}', {
          reason: errorMessage(loadError),
        })}
      </p>
    );
  if (!feedback?.open) return null;

  const { items, stopped } = feedback;
  const agent = formatAgentDisplayName(run.agent);
  const atWork = run.status.kind === 'working';
  const act = async (what: 'send' | 'push', call: () => Promise<Answer>, done: string) => {
    setBusy(what);
    setError(undefined);
    try {
      setData(await call());
      say(done);
      await client.invalidateQueries({ queryKey: liveKeys.runs });
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(undefined);
    }
  };
  const quiet = items.length === 0 && !feedback.unpushed && !stopped && !feedback.checksUnread;
  if (quiet && feedback.leftOut === 0 && feedback.checksLeftOut === 0) return null;

  return (
    <section className="pr-feedback" aria-label={t('Feedback on the pull request')}>
      {stopped && (
        <p>
          {stopped.reason === 'rounds'
            ? t(
                'Emberline stopped sending feedback by itself after {n} rounds. It goes on when you send or push.',
                { n: PR_FEEDBACK_ROUNDS },
              )
            : t('The fix could not be pushed, so Emberline stopped. {reason}', {
                reason: tServer(stopped.message ?? ''),
              })}
        </p>
      )}
      {items.length > 0 && (
        <>
          <h3>{t('New feedback on pull request #{number}', { number: feedback.number })}</h3>
          <ul>
            {items.map((item) => (
              <li key={item.key}>
                {item.text ? (
                  <Disclosure label={itemLabel(item)}>
                    <pre>{item.text}</pre>
                  </Disclosure>
                ) : (
                  itemLabel(item)
                )}
                {item.url && (
                  <a href={item.url} target="_blank" rel="noreferrer">
                    {t('Open on {forge}', { forge: PROVIDER_LABEL[feedback.provider] })}
                  </a>
                )}
              </li>
            ))}
          </ul>
        </>
      )}
      <div className="pr-feedback-actions">
        {items.length > 0 && (
          <button
            type="button"
            className="btn btn-sm"
            disabled={busy !== undefined || atWork}
            onClick={() =>
              void act(
                'send',
                () => api<Answer>(url, 'POST', { keys: items.map((i) => i.key) }),
                t('Sent to {agentDisplayName}.', { agentDisplayName: agent }),
              )
            }
          >
            {busy === 'send' ? t('Sending…') : t('Send to {agent}', { agent })}
          </button>
        )}
        {feedback.unpushed && !atWork && (
          <button
            type="button"
            className="btn btn-sm"
            disabled={busy !== undefined}
            onClick={() =>
              void act('push', () => api<Answer>(`${url}/push`, 'POST', {}), t('Pushed to the pull request.'))
            }
          >
            {busy === 'push' ? t('Pushing…') : t('Push the changes to the pull request')}
          </button>
        )}
      </div>
      {items.length > 0 && feedback.checksPending && (
        <p className="muted small">{t('Other checks are still running.')}</p>
      )}
      {feedback.leftOut > 0 && (
        <p className="muted small">
          {feedback.leftOut === 1
            ? t('1 comment is left out: its author may not write to the repository.')
            : t('{n} comments are left out: their authors may not write to the repository.', {
                n: feedback.leftOut,
              })}
        </p>
      )}
      {feedback.checksLeftOut > 0 && (
        <p className="muted small">
          {feedback.checksLeftOut === 1
            ? t(
                '1 failed check is left out: a push did not start it, so its log may hold comments of anyone.',
              )
            : t(
                '{n} failed checks are left out: a push did not start them, so their logs may hold comments of anyone.',
                { n: feedback.checksLeftOut },
              )}
        </p>
      )}
      {feedback.checksUnread && (
        <p className="muted small">
          {feedback.provider === 'github'
            ? t('Some checks could not be read. The GitHub token needs to read Actions and Commit statuses.')
            : t('Some checks could not be read: the token of the Git account may not read them.')}
        </p>
      )}
      {error && (
        <p className="form-error" role="alert">
          {error}
        </p>
      )}
    </section>
  );
}
