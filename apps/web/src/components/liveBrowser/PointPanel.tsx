import type { BrowserPickedElement, BrowserViewportSnapshot, Project } from '@emberline/protocol';
import { useQueryClient } from '@tanstack/react-query';
import { Maximize, X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { api, errorMessage } from '../../api';
import { addAnswerFiles } from '../../answer';
import { liveKeys, useRuns } from '../../hooks/liveData';
import { t } from '../../i18n';
import { useNewTask } from '../../newTask';
import {
  elementFiles,
  elementPicture,
  messagePath,
  pointPrompt,
  takesPointedChange,
} from '../../pointAtPage';
import { toastInfo } from '../../toast';
import { encodeMaterials } from '../wizard/materials';

/** An element someone pointed at, with the picture it was on: the page may have gone on since. */
export interface PointedElement {
  element: BrowserPickedElement;
  snap: BrowserViewportSnapshot;
  /** Where it was pointed at, in pixels of the picture. */
  x: number;
  y: number;
}

/**
 * Says what should change about the element that was pointed at. On a task's own app the request goes
 * to that task's agent, or into a new task; on main's always into the New task box. Only a press of a
 * button here sends anything.
 */
export function PointPanel({
  project,
  targetId,
  pointed,
  acting,
  onLarger,
  onClose,
}: {
  project: Project;
  targetId: string;
  pointed: PointedElement | null;
  acting: boolean;
  onLarger: () => void;
  onClose: () => void;
}) {
  const [words, setWords] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const box = useRef<HTMLTextAreaElement>(null);
  const newTask = useNewTask();
  const client = useQueryClient();
  const { runs } = useRuns();
  const run = targetId === 'main' ? undefined : runs?.find((r) => r.id === targetId);
  const canSend = run !== undefined && takesPointedChange(run);

  const chosen = pointed !== null;
  useEffect(() => {
    if (chosen) box.current?.focus();
  }, [chosen]);

  if (!pointed) {
    return (
      <div className="browser-following-row browser-point">
        <p className="browser-following-note" role="status">
          {t('Click the part of the page you want to change. The page itself is not clicked.')}{' '}
          {t('With the keyboard: go to the picture, move the mark with the arrow keys and press Enter.')}
        </p>
        <button type="button" className="btn btn-sm" onClick={onClose}>
          {t('Cancel')}
        </button>
      </div>
    );
  }

  const { element, snap } = pointed;
  const request = async () => {
    const picture = await elementPicture(snap.imageDataUrl, element.box);
    return {
      text: pointPrompt(words, picture !== null),
      files: elementFiles(element, run?.branch ?? null, picture),
    };
  };
  const during = async (work: () => Promise<void>) => {
    if (busy || !words.trim()) return;
    setBusy(true);
    setError(undefined);
    try {
      await work();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };
  const openTask = () => during(async () => newTask({ projectId: project.id, ...(await request()) }));
  const send = () =>
    during(async () => {
      if (!run) return;
      const { text, files } = await request();
      const attachments = await encodeMaterials(addAnswerFiles([], files).added);
      await api(messagePath(run, runs ?? []), 'POST', { text, attachments });
      void client.invalidateQueries({ queryKey: liveKeys.runs });
      toastInfo(t('Sent to the agent of this task.'));
      onClose();
    });

  return (
    <form
      className="browser-point browser-point-form"
      onSubmit={(e) => {
        e.preventDefault();
        void (canSend ? send() : openTask());
      }}
    >
      <div className="browser-point-head">
        <p className="browser-point-name" role="status">
          {t('Selected: {name}', { name: element.label })}{' '}
          <span className="muted mono small">{`<${element.tag}>`}</span>
        </p>
        <button
          type="button"
          className="btn btn-sm"
          disabled={acting || busy || !element.canGoUp}
          onClick={onLarger}
        >
          <Maximize className="icon" aria-hidden /> {t('Select larger')}
        </button>
        <button
          type="button"
          className="btn btn-sm btn-ghost"
          onClick={onClose}
          aria-label={t('Stop selecting')}
        >
          <X className="icon" aria-hidden />
        </button>
      </div>
      <textarea
        ref={box}
        className="input"
        rows={2}
        maxLength={8_000}
        aria-label={t('What should change?')}
        placeholder={t('What should change? For example: make this bigger')}
        value={words}
        onChange={(e) => setWords(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
            e.preventDefault();
            e.currentTarget.form?.requestSubmit();
          }
        }}
      />
      {run && !canSend && (
        <p className="muted small browser-following-note">
          {t("This task can't take a message now. Open it to see why, or start a new task.")}
        </p>
      )}
      {error && (
        <p className="form-error" role="alert">
          {error}
        </p>
      )}
      <div className="browser-point-actions">
        {canSend && (
          <button type="submit" className="btn btn-sm btn-primary" disabled={busy || !words.trim()}>
            {busy ? t('Sending…') : t('Send to this task')}
          </button>
        )}
        <button
          type={canSend ? 'button' : 'submit'}
          className={canSend ? 'btn btn-sm' : 'btn btn-sm btn-primary'}
          disabled={busy || !words.trim()}
          onClick={canSend ? () => void openTask() : undefined}
        >
          {t('New task…')}
        </button>
      </div>
    </form>
  );
}
