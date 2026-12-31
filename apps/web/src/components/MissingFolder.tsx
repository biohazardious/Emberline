import type {
  ImportCloneResponse,
  ImportStatusResponse,
  Project,
  ProjectSshKeyResponse,
} from '@emberline/protocol';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { Link } from 'wouter';
import { api, errorMessage } from '../api';
import { isSshAddress } from '../sshKeys';
import './project-settings-ux.css';
import { ImportProgress } from './wizard/ImportProgress';
import { t, tx } from '../i18n';

/**
 * A project whose folder is not on the server: what a new clone brings back and what it does not, the
 * button that clones it, and how that goes. Without a Git address, what else a person can do.
 */
export function MissingFolder({ project }: { project: Project }) {
  const queryClient = useQueryClient();
  const [started, setStarted] = useState(false);
  const [done, setDone] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const cloning = started || project.folder === 'cloning';
  const keys = useQuery({
    queryKey: ['api', `/api/projects/${project.id}/ssh-key`],
    queryFn: () => api<ProjectSshKeyResponse>(`/api/projects/${project.id}/ssh-key`),
    enabled: cloning && isSshAddress(project.repoUrl ?? ''),
  });

  const refresh = () => {
    void queryClient.invalidateQueries({ queryKey: ['git', project.id] });
    void queryClient.invalidateQueries({ queryKey: ['api'] });
  };
  const clone = async () => {
    setBusy(true);
    setError(undefined);
    try {
      await api<ImportCloneResponse>(`/api/projects/${project.id}/import-clone`, 'POST');
      setStarted(true);
    } catch (e) {
      setError(errorMessage(e));
      refresh();
    } finally {
      setBusy(false);
    }
  };

  if (done)
    return (
      <p className="banner banner-ok" role="status">
        {t('The repository is cloned.')}
      </p>
    );
  if (!cloning && project.folder !== 'missing') return null;
  return (
    <section className="import-recovery" aria-labelledby="missing-folder-title">
      <h4 id="missing-folder-title">{t("The project's folder is gone")}</h4>
      {!project.repoUrl ? (
        <p className="small">
          {tx(
            'This project has no Git address, so Emberline cannot clone it again. When its code was copied to the second place, <link>get it back in Settings → Backups</link>. If you have a copy of your own, put it at <code>{path}</code> on the server, and the project works again.',
            { path: project.path, code: <code />, link: <Link href="/settings?tab=backups" /> },
          )}
        </p>
      ) : cloning ? (
        <ImportProgress
          source="import_url"
          projectId={project.id}
          createBody={{
            name: project.name,
            source: 'import_url',
            repoUrl: project.repoUrl,
            ...(keys.data?.choice === 'own' ? { sshKeyChoice: 'own' as const } : {}),
          }}
          keepProject
          again
          onDetected={() => {
            setDone(true);
            refresh();
          }}
          onRecreated={refresh}
          onCancelled={refresh}
        />
      ) : (
        <>
          <p className="small">
            {tx('Emberline can clone it again from <code>{url}</code>.', {
              url: project.repoUrl,
              code: <code />,
            })}
          </p>
          <ul className="small">
            <li>
              {t('What was pushed comes back. The tasks, their chats and the settings are still here.')}
            </li>
            <li>
              {t(
                'Work that was never pushed does not come back, and neither do files Git ignores, such as .env. Unfinished tasks have to start again.',
              )}
            </li>
          </ul>
          <div className="actions">
            <button
              type="button"
              className="btn btn-sm btn-primary"
              disabled={busy}
              onClick={() => void clone()}
            >
              {busy ? t('Starting the clone…') : t('Clone it again')}
            </button>
          </div>
        </>
      )}
      {error && (
        <p className="form-error" role="alert">
          {error}
        </p>
      )}
    </section>
  );
}

/** On the project's main page: its folder is gone, and where to get it back. */
export function MissingFolderNote({ project }: { project: Project }) {
  const queryClient = useQueryClient();
  // Reading the status also finishes the clone, when nobody has the settings open.
  const status = useQuery({
    queryKey: ['api', `/api/projects/${project.id}/import-status`],
    queryFn: () => api<ImportStatusResponse>(`/api/projects/${project.id}/import-status`),
    enabled: project.folder === 'cloning',
    refetchInterval: 5_000,
  }).data?.status;
  useEffect(() => {
    if (status === 'ready') void queryClient.invalidateQueries({ queryKey: ['api', '/api/projects'] });
  }, [status, queryClient]);
  if (!project.folder) return null;
  const values = { name: project.name, link: <Link href={`/projects/${project.id}/settings`} /> };
  return (
    <div className="banner banner-warn" role="status">
      {project.folder === 'missing'
        ? tx(
            'The folder of {name} is not on the server, so no task can start in it. <link>Get it back in Project settings → Repository</link>.',
            values,
          )
        : status === 'failed'
          ? tx(
              'The folder of {name} could not be cloned again. <link>See why in Project settings → Repository</link>.',
              values,
            )
          : tx(
              'The folder of {name} is being cloned again. <link>See how it goes in Project settings → Repository</link>.',
              values,
            )}
    </div>
  );
}
