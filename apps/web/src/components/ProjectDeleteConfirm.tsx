import type { Project } from '@emberline/protocol';
import { useEffect, useRef, useState } from 'react';
import { api, errorMessage } from '../api';
import { projectDeleteChoices } from '../projectDelete';
import './project-settings-ux.css';
import { Disclosure } from './ui/Disclosure';
import { t, tx } from '../i18n';

export interface ProjectDeleted {
  ok: boolean;
  deletedProjectId: string;
  nextActiveProjectId: string | null;
}

/**
 * Inline confirm for removing a project: "Remove from Emberline" keeps the folder, only
 * "Remove and delete files" deletes it. Escape or Cancel closes it.
 */
export function ProjectDeleteConfirm({
  project,
  onDeleted,
  onCancel,
}: {
  project: Pick<Project, 'id' | 'name' | 'path' | 'importSource'>;
  onDeleted: (res: ProjectDeleted) => void | Promise<void>;
  onCancel: () => void;
}) {
  const { keep, purge } = projectDeleteChoices(project);
  const [busy, setBusy] = useState<'keep' | 'purge' | null>(null);
  const [error, setError] = useState<string | null>(null);
  const cancelRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    cancelRef.current?.focus();
  }, []);

  const remove = async (which: 'keep' | 'purge') => {
    setBusy(which);
    setError(null);
    try {
      const res = await api<ProjectDeleted>((which === 'keep' ? keep : purge).url, 'DELETE');
      await onDeleted(res);
    } catch (e) {
      setError(errorMessage(e));
      setBusy(null);
    }
  };

  return (
    <div
      className="banner banner-warn project-delete-confirm"
      role="group"
      aria-label={t('Remove project {name}', { name: project.name })}
      onKeyDown={(e) => {
        if (e.key === 'Escape' && !busy) {
          e.stopPropagation();
          onCancel();
        }
      }}
    >
      <p>
        <strong>{t('Remove “{name}”?', { name: project.name })}</strong>
      </p>
      <p className="small">
        {tx('{label} keeps {path}; {label2} deletes it.', {
          label: keep.label,
          path: <span className="mono">{project.path}</span>,
          label2: purge.label,
        })}
      </p>
      <Disclosure label={t('Details')}>
        <p className="small">{keep.description}</p>
        <p className="small">
          <strong>{purge.label}:</strong> {purge.description}
        </p>
      </Disclosure>
      {error && (
        <p className="form-error small" role="alert">
          {error}
        </p>
      )}
      <div className="actions">
        <button
          ref={cancelRef}
          type="button"
          className="btn btn-sm"
          disabled={busy !== null}
          onClick={onCancel}
        >
          {t('Cancel')}
        </button>
        <button
          type="button"
          className="btn btn-sm"
          disabled={busy !== null}
          onClick={() => void remove('keep')}
        >
          {busy === 'keep' ? t('Removing…') : keep.label}
        </button>
        <button
          type="button"
          className="btn btn-sm danger"
          disabled={busy !== null}
          onClick={() => void remove('purge')}
        >
          {busy === 'purge' ? t('Deleting…') : purge.label}
        </button>
      </div>
    </div>
  );
}
