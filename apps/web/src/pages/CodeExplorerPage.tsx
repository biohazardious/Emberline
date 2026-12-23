import { NARROW, useMediaQuery } from '../hooks/mediaQuery';
import { useOverlayParam } from '../hooks/navigation';
import { useScrollTurns } from '../hooks/scrollTurns';
import type {
  UploadWorkspaceFilesResponse,
  WorkspaceFileContentResponse,
  WorkspaceFileEntry,
} from '@emberline/protocol';
import { isEmberlineDirPath, isWorktreeYmlPath } from '@emberline/protocol';
import { type MouseEvent, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { api, errorMessage } from '../api';
import { CodeExplorerStage } from '../components/codeExplorer/CodeExplorerStage';
import { ColumnResizer } from '../components/ui/ColumnResizer';
import { foldersOf, rankFiles, readCodeMemory, writeCodeMemory } from '../codeMemory';
import { useNewTask } from '../newTask';
import { CodeExplorerToolbar } from '../components/codeExplorer/CodeExplorerToolbar';
import { CodeExplorerTree, FILE_SEARCH_ID } from '../components/codeExplorer/CodeExplorerTree';
import { type OpenTab, readFileAsBase64 } from '../components/codeExplorer/fileTypes';
import { useRuns } from '../hooks/liveData';
import { useProject } from '../hooks/useProjects';
import { useThemeMode } from '../hooks/useThemeMode';
import { useWorkspaceFileLoader, useWorkspaceFiles } from '../hooks/useWorkspaceFiles';
import '../components/codeExplorer/code-explorer.css';
import { t } from '../i18n';

const unloadedTab = (path: string): OpenTab => ({
  path,
  content: '',
  savedContent: '',
  loading: true,
  binary: false,
  sizeBytes: 0,
  unloaded: true,
});

export function CodeExplorerPage({ projectId }: { projectId: string }) {
  const {
    project,
    loading: projectLoading,
    error: projectError,
    refresh: refreshProject,
  } = useProject(projectId, 15_000);
  const { runs } = useRuns();
  const projectRuns = useMemo(() => (runs ?? []).filter((r) => r.projectId === projectId), [runs, projectId]);
  const themeMode = useThemeMode();

  const [targetId, setTargetId] = useState<string>('main');
  const [filterText, setFilterText] = useState('');
  const newTask = useNewTask();
  // Folders start closed; the ones that were open the last time are open again.
  const [memory] = useState(() => readCodeMemory(projectId));
  const [openDirs, setOpenDirs] = useState<Set<string>>(() => new Set(memory.folders));
  const [tabs, setTabs] = useState<OpenTab[]>([]);
  const [activePath, setActivePath] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [uploadTargetDir, setUploadTargetDir] = useState('');
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const restored = useRef(false);
  const fileList = useWorkspaceFiles(projectId, targetId);
  const loadWorkspaceFile = useWorkspaceFileLoader(projectId, targetId);

  const openFile = useCallback(
    async (relPath: string, forceReload = false) => {
      setError(null);
      setActivePath(relPath);
      const existing = tabs.find((t) => t.path === relPath);
      if (existing && !existing.error && !existing.unloaded && !forceReload) return;

      setTabs((prev) => {
        const nextTab: OpenTab = {
          path: relPath,
          content: '',
          savedContent: '',
          loading: true,
          binary: false,
          sizeBytes: 0,
        };
        return prev.some((t) => t.path === relPath)
          ? prev.map((t) => (t.path === relPath ? nextTab : t))
          : [...prev, nextTab];
      });
      try {
        const res = await loadWorkspaceFile(relPath);
        setTabs((prev) =>
          prev.map((t) =>
            t.path === relPath
              ? {
                  ...t,
                  content: res.content,
                  savedContent: res.content,
                  loading: false,
                  binary: res.binary,
                  sizeBytes: res.sizeBytes,
                  error: undefined,
                }
              : t,
          ),
        );
      } catch (err) {
        setError(errorMessage(err));
        setTabs((prev) => prev.filter((t) => t.path !== relPath));
      }
    },
    [tabs, loadWorkspaceFile],
  );

  // On a phone the files and an open one take turns, so the open one is in the address and Back works.
  const narrow = useMediaQuery(NARROW);
  const [fileParam, openFileParam, closeFileParam] = useOverlayParam('file');
  const fileOpen = narrow && fileParam !== null;
  const turns = useScrollTurns(fileOpen);
  const showFile = (path: string) => {
    void openFile(path);
    if (narrow) openFileParam(path);
  };
  useEffect(() => {
    if (fileOpen && activePath !== fileParam) void openFile(fileParam);
  }, [fileOpen, fileParam, activePath, openFile]);

  useEffect(() => {
    if (tabs.length > 0 || activePath || fileOpen) return;
    const files = (fileList.data?.entries ?? []).filter((f: WorkspaceFileEntry) => f.kind === 'file');
    if (files.length === 0) return;
    if (!restored.current && targetId === 'main') {
      restored.current = true;
      const there = memory.tabs.filter((path) => files.some((f) => f.path === path));
      const last = there.find((path) => path === memory.active) ?? there.at(-1);
      if (last) {
        // The others load when they are opened.
        setTabs(there.map(unloadedTab));
        void openFile(last, true);
        return;
      }
    }
    const preferred =
      files.find((f) => f.path === 'PROJECT.md') ??
      files.find((f) => f.path === 'README.md') ??
      files.find((f) => f.path === 'src/App.tsx' || f.path === 'src/main.ts' || f.path === 'src/index.ts') ??
      files.find((f) => f.path === 'index.html') ??
      files[0];
    if (preferred) void openFile(preferred.path);
  }, [fileList.data, tabs.length, activePath, openFile, fileOpen, targetId, memory]);

  // The folders around the open file open with it, so the list shows where it is.
  useEffect(() => {
    if (activePath) setOpenDirs((prev) => new Set([...prev, ...foldersOf(activePath)]));
  }, [activePath]);
  // Only main is remembered: an agent's copy of the files goes with its run.
  const openPaths = tabs.map((tab) => tab.path).join('\n');
  useEffect(() => {
    if (targetId !== 'main' || (!openPaths && !restored.current)) return;
    writeCodeMemory(projectId, {
      tabs: openPaths ? openPaths.split('\n') : [],
      active: activePath,
      folders: [...openDirs],
    });
  }, [projectId, targetId, openPaths, activePath, openDirs]);

  // Ctrl or Cmd+P goes to the search for a file, as in an editor; Enter there opens the best match.
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (!(e.metaKey || e.ctrlKey) || e.shiftKey || e.altKey || e.key.toLowerCase() !== 'p') return;
      if (document.querySelector('dialog[open]')) return;
      const search = document.getElementById(FILE_SEARCH_ID);
      if (!(search instanceof HTMLInputElement) || search.offsetParent === null) return;
      e.preventDefault();
      search.focus();
      search.select();
    };
    // Before the editor, which has a use of its own for some keys.
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, []);

  const activeTab = useMemo(() => tabs.find((t) => t.path === activePath) ?? null, [tabs, activePath]);
  const anyDirty = useMemo(() => tabs.some((t) => !t.binary && t.content !== t.savedContent), [tabs]);

  useEffect(() => {
    if (!anyDirty) return;
    const onBeforeUnload = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = '';
    };
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => window.removeEventListener('beforeunload', onBeforeUnload);
  }, [anyDirty]);

  const saveActiveFile = useCallback(async () => {
    if (!activeTab || activeTab.binary || isWorktreeYmlPath(activeTab.path)) return;
    setSaving(true);
    setError(null);
    setStatusMessage(null);
    try {
      const res = await api<WorkspaceFileContentResponse>(`/api/projects/${projectId}/files/content`, 'PUT', {
        targetId,
        path: activeTab.path,
        content: activeTab.content,
      });
      setTabs((prev) =>
        prev.map((t) =>
          t.path === activeTab.path ? { ...t, savedContent: res.content, sizeBytes: res.sizeBytes } : t,
        ),
      );
      setStatusMessage(t('Saved {path}', { path: activeTab.path }));
      await fileList.refresh();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setSaving(false);
    }
  }, [activeTab, projectId, targetId, fileList]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 's') {
        e.preventDefault();
        void saveActiveFile();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [saveActiveFile]);

  const handleUploadFiles = useCallback(
    async (fileItems: FileList | File[]) => {
      const list = Array.from(fileItems);
      if (list.length === 0) return;
      setUploading(true);
      setError(null);
      setStatusMessage(null);
      try {
        const cleanPrefix = uploadTargetDir
          .trim()
          .replace(/\\/g, '/')
          .replace(/^\/+|\/+$/g, '');
        const payloadFiles = await Promise.all(
          list.map(async (file) => {
            const dataBase64 = await readFileAsBase64(file);
            const relName = file.name.replace(/\\/g, '/').replace(/^\/+/, '');
            return {
              path: cleanPrefix ? `${cleanPrefix}/${relName}` : relName,
              dataBase64,
            };
          }),
        );
        const res = await api<UploadWorkspaceFilesResponse>(
          `/api/projects/${projectId}/files/upload`,
          'POST',
          { targetId, files: payloadFiles },
        );
        setStatusMessage(
          t('Uploaded {count} file(s): {uploadedPaths}', {
            count: res.uploadedPaths.length,
            uploadedPaths: res.uploadedPaths.join(', '),
          }),
        );
        await fileList.refresh();
        const firstUploaded = res.uploadedPaths[0];
        if (firstUploaded) {
          setTabs((prev) => prev.filter((t) => !res.uploadedPaths.includes(t.path)));
          await openFile(firstUploaded, true);
        }
      } catch (err) {
        setError(errorMessage(err));
      } finally {
        setUploading(false);
      }
    },
    [projectId, targetId, uploadTargetDir, fileList, openFile],
  );

  const handleCreateFile = async (cleaned: string): Promise<boolean> => {
    setError(null);
    try {
      await api<WorkspaceFileContentResponse>(`/api/projects/${projectId}/files/content`, 'PUT', {
        targetId,
        path: cleaned,
        content: '',
      });
      await fileList.refresh();
      await openFile(cleaned, true);
      return true;
    } catch (err) {
      setError(errorMessage(err));
      return false;
    }
  };

  const showNext = (tab: OpenTab | undefined) => {
    if (tab) void openFile(tab.path);
    else setActivePath(null);
  };

  const handleDeleteFile = async (relPath: string) => {
    if (isWorktreeYmlPath(relPath) || isEmberlineDirPath(relPath)) return;
    if (!window.confirm(t('Delete "{relPath}" from workspace?', { relPath }))) return;
    setError(null);
    try {
      await api(`/api/projects/${projectId}/files`, 'DELETE', { targetId, path: relPath });
      setTabs((prev) => prev.filter((t) => t.path !== relPath));
      if (fileOpen) closeFileParam();
      if (activePath === relPath) {
        const remaining = tabs.filter((t) => t.path !== relPath);
        showNext(remaining[0]);
      }
      await fileList.refresh();
    } catch (err) {
      setError(errorMessage(err));
    }
  };

  const closeTab = (pathToClose: string, e: MouseEvent) => {
    e.stopPropagation();
    const nextTabs = tabs.filter((t) => t.path !== pathToClose);
    setTabs(nextTabs);
    if (activePath === pathToClose) {
      if (fileOpen) closeFileParam();
      showNext(nextTabs.at(-1));
    }
  };

  // Whoever wrote the text chose the address, so a file that is not there leaves the open one in place.
  const openLinkedFile = (path: string) => {
    const entries = fileList.data?.entries ?? [];
    if (entries.some((f: WorkspaceFileEntry) => f.kind === 'file' && f.path === path)) showFile(path);
    else setError(t('There is no file {path} here.', { path }));
  };

  const toggleDir = (dirPath: string) => {
    setOpenDirs((prev) => {
      const next = new Set(prev);
      if (next.has(dirPath)) next.delete(dirPath);
      else next.add(dirPath);
      return next;
    });
  };

  const visibleEntries = useMemo(() => {
    const all = fileList.data?.entries ?? [];
    if (filterText.trim()) return rankFiles(all, filterText);
    return all.filter((entry: WorkspaceFileEntry) => {
      const parts = entry.path.split('/');
      for (let i = 1; i < parts.length; i++) {
        if (!openDirs.has(parts.slice(0, i).join('/'))) return false;
      }
      return true;
    });
  }, [fileList.data?.entries, filterText, openDirs]);

  return (
    <div className="code-explorer-page">
      <CodeExplorerToolbar
        projectId={projectId}
        project={project}
        projectLoading={projectLoading}
        projectError={projectError}
        onRetryProject={refreshProject}
        workspacePath={fileList.data?.workspacePath}
        targetId={targetId}
        onChangeTargetId={(next) => {
          setTargetId(next);
          setTabs([]);
          setActivePath(null);
        }}
        projectRuns={projectRuns}
        fileListError={fileList.error}
        hasFileListData={Boolean(fileList.data)}
        onRetryFileList={fileList.refresh}
        error={error}
        statusMessage={statusMessage}
      />

      <div ref={turns} className="code-explorer-grid" data-turn={fileOpen ? 'file' : 'files'}>
        <CodeExplorerTree
          projectId={projectId}
          targetId={targetId}
          allEntries={fileList.data?.entries ?? []}
          visibleEntries={visibleEntries}
          loading={fileList.loading}
          hasData={Boolean(fileList.data)}
          hasError={Boolean(fileList.error)}
          loadError={fileList.error}
          filterText={filterText}
          onFilterTextChange={setFilterText}
          openDirs={openDirs}
          onToggleDir={toggleDir}
          activePath={activePath}
          onOpenFile={showFile}
          onDeleteFile={(p) => void handleDeleteFile(p)}
          onRefresh={() => void fileList.refresh()}
          uploading={uploading}
          uploadTargetDir={uploadTargetDir}
          onUploadTargetDirChange={setUploadTargetDir}
          onUploadFiles={handleUploadFiles}
          onCreateFile={handleCreateFile}
        />

        <ColumnResizer id="code-files" label={t('Width of the file list')} initial={270} />
        <CodeExplorerStage
          projectId={projectId}
          projectSlug={project?.slug}
          targetId={targetId}
          tabs={tabs}
          activePath={activePath}
          activeTab={activeTab}
          onBack={fileOpen ? () => closeFileParam() : undefined}
          onSelectTab={(path) => {
            void openFile(path);
            if (fileOpen) openFileParam(path);
          }}
          onCloseTab={closeTab}
          onOpenLinkedFile={openLinkedFile}
          onChangeActiveContent={(nextVal) => {
            if (!activeTab) return;
            setTabs((prev) => prev.map((t) => (t.path === activeTab.path ? { ...t, content: nextVal } : t)));
          }}
          onRevertActiveFile={() => {
            if (!activeTab) return;
            setTabs((prev) =>
              prev.map((t) => (t.path === activeTab.path ? { ...t, content: t.savedContent } : t)),
            );
          }}
          saving={saving}
          onSaveActiveFile={() => void saveActiveFile()}
          onRetryActiveFile={(relPath) => void openFile(relPath, true)}
          onDeleteFile={(p) => void handleDeleteFile(p)}
          themeMode={themeMode}
          onAskAgent={() => {
            if (activeTab) newTask({ projectId, text: t('Change `{path}`: ', { path: activeTab.path }) });
          }}
        />
      </div>
    </div>
  );
}
