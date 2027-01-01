import { PLAN_ONLY_HOLD, type Run } from '@emberline/protocol';
import { useQueryClient } from '@tanstack/react-query';
import { Paperclip } from 'lucide-react';
import { type DragEvent, type RefObject, useEffect, useId, useRef } from 'react';
import { Link } from 'wouter';
import { canSend, pickerNote, refreshAfterAnswer } from '../../answer';
import { isTyping } from '../../newTask';
import { runPath } from '../../projectPaths';
import { statusDetail } from '../../runStatus';
import { droppedFiles } from '../wizard/materials';
import { attachPaste } from '../wizard/paste';
import { MaterialList } from '../wizard/MaterialList';
import { Markdown } from '../Markdown';
import { useAnswer } from './useAnswer';
import { t } from '../../i18n';

/** What the agent asks with its own options, and a box for another answer with files. */
export function AnswerBox({
  run,
  hasOwnText,
  prepared,
  planShown = false,
  startWork,
}: {
  run: Run;
  /** The recovery block above already says what the agent needs. */
  hasOwnText: boolean;
  /** An answer a button prepared; a new object fills the box again. */
  prepared?: { text: string };
  /** A plan to accept can be read beside this box already. */
  planShown?: boolean;
  /** Set to what starts the planned work, with the text and files of this box. */
  startWork?: RefObject<(() => Promise<void>) | null>;
}) {
  const client = useQueryClient();
  const state = useAnswer({ run, onSent: () => refreshAfterAnswer(client, run.id) });
  const { question, onFill } = state;
  const permission = (question?.kind ?? run.status.reason) === 'permission';
  const plan = question?.plan;
  const planOnly = run.attention?.detail === PLAN_ONLY_HOLD;
  const noteId = useId();
  const note = !plan && question ? pickerNote(question) : null;
  const text =
    question?.text ||
    statusDetail(run.status) ||
    (state.loading
      ? t('Loading the question…')
      : question
        ? t('The agent did not say what it needs.')
        : t('What the agent asks could not be loaded. Its terminal shows it.'));

  const fill = useRef(onFill);
  fill.current = onFill;
  useEffect(() => {
    if (prepared) fill.current(prepared.text);
  }, [prepared]);

  useEffect(() => {
    if (startWork) startWork.current = state.onStartWork;
  });

  // 1, 2 and 3 go to an option and Enter sends it, so that a stray key never answers for you.
  const options = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.altKey || e.ctrlKey || e.metaKey || isTyping(e.target)) return;
      if (!/^[1-9]$/.test(e.key) || document.querySelector('dialog[open]')) return;
      const option = options.current?.querySelectorAll('button')[Number(e.key) - 1];
      if (!option) return;
      e.preventDefault();
      option.focus();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  const drop = (e: DragEvent) => {
    e.preventDefault();
    state.onFiles(droppedFiles(e.dataTransfer));
  };

  return (
    <div className="ask">
      {plan && !planShown && (
        <div className="ask-plan" tabIndex={0} role="region" aria-label={t('Plan')}>
          <Markdown text={plan} />
        </div>
      )}
      {!hasOwnText && (
        <p className={`ask-text${question?.source === 'screen' && !plan ? ' mono' : ''}`}>{text}</p>
      )}
      {question && question.options.length > 0 && (
        <div ref={options} className="ask-row" role="group" aria-label={t('Options the agent offered')}>
          {question.options.map((option, i) => (
            <button
              key={`${i}-${option.label}`}
              type="button"
              className="btn btn-sm ask-option"
              disabled={state.busy}
              onClick={() => state.onOption(i)}
            >
              <span className="ask-option-label">
                {option.label}
                {i < 9 && <kbd className="wide-only" data-key={i + 1} />}
              </span>
              {option.detail && <span className="muted">{option.detail}</span>}
            </button>
          ))}
        </div>
      )}
      {permission && !plan ? (
        question &&
        question.options.length === 0 && (
          <p className="ask-row">
            {run.terminalId ? (
              <Link href={runPath(run.id, 'terminal')} className="btn btn-sm">
                {t('Answer in the terminal')}
              </Link>
            ) : (
              <span className="muted">{t("This prompt is answered in the agent's terminal.")}</span>
            )}
          </p>
        )
      ) : (
        <form
          onDragOver={(e) => e.preventDefault()}
          onDrop={drop}
          onSubmit={(e) => {
            e.preventDefault();
            state.onSend();
          }}
        >
          <div className="ask-form">
            <textarea
              ref={state.textRef}
              className="input"
              rows={1}
              maxLength={20_000}
              readOnly={state.busy}
              aria-label={t('Your answer')}
              aria-describedby={note ? noteId : undefined}
              placeholder={
                plan || planOnly
                  ? t('Say what to change in the plan')
                  : question?.options.length
                    ? t('Write another answer')
                    : t('Write your answer')
              }
              value={state.text}
              onChange={(e) => state.onText(e.target.value)}
              onPaste={(e) => attachPaste(e, state.onFiles)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
                  e.preventDefault();
                  state.onSend();
                }
              }}
            />
            <button
              type="submit"
              className="btn btn-sm btn-primary"
              disabled={!canSend(state.text, state.files, state.busy)}
            >
              {state.busy ? t('Sending…') : t('Send')}
            </button>
            <label className="btn btn-sm btn-ghost wizard-file">
              <Paperclip className="icon" aria-hidden /> {t('Attach files')}
              <input
                type="file"
                className="wizard-file-input"
                multiple
                disabled={state.busy}
                onChange={(e) => {
                  if (e.target.files)
                    state.onFiles([...e.target.files].map((file) => ({ file, name: file.name })));
                  e.target.value = '';
                }}
              />
            </label>
            {question?.suggest.available && (
              <button
                type="button"
                className="btn btn-sm btn-ghost"
                disabled={state.suggesting || state.busy}
                onClick={state.onSuggest}
              >
                {state.suggesting ? t('Suggesting…') : t('Suggest an answer')}
              </button>
            )}
          </div>
          {note && (
            <p id={noteId} className="muted small">
              {note}
            </p>
          )}
          <MaterialList materials={state.files} onRemove={state.busy ? undefined : state.onRemoveFile} />
        </form>
      )}
      {state.confirmReplace && (
        <div className="ask-row" role="alert">
          <span>{t('Replace what you wrote?')}</span>
          <button type="button" className="btn btn-sm" onClick={state.onReplace}>
            {t('Replace')}
          </button>
          <button type="button" className="btn btn-sm" onClick={state.onKeepAnswer}>
            {t('Keep mine')}
          </button>
        </div>
      )}
      {/* Always there, so a screen reader hears each problem as it appears. */}
      <div role="status" aria-live="polite">
        {state.problems.map((p) => (
          <p key={p.id} className="form-error">
            {p.text}
          </p>
        ))}
      </div>
      {state.error && (
        <p className="form-error" role="alert">
          {state.error}
        </p>
      )}
    </div>
  );
}
