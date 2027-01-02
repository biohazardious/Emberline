import { PROJECT_COST_LIMIT, type Run } from '@emberline/protocol';
import { useQueryClient } from '@tanstack/react-query';
import { type RefObject, useEffect, useRef, useState } from 'react';
import { Link } from 'wouter';
import { answerOffered, loadDraft, saveDraft } from '../../answer';
import { api, errorMessage } from '../../api';
import { recoveryApplies } from '../../holdRecovery';
import { asksYou, canResumeNow, canStartWork } from '../../homeGroups';
import { liveKeys, useRuns } from '../../hooks/liveData';
import { runPath } from '../../projectPaths';
import { projectSettingsPath } from '../../projectSettingsSections';
import { statusLine } from '../../runStatus';
import { useNow } from '../../time';
import { toastInfo } from '../../toast';
import { useRunRecovery } from '../HoldRecovery';
import { HandoffMenu } from '../QuotaLanes';
import { settingsPath } from '../settings/sections';
import { AskPanel } from './AskPanel';
import { MessageBox, takesMessage, takesMessageLater } from './MessageBox';
import { changeKey, NextMessageCard } from './NextMessageCard';
import { t } from '../../i18n';

/** What a waiting run waits for, with the way to not wait. */
function WaitRow({ run }: { run: Run }) {
  const client = useQueryClient();
  const now = useNow(30_000);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const resume = async () => {
    setBusy(true);
    setError(undefined);
    try {
      await api(`/api/runs/${run.id}/resume`, 'POST', {});
      await client.invalidateQueries({ queryKey: liveKeys.runs });
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="run-wait">
      <p>{statusLine(run.status, now)}</p>
      {canResumeNow(run) && (
        <button type="button" className="btn btn-sm" disabled={busy} onClick={() => void resume()}>
          {busy ? t('Starting…') : t('Resume now')}
        </button>
      )}
      {run.status.reason === 'server_away' && (
        <Link href={settingsPath('local-models')} className="btn btn-sm">
          {t('Check the model server')}
        </Link>
      )}
      {run.status.reason === 'cost_limit' && (
        <Link
          href={
            run.status.detail === PROJECT_COST_LIMIT
              ? projectSettingsPath(run.projectId, 'usage')
              : settingsPath('quota')
          }
          className="btn btn-sm"
        >
          {t('Change the limit')}
        </Link>
      )}
      <HandoffMenu run={run} />
      {error && (
        <p className="form-error" role="alert">
          {error}
        </p>
      )}
    </div>
  );
}

/** A finished plan that nothing holds: its agent changes nothing until a person lets it. */
function StartWorkRow({ run }: { run: Run }) {
  const client = useQueryClient();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const start = async () => {
    setBusy(true);
    setError(undefined);
    try {
      await api(`/api/runs/${run.id}/start-work`, 'POST', {});
      await client.invalidateQueries({ queryKey: liveKeys.runs });
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="run-wait">
      <p>{t('This run was started as Plan only, so its agent changes nothing yet.')}</p>
      <button type="button" className="btn btn-sm btn-primary" disabled={busy} onClick={() => void start()}>
        {busy ? t('Starting…') : t('Start the work')}
      </button>
      {error && (
        <p className="form-error" role="alert">
          {error}
        </p>
      )}
    </div>
  );
}

/** Below the run: what it asks, what it waits for, and a box to write to the agent. */
export function RunDock({
  run,
  onTask,
  pinRef,
  handoff,
  prepared,
}: {
  run: Run;
  onTask: boolean;
  pinRef: RefObject<HTMLDivElement | null>;
  /** Handing off was picked from More. */
  handoff: boolean;
  prepared?: { text: string };
}) {
  const recovery = useRunRecovery(run);
  const { runs } = useRuns();
  const { kind, reason } = run.status;
  // Also while its question rests: it can be answered at any time.
  const needsYou = asksYou(run);
  const waits = !needsYou && kind === 'waiting' && reason !== 'first_message' && reason !== 'other_agent';
  // One box at a time: an answer is written in the question's own.
  const asks = needsYou && (answerOffered(run, recovery.data) || recoveryApplies(run));
  const next =
    reason === 'handed_off' || reason === 'superseded'
      ? (run.handedOffTo ?? runs?.find((r) => r.predecessorRunId === run.id)?.id)
      : undefined;
  const held = next ? undefined : run.nextMessage;
  // One message waits at a time: while no other could be sent, the waiting one is changed instead.
  const message = !asks && !next && (takesMessage(run) || (takesMessageLater(run) && !held));
  // The agent got the waiting message while a change to it was being written: that goes on in the box.
  const [rescued, setRescued] = useState<{ text: string; over: typeof prepared }>();
  const preparedNow = useRef(prepared);
  preparedNow.current = prepared;
  const boxAlone = Boolean(message) && !held;
  useEffect(() => {
    if (!boxAlone) return setRescued(undefined);
    const change = loadDraft(changeKey(run.id));
    if (!change) return;
    saveDraft(changeKey(run.id), '');
    setRescued({ text: change, over: preparedNow.current });
    toastInfo(
      t('The waiting message went out before your change was saved. Your text is in the message box.'),
    );
  }, [boxAlone, run.id]);
  const planned = !needsYou && !next && canStartWork(run);
  if (!needsYou && !waits && !next && !message && !held && !handoff && !planned) return null;

  return (
    <div className="run-dock">
      {needsYou && (
        <div
          ref={pinRef}
          className="run-pin"
          tabIndex={-1}
          role="group"
          aria-label={t('What the agent needs')}
        >
          <AskPanel key={run.attention?.occurrence ?? run.id} run={run} onRunPage />
        </div>
      )}
      {waits && <WaitRow run={run} />}
      {planned && <StartWorkRow run={run} />}
      {handoff && !waits && <HandoffMenu run={run} />}
      {next && (
        <p className="run-wait">
          <span>{t('Another run goes on with this task.')}</span>
          <Link href={runPath(next)} className="btn btn-sm">
            {t('Open it')}
          </Link>
        </p>
      )}
      {held && (
        <NextMessageCard key={held.id} run={run} message={held} prepared={message ? undefined : prepared} />
      )}
      {message && (
        <MessageBox
          key={run.id}
          run={run}
          onTask={onTask}
          prepared={rescued?.over === prepared ? (rescued ?? prepared) : prepared}
        />
      )}
    </div>
  );
}
