import {
  type Project,
  type ValidateWorktreeConfigResponse,
  WORKTREE_YML_IGNORED_NOTE,
  type WorktreeConfigStatusResponse,
} from '@emberline/protocol';
import { useQueryClient } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { api, errorMessage } from '../api';
import { useThemeMode } from '../hooks/useThemeMode';
import { monacoTheme } from '../monaco';
import {
  refreshWorktreeConfigViews,
  WORKTREE_EDIT_HINT,
  WORKTREE_RELOAD_DISCARD_LABEL,
  WORKTREE_RELOAD_WARNING,
  WORKTREE_SAVE_LABEL,
  WORKTREE_VALIDATE_DELAY_MS,
  worktreeEditorStart,
  worktreeReloadStep,
  worktreeSaveEnabled,
  worktreeSaveFailure,
} from '../projectSettings';
import { MonacoEditor } from './MonacoEditor';
import './project-settings-ux.css';
import { Disclosure } from './ui/Disclosure';
import { keep, readKept } from '../keptDrafts';
import { t, tServer, tx } from '../i18n';

interface WorktreeDraft {
  start: ReturnType<typeof worktreeEditorStart>;
  content: string;
}

/** Where an edit of the file that is not saved is kept. */
export const worktreeDraft = (projectId: string) => `project/${projectId}/checks/worktree`;

/** Edits .emberline/worktree.yml: validated as you type, saved as one commit on main and approved. */
export function WorktreeEditor({
  project,
  status,
  onClose,
}: {
  project: Project;
  status: WorktreeConfigStatusResponse | undefined;
  /** `note`: what the person should know about the save (the repository ignores the file). */
  onClose: (note?: string) => void;
}) {
  const queryClient = useQueryClient();
  const themeMode = useThemeMode();
  const statusUrl = `/api/projects/${project.id}/worktree-config`;
  const keptAs = worktreeDraft(project.id);
  // With the version it was typed over: a file that changed meanwhile is still noticed when saving.
  const [{ start, content }, setText] = useState<WorktreeDraft>(() => {
    const start = worktreeEditorStart(status);
    return readKept<WorktreeDraft>(keptAs) ?? { start, content: start.content };
  });
  const setContent = (next: string) => {
    setText({ start, content: next });
    keep(keptAs, next === start.content ? null : { start, content: next });
  };
  const close = (note?: string) => {
    keep(keptAs, null);
    onClose(note);
  };
  const [errors, setErrors] = useState<string[]>([]);
  const [checkError, setCheckError] = useState<string | null>(null);
  const [validating, setValidating] = useState(true);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<ReturnType<typeof worktreeSaveFailure> | null>(null);
  const [reloadWarned, setReloadWarned] = useState(false);

  useEffect(() => {
    let stale = false;
    setValidating(true);
    const timer = setTimeout(() => {
      api<ValidateWorktreeConfigResponse>(`${statusUrl}/validate`, 'POST', { content }).then(
        (res) => {
          if (stale) return;
          setErrors(res.errors);
          setCheckError(null);
          setValidating(false);
        },
        (err: unknown) => {
          if (stale) return;
          setCheckError(errorMessage(err));
          setValidating(false);
        },
      );
    }, WORKTREE_VALIDATE_DELAY_MS);
    return () => {
      stale = true;
      clearTimeout(timer);
    };
  }, [content, statusUrl]);

  const save = async () => {
    setBusy(true);
    setFailure(null);
    setReloadWarned(false);
    try {
      const saved = await api<WorktreeConfigStatusResponse>(statusUrl, 'PUT', {
        content,
        baseSha256: start.baseSha256,
      });
      queryClient.setQueryData(['api', statusUrl], saved);
      await refreshWorktreeConfigViews(queryClient, project.id);
      close(saved.ignoredByGitignore ? WORKTREE_YML_IGNORED_NOTE : undefined);
    } catch (err) {
      setFailure(worktreeSaveFailure(err));
    } finally {
      setBusy(false);
    }
  };

  const reload = async () => {
    const step = worktreeReloadStep({ busy, edited: content !== start.content, warned: reloadWarned });
    if (step === 'ignore') return;
    if (step === 'warn') return setReloadWarned(true);
    setBusy(true);
    try {
      const fresh = await api<WorktreeConfigStatusResponse>(statusUrl);
      queryClient.setQueryData(['api', statusUrl], fresh);
      const next = worktreeEditorStart(fresh);
      setText({ start: next, content: next.content });
      keep(keptAs, null);
      setFailure(null);
      setReloadWarned(false);
    } catch (err) {
      setFailure(worktreeSaveFailure(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="worktree-review">
      <div className="worktree-editor">
        <MonacoEditor
          language="yaml"
          filePath={`worktree-${project.id}-${start.baseSha256 ?? 'new'}`}
          theme={monacoTheme(themeMode)}
          value={content}
          readOnly={busy}
          onChange={setContent}
        />
      </div>
      {errors.length > 0 && (
        <ul className="worktree-review-errors" role="alert">
          {errors.map((e) => (
            <li key={e}>{tServer(e)}</li>
          ))}
        </ul>
      )}
      {checkError !== null && (
        <p className="banner banner-error" role="alert">
          {t('Could not check the file: {checkError}', { checkError })}
        </p>
      )}
      {failure && (
        <div className="banner banner-error" role="alert">
          <p>{failure.message}</p>
          {failure.errors.length > 0 && (
            <ul>
              {failure.errors.map((e) => (
                <li key={e}>{tServer(e)}</li>
              ))}
            </ul>
          )}
          <p className="small" role="status">
            {failure.reload && reloadWarned ? WORKTREE_RELOAD_WARNING : ''}
          </p>
          {failure.reload && (
            <button type="button" className="btn btn-sm" disabled={busy} onClick={() => void reload()}>
              {reloadWarned ? WORKTREE_RELOAD_DISCARD_LABEL : t('Reload')}
            </button>
          )}
        </div>
      )}
      <Disclosure label={t('Format reference')}>
        <p>
          {tx(
            '{WORKTREE_EDIT_HINT} Keys: <span>version: 1</span>, <span>setup</span>, <span>services</span>, <span>checks</span>.',
            { WORKTREE_EDIT_HINT, span: <span className="mono" /> },
          )}
        </p>
      </Disclosure>
      <div className="actions">
        <button
          type="button"
          className="btn btn-primary btn-sm"
          disabled={
            !worktreeSaveEnabled({ errors: checkError === null ? errors : [checkError], validating, busy })
          }
          onClick={() => void save()}
        >
          {busy ? t('Saving…') : WORKTREE_SAVE_LABEL}
        </button>
        <button type="button" className="btn btn-sm" disabled={busy} onClick={() => close()}>
          {t('Cancel')}
        </button>
      </div>
    </div>
  );
}
