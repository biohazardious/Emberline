import type { ActiveProjectPreference, Project } from '@emberline/protocol';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { api, errorMessage, withTimeout } from '../api';
import { readStorage, writeStorage } from '../components/sidebar/shellHelpers';
import { projectIdFromPath, resolveActiveProject, SERVER_CHOICE_WAIT_MS } from '../projectPaths';
import { toastError, toastInfo } from '../toast';
import { t } from '../i18n';

const ACTIVE_PROJECT_STORAGE_KEY = 'emberline.activeProjectId';

/**
 * The project the sidebar shows open: the one in the address, else the last one used in this
 * browser, else the one saved on the server. `undefined` while that is being found out.
 */
export function useActiveProject(
  projects: Project[] | undefined,
  location: string,
): { activeId: string | null | undefined; selectProject: (id: string | null) => void } {
  const [storedId, setStoredId] = useState<string | null>(() => readStorage(ACTIVE_PROJECT_STORAGE_KEY));
  const [serverId, setServerId] = useState<string | null | undefined>(undefined);
  const [serverFailed, setServerFailed] = useState(false);
  const picked = useRef(false);
  const fallbackPick = useRef<string | null>(null);
  const askedServer = useRef(false);
  const projectList = useRef(projects);
  projectList.current = projects;

  const selectProject = useCallback((id: string | null) => {
    picked.current = true;
    setStoredId(id);
    setServerId(id);
    writeStorage(ACTIVE_PROJECT_STORAGE_KEY, id);
    void api<ActiveProjectPreference>('/api/projects/active', 'PUT', { activeProjectId: id }).catch(
      (e: unknown) =>
        toastError(t('Could not remember the active project: {error}', { error: errorMessage(e) })),
    );
  }, []);

  const fromUrl = projectIdFromPath(location);
  const resolution = useMemo(
    () =>
      projects
        ? resolveActiveProject(
            projects.map((p) => p.id),
            { fromUrl, stored: storedId, server: serverId, serverFailed },
          )
        : { id: undefined, remember: true },
    [projects, fromUrl, storedId, serverId, serverFailed],
  );

  useEffect(() => {
    if (!projects) return;
    if (resolution.id === undefined) {
      if (askedServer.current) return;
      askedServer.current = true;
      const request = api<ActiveProjectPreference>('/api/projects/active');
      void withTimeout(request, SERVER_CHOICE_WAIT_MS)
        .then((pref) => setServerId(pref.activeProjectId ?? null))
        .catch(() => {
          setServerFailed(true);
          request
            .then((pref) => {
              if (picked.current) return;
              const saved = projectList.current?.find((p) => p.id === pref.activeProjectId);
              if (saved && saved.id !== fallbackPick.current)
                toastInfo(
                  t('Switched to {name}, the active project saved on the server.', { name: saved.name }),
                );
              setStoredId(null);
              setServerId(pref.activeProjectId ?? null);
              setServerFailed(false);
            })
            .catch(() => undefined);
        });
      return;
    }
    if (resolution.id && resolution.id !== storedId) {
      if (resolution.remember) selectProject(resolution.id);
      else {
        fallbackPick.current = resolution.id;
        setStoredId(resolution.id);
      }
    }
  }, [projects, resolution, storedId, selectProject]);

  return { activeId: resolution.id, selectProject };
}
