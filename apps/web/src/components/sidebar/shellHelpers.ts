import type { FactorySettings, GarbageCollectRunsResponse, Project } from '@emberline/protocol';
import type { QueryClient } from '@tanstack/react-query';
import { useCallback, useEffect, useRef, useState } from 'react';
import { inDialog, isTyping } from '../../newTask';
import { api, errorMessage } from '../../api';
import { keptWorktreesSummary } from '../../gcSummary';
import { toastError, toastInfo } from '../../toast';
import { t } from '../../i18n';

const THEME_STORAGE_KEY = 'emberline.theme';

export function readStorage(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

export function writeStorage(key: string, value: string | null): void {
  try {
    if (value !== null) localStorage.setItem(key, value);
    else localStorage.removeItem(key);
  } catch {
    // ignore storage errors
  }
}

export function useShellTheme(
  factorySettings: FactorySettings | undefined,
  queryClient: QueryClient,
): [theme: 'dark' | 'light', applyTheme: (next: 'dark' | 'light') => void] {
  const [theme, setTheme] = useState<'dark' | 'light'>(() => {
    const saved = readStorage(THEME_STORAGE_KEY);
    return saved === 'light' || saved === 'dark' ? saved : 'dark';
  });
  const serverTheme = useRef<'dark' | 'light' | undefined>(undefined);

  const applyTheme = useCallback(
    (next: 'dark' | 'light') => {
      setTheme(next);
      serverTheme.current = next;
      document.documentElement.dataset.theme = next;
      writeStorage(THEME_STORAGE_KEY, next);
      api<FactorySettings>('/api/factory/settings', 'PATCH', { theme: next })
        .then((saved) => queryClient.setQueryData(['api', '/api/factory/settings'], saved))
        .catch((e: unknown) =>
          toastError(t('Could not save the theme: {error}', { error: errorMessage(e) })),
        );
    },
    [queryClient],
  );

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    // The bar of a phone's browser, in the color of the page below it.
    const page = getComputedStyle(document.documentElement).getPropertyValue('--bg').trim();
    if (page) document.querySelector('meta[name="theme-color"]')?.setAttribute('content', page);
  }, [theme]);

  useEffect(() => {
    const remote = factorySettings?.theme;
    if ((remote !== 'light' && remote !== 'dark') || remote === serverTheme.current) return;
    serverTheme.current = remote;
    setTheme(remote);
    writeStorage(THEME_STORAGE_KEY, remote);
  }, [factorySettings]);

  return [theme, applyTheme];
}

export async function cleanupProjectWorktrees(project: Project): Promise<void> {
  try {
    const res = await api<GarbageCollectRunsResponse>(
      `/api/projects/${project.id}/cleanup-worktrees`,
      'POST',
    );
    const kept = keptWorktreesSummary(res);
    if (kept && res.prunedWorktrees === 0) toastInfo(kept);
    else
      toastInfo(
        kept ? t('Finished worktrees cleaned up. {kept}', { kept }) : t('Finished worktrees cleaned up.'),
      );
  } catch (e) {
    toastError(t('Cleanup failed: {error}', { error: errorMessage(e) }));
  }
}

/** Ctrl or Cmd+K opens search, N a new task, and Alt+N the run that has needed you longest. */
export function useShellShortcuts({
  setCmdOpen,
  onOpenNextAttention,
  onNewTask,
}: {
  setCmdOpen: (value: (prev: boolean) => boolean) => void;
  onOpenNextAttention: () => void;
  onNewTask: () => void;
}): void {
  const nextRef = useRef(onOpenNextAttention);
  nextRef.current = onOpenNextAttention;
  const newTaskRef = useRef(onNewTask);
  newTaskRef.current = onNewTask;

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setCmdOpen((open) => !open);
      } else if (e.altKey && e.code === 'KeyN') {
        e.preventDefault();
        nextRef.current();
      } else if (
        e.key.toLowerCase() === 'n' &&
        !e.altKey &&
        !e.ctrlKey &&
        !e.metaKey &&
        !e.repeat &&
        !isTyping(e.target) &&
        !inDialog()
      ) {
        e.preventDefault();
        newTaskRef.current();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [setCmdOpen]);
}
