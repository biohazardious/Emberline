import type { Run } from '@emberline/protocol';
import { useQueryClient } from '@tanstack/react-query';
import { Paperclip } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import {
  addAnswerFiles,
  leftAfterSend,
  loadDraft,
  loadDraftFiles,
  saveDraft,
  saveDraftFiles,
} from '../../answer';
import { api, ApiRequestError, errorMessage } from '../../api';
import { liveKeys } from '../../hooks/liveData';
import { MoreMenu } from '../ui/MoreMenu';
import { attachPaste, filesLater, refusePaste } from '../wizard/paste';
import { MaterialList } from '../wizard/MaterialList';
import {
  droppedFiles,
  encodeMaterials,
  type MaterialCandidate,
  materialsErrorMessage,
  type WizardMaterial,
} from '../wizard/materials';
import { STAGE_TEMPLATES } from './runEvents';
import { t } from '../../i18n';

/** Whether the run takes a message: its agent is up, or its session can be continued. */
export const takesMessage = (run: Run): boolean =>
  (!run.endedAt && !run.oneShot && run.state !== 'queued' && run.state !== 'starting') || run.resumable;

/** Its agent takes a message only once it has finished; until then it is kept as its next message. */
export const takesMessageLater = (run: Run): boolean => Boolean(run.oneShot) && run.status.kind === 'working';

function placeholder(run: Run): string {
  if (takesMessageLater(run)) return t('Write a message; the agent gets it when it has finished');
  if (run.status.reason === 'first_message') return t('Write the first message');
  if (run.status.kind === 'working') return t('Send a message; the agent reads it after this step');
  if (run.status.kind === 'done') return t('Continue this task');
  return t('Ask for a change or a follow-up');
}

/** A message to the agent at any time. What is typed is kept as a draft until it is sent. */
export function MessageBox({
  run,
  onTask,
  prepared,
}: {
  run: Run;
  /** The run is its task's current one. */
  onTask: boolean;
  /** A message a button prepared; a new object adds it to the box. */
  prepared?: { text: string };
}) {
  const client = useQueryClient();
  const [text, setTextState] = useState(() => loadDraft(run.id));
  const boxRef = useRef<HTMLTextAreaElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const [files, setFilesState] = useState(() => loadDraftFiles(run.id));
  const [problems, setProblems] = useState<string[]>([]);
  const later = takesMessageLater(run);
  // A working agent that reads along can also be left alone until it has finished.
  const canWait = !later && run.state === 'working' && !run.nextMessage;
  // A session that ended can also just go on, without a word.
  const canContinue = Boolean(run.endedAt) && run.resumable && run.status.kind !== 'ready';
  const textNow = useRef(text);
  const setText = (value: string) => {
    textNow.current = value;
    setTextState(value);
    saveDraft(run.id, value);
  };

  const setFiles = (next: WizardMaterial[]) => {
    setFilesState(next);
    saveDraftFiles(run.id, next);
  };

  const addText = (more: string) => setText(text.trim() ? `${text.trimEnd()}\n\n${more}` : more);
  const add = useRef(addText);
  add.current = addText;
  useEffect(() => {
    if (!prepared) return;
    add.current(prepared.text);
    boxRef.current?.focus();
  }, [prepared]);

  // What could not be added while it worked can be added now.
  useEffect(() => setProblems([]), [later]);

  const addFiles = (candidates: MaterialCandidate[]) => {
    if (busy) return;
    if (later) return setProblems([filesLater()]);
    const { added, problems: refused } = addAnswerFiles(files, candidates);
    setFiles([...files, ...added]);
    setProblems(refused);
  };

  const send = async (wait = later) => {
    const message = text.trim();
    if (!message && files.length === 0 && (wait || !canContinue)) return;
    // The message that waits is only its words.
    if (wait && files.length > 0)
      return setError(t('Files can only be sent at once. Remove them, or send when the agent has finished.'));
    setBusy(true);
    setError(undefined);
    try {
      const attachments = files.length > 0 ? { attachments: await encodeMaterials(files) } : {};
      if (!message && files.length === 0) await api(`/api/runs/${run.id}/resume`, 'POST', {});
      else if (wait) await api(`/api/runs/${run.id}/next-message`, 'PUT', { text: message });
      // Through its task, so a task that was in review or done is in progress again.
      else
        await api(onTask ? `/api/tickets/${run.ticketId}/prompt` : `/api/runs/${run.id}/prompt`, 'POST', {
          text: message,
          ...attachments,
        });
      setText(leftAfterSend(text, textNow.current));
      setFiles([]);
      setProblems([]);
      void client.invalidateQueries({ queryKey: liveKeys.runs });
      void client.invalidateQueries({ queryKey: ['run-timeline', run.id] });
    } catch (e) {
      // It finished meanwhile: nothing to wait for any more.
      if (wait && e instanceof ApiRequestError && e.code === 'agent_finished') return void send(false);
      setError(materialsErrorMessage(e, files.length > 0) ?? errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <form
      onDragOver={(e) => {
        if (e.dataTransfer.types.includes('Files')) e.preventDefault();
      }}
      onDrop={(e) => {
        if (e.dataTransfer.files.length === 0) return;
        e.preventDefault();
        addFiles(droppedFiles(e.dataTransfer));
      }}
      onSubmit={(e) => {
        e.preventDefault();
        if (!busy) void send();
      }}
    >
      <div className="ask-form">
        <textarea
          id="run-message"
          ref={boxRef}
          className="input"
          rows={1}
          maxLength={20_000}
          aria-label={t('Message to the agent')}
          placeholder={placeholder(run)}
          value={text}
          onChange={(e) => setText(e.target.value)}
          onPaste={(e) => {
            if (!later) return attachPaste(e, addFiles);
            const refused = refusePaste(e);
            if (refused) setProblems([refused]);
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
              e.preventDefault();
              if (!busy) void send();
            }
          }}
        />
        <button
          type="submit"
          className="btn btn-sm"
          disabled={busy || (!text.trim() && files.length === 0 && !canContinue)}
        >
          {busy
            ? t('Sending…')
            : later
              ? t('Send when finished')
              : text.trim() || files.length > 0 || !canContinue
                ? t('Send')
                : t('Continue')}
        </button>
        {canWait && text.trim() && files.length === 0 && (
          <button type="button" className="btn btn-sm" disabled={busy} onClick={() => void send(true)}>
            {t('Send when finished')}
          </button>
        )}
        {!later && (
          <label className="icon-btn wizard-file" title={t('Attach files')}>
            <Paperclip className="icon" aria-hidden />
            <span className="sr-only">{t('Attach files')}</span>
            <input
              type="file"
              className="wizard-file-input"
              multiple
              disabled={busy}
              onChange={(e) => {
                addFiles([...(e.target.files ?? [])].map((file) => ({ file, name: file.name })));
                e.target.value = '';
              }}
            />
          </label>
        )}
        <MoreMenu
          label={t('Prepared')}
          ariaLabel={t('Prepared messages')}
          items={STAGE_TEMPLATES.map((t) => ({
            id: t.id,
            label: t.label,
            description: t.hint,
            onSelect: () => addText(t.prompt),
          }))}
        />
      </div>
      <MaterialList
        materials={files}
        onRemove={busy ? undefined : (id) => setFiles(files.filter((file) => file.id !== id))}
      />
      {problems.map((problem) => (
        <p key={problem} className="form-error" role="alert">
          {problem}
        </p>
      ))}
      {error && (
        <p className="form-error" role="alert">
          {error}
        </p>
      )}
    </form>
  );
}
