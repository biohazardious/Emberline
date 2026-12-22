import type { ImportStatusResponse, Project, ProjectSshKeyResponse } from '@emberline/protocol';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { Link, useLocation } from 'wouter';
import { api } from '../api';
import { unfinishedImport, unfinishedImportUrl } from '../sshKeys';
import './project-settings-ux.css';
import { ImportProgress } from './wizard/ImportProgress';
import { t, tx } from '../i18n';

/**
 * Whether `project` is an import left unfinished (it waits for its own key, or its ssh clone
 * failed). The status is read only while core's project list calls the import unfinished
 * (`importUnfinished`, Ruling 24), never for a finished one; a failed read (runner down) shows nothing.
 */
function useUnfinishedImport(project: Project) {
  const url = unfinishedImportUrl(project);
  const query = useQuery({
    queryKey: ['api', url],
    queryFn: () => api<ImportStatusResponse>(url!),
    enabled: url !== null,
    refetchInterval: 120_000,
  });
  return unfinishedImport(project, url ? query.data : undefined);
}

/**
 * Project settings → Repository, for an import the wizard left unfinished (Ruling 23): the import's
 * own progress view (the project's public key with Copy and the deploy-key hint, Clone now, the
 * fixes for an ssh failure, Try again), and removing the project (asked first).
 */
export function ImportRecovery({ project }: { project: Project }) {
  const state = useUnfinishedImport(project);
  const queryClient = useQueryClient();
  const [, navigate] = useLocation();
  const [shownAs, setShownAs] = useState<'awaiting_key' | 'failed' | null>(null);
  const [done, setDone] = useState(false);
  useEffect(() => {
    if (state) setShownAs((current) => current ?? state);
  }, [state]);
  const shown = shownAs !== null;
  const keys = useQuery({
    queryKey: ['api', `/api/projects/${project.id}/ssh-key`],
    queryFn: () => api<ProjectSshKeyResponse>(`/api/projects/${project.id}/ssh-key`),
    enabled: shown,
  });

  const refreshProject = () => {
    void queryClient.invalidateQueries({ queryKey: ['api', '/api/projects'] });
    void queryClient.invalidateQueries({ queryKey: ['api', `/api/projects/${project.id}/repository`] });
    void queryClient.invalidateQueries({ queryKey: ['api', '/api/system'] });
  };

  if (done)
    return (
      <p className="banner banner-ok" role="status">
        {t('The repository is cloned.')}
      </p>
    );
  if (!shown) return null;
  return (
    <section className="import-recovery" aria-labelledby="import-recovery-title">
      <h4 id="import-recovery-title">{t('The import is not finished')}</h4>
      <p className="muted small">
        {shownAs === 'awaiting_key'
          ? t('Waiting for this project’s SSH key on the repository.')
          : t('Clone failed. Retry or remove the project.')}
      </p>
      <ImportProgress
        source="import_url"
        projectId={project.id}
        createBody={{
          name: project.name,
          source: 'import_url',
          repoUrl: project.repoUrl ?? '',
          ...(keys.data?.choice === 'own' ? { sshKeyChoice: 'own' as const } : {}),
        }}
        keepProject
        confirmCancel={
          keys.data?.key
            ? t(
                "Remove {name}? Its folder goes too, with its own SSH key (remove it from the repository's deploy keys too).",
                { name: project.name },
              )
            : t('Remove {name}? Its folder goes too.', { name: project.name })
        }
        onDetected={() => {
          setDone(true);
          refreshProject();
        }}
        onRecreated={(id) => {
          refreshProject();
          navigate(`/projects/${id}/settings`);
        }}
        onCancelled={() => {
          refreshProject();
          navigate('/');
        }}
      />
    </section>
  );
}

/** On the project's main page: an unfinished import, and where to finish it. */
export function UnfinishedImportNote({ project }: { project: Project }) {
  const state = useUnfinishedImport(project);
  if (!state) return null;
  return (
    <div className="banner banner-warn" role="status">
      {state === 'awaiting_key'
        ? tx(
            'The import of {name} is not finished: its clone waits for its SSH key to be added to the repository. <link>Finish it in Project settings → Repository</link>.',
            { name: project.name, link: <Link href={`/projects/${project.id}/settings`} /> },
          )
        : tx(
            'The import of {name} is not finished: its clone failed. <link>Finish it in Project settings → Repository</link>.',
            { name: project.name, link: <Link href={`/projects/${project.id}/settings`} /> },
          )}
    </div>
  );
}
