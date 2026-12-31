/** The state and requests of an answer to a run's question, wherever it is written (`AnswerBox`). */
import type {
  AnswerRequest,
  AnswerResponse,
  Run,
  RunQuestion,
  SuggestAnswerResponse,
} from '@emberline/protocol';
import { useQuery } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';
import { api, ApiRequestError, errorMessage } from '../../api';
import {
  addAnswerFiles,
  answerErrorText,
  type AnswerProblem,
  answerProblems,
  chipAnswers,
  clearDraft,
  loadDraft,
  loadDraftFiles,
  optionChoice,
  saveDraft,
  saveDraftFiles,
  suggestionAction,
} from '../../answer';
import { deliveryNote } from '../../holdRecovery';
import { toastInfo } from '../../toast';
import {
  encodeMaterials,
  type MaterialCandidate,
  materialsErrorMessage,
  type WizardMaterial,
} from '../wizard/materials';
import { t } from '../../i18n';

const errorText = (e: unknown, filesSent = false): string =>
  materialsErrorMessage(e, filesSent) ??
  (e instanceof ApiRequestError ? answerErrorText(e.code, errorMessage(e)) : errorMessage(e));

/**
 * The run's question, cached per occurrence of its wait and only while it is on screen: a copy
 * from an earlier wait would offer that picker's chips, and a chip's number would go to the new one.
 */
export const questionQuery = (run: Pick<Run, 'id' | 'attention'>) => ({
  queryKey: ['run-question', run.id, run.attention?.occurrence ?? null] as const,
  queryFn: () => api<RunQuestion>(`/api/runs/${run.id}/question`),
  retry: false,
  gcTime: 0,
});

export function useAnswer({ run, onSent }: { run: Run; onSent?: () => void }) {
  const query = useQuery(questionQuery(run));
  const [text, setTextState] = useState(() => loadDraft(run.id));
  // The latest text for a suggestion that arrives after the person typed on.
  const textNow = useRef(text);
  const [files, setFilesState] = useState(() => loadDraftFiles(run.id));
  const [problems, setProblems] = useState<AnswerProblem[]>([]);
  const [busy, setBusy] = useState(false);
  const [suggesting, setSuggesting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // A suggestion waiting for Replace / Keep because the box already had an answer.
  const [pending, setPending] = useState<string | null>(null);
  const textRef = useRef<HTMLTextAreaElement>(null);
  // The label the last chip put in the box: the next chip replaces it rather than adding a second option.
  const placed = useRef<string | null>(null);
  // Set once the box is gone or the answer went out: late results must not write a draft for the next one.
  const closed = useRef(false);
  // A second click before React re-renders must not send twice.
  const sending = useRef(false);
  // Reset on mount too: StrictMode mounts, unmounts and mounts again in development.
  useEffect(() => {
    closed.current = false;
    return () => {
      closed.current = true;
    };
  }, []);

  const question = query.data ?? null;
  // A permission is answered with its options alone. A message begun before it is not on screen, and stays.
  const optionsOnly = question?.kind === 'permission' && !question.plan;
  const questionError = query.error ? errorText(query.error) : null;

  // Every change is the draft, so leaving the page never loses typed text. Any change but a chip's
  // own makes the box no longer end in what the last chip placed: the next chip adds, never swaps.
  const setText = (v: string) => {
    placed.current = null;
    textNow.current = v;
    setTextState(v);
    saveDraft(run.id, v);
  };

  const setFiles = (next: WizardMaterial[]) => {
    setFilesState(next);
    saveDraftFiles(run.id, next);
  };

  // Busy from the first moment, so reading large files does not leave Send and the chips clickable.
  const post = async (body: () => Promise<AnswerRequest>, path: 'answer' | 'start-work' = 'answer') => {
    if (sending.current) return;
    sending.current = true;
    setBusy(true);
    setError(null);
    let filesSent = false;
    try {
      const request = await body();
      filesSent = (request.attachments?.length ?? 0) > 0;
      const res = await api<AnswerResponse | Run>(`/api/runs/${run.id}/${path}`, 'POST', request);
      closed.current = true;
      if (!optionsOnly) {
        clearDraft(run.id);
        saveDraftFiles(run.id, []);
      }
      const delivery = 'delivery' in res ? res.delivery : 'session';
      toastInfo(delivery === 'picker' ? t('Answer sent.') : `${deliveryNote(delivery)}.`);
      onSent?.();
    } catch (e) {
      setError(errorText(e, filesSent));
      setBusy(false);
    } finally {
      sending.current = false;
    }
  };

  const send = () => post(async () => ({ text: text.trim(), attachments: await encodeMaterials(files) }));

  // A chip answers Claude's picker by its number when core says the numbers match and nothing typed
  // or attached would be dropped; otherwise it goes into the box (Send then cancels the picker and
  // types the text).
  const chooseOption = (i: number) => {
    // While an answer goes out the box stays as it was sent.
    if (sending.current) return;
    const choice = question ? optionChoice(question, i, text, files, placed.current) : null;
    if (!choice) return;
    if (choice.send) void post(async () => ({ option: i, optionLabel: question?.options[i]?.label }));
    else {
      setText(choice.text);
      placed.current = choice.placed;
    }
  };

  // Where the options stand beside an empty box, one click is the whole answer.
  const quickOption = (i: number) => {
    const option = question?.options[i];
    if (option && optionsOnly) {
      const { label } = option;
      void post(async () => (chipAnswers(question) ? { option: i, optionLabel: label } : { text: label }));
      return;
    }
    const choice = question ? optionChoice(question, i, text, files, placed.current) : null;
    if (option && choice && !choice.send && !text.trim() && files.length === 0)
      void post(async () => ({ text: option.label }));
    else chooseOption(i);
  };

  const suggest = async () => {
    setSuggesting(true);
    setError(null);
    try {
      const { answer } = await api<SuggestAnswerResponse>(`/api/runs/${run.id}/question/suggest`, 'POST');
      const action = suggestionAction(closed.current, textNow.current);
      if (action === 'ask') setPending(answer);
      else if (action === 'fill') setText(answer);
    } catch (e) {
      if (!closed.current) setError(errorText(e));
    } finally {
      if (!closed.current) setSuggesting(false);
    }
  };

  const addFiles = (candidates: MaterialCandidate[]) => {
    if (sending.current || question?.kind === 'permission') return;
    const { added, problems: refused } = addAnswerFiles(files, candidates);
    setFiles([...files, ...added]);
    setProblems(answerProblems(refused));
  };

  /** Puts a prepared answer in the box; what is typed there already is only replaced after a yes. */
  const fill = (value: string) => {
    if (textNow.current.trim()) setPending(value);
    else setText(value);
    textRef.current?.focus();
  };

  return {
    question,
    loading: query.isPending,
    text,
    files,
    problems,
    busy,
    suggesting,
    error: error ?? questionError,
    confirmReplace: pending !== null,
    textRef,
    onText: setText,
    onOption: quickOption,
    onFill: fill,
    onSuggest: () => void suggest(),
    onReplace: () => {
      if (pending !== null) setText(pending);
      setPending(null);
      textRef.current?.focus();
    },
    onKeepAnswer: () => {
      setPending(null);
      textRef.current?.focus();
    },
    onFiles: addFiles,
    onRemoveFile: (id: string) => {
      if (sending.current) return;
      setFiles(files.filter((f) => f.id !== id));
      setProblems([]);
    },
    onSend: () => void send(),
    /** The agent starts the work it planned, with what is written here. */
    onStartWork: () =>
      post(async () => ({ text: text.trim(), attachments: await encodeMaterials(files) }), 'start-work'),
  };
}
