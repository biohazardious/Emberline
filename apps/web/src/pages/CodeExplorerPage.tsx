import { NARROW, useMediaQuery } from '../hooks/mediaQuery';
import { useOverlayParam } from '../hooks/navigation';
import { useScrollTurns } from '../hooks/scrollTurns';
import type {
  UploadWorkspaceFileItem,
  UploadWorkspaceFilesBody,
  UploadWorkspaceFilesResponse,
  WorkspaceFileContentResponse,
  WorkspaceFileEntry,
  WorkspaceFileOperation,
  WorkspaceFileOperationResponse,
  WorkspaceTextHit,
} from '@emberline/protocol';
import { X } from 'lucide-react';
import { FILE_CHANGED_CODES, isWorktreeYmlPath } from '@emberline/protocol';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { api, ApiRequestError, errorMessage } from '../api';
import { CloseDialog } from '../components/codeExplorer/CloseDialog';
import { CodeExplorerStage } from '../components/codeExplorer/CodeExplorerStage';
import { ColumnResizer } from '../components/ui/ColumnResizer';
import { isDirty, keepCodeDrafts, readCodeDrafts } from '../codeDrafts';
import { foldersOf, rankFiles, readCodeMemory, writeCodeMemory } from '../codeMemory';
import { useNewTask } from '../newTask';
import { CodeExplorerToolbar } from '../components/codeExplorer/CodeExplorerToolbar';
import { CodeExplorerTree, FILE_SEARCH_ID } from '../components/codeExplorer/CodeExplorerTree';
import { OutdatedDialog, UploadDialog } from '../components/codeExplorer/ConflictDialogs';
import { type FileDialog, FileDialogs } from '../components/codeExplorer/FileDialogs';
import { type FileChanges, fileName, folderOf, pathAfter, topmost } from '../fileSelection';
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

/** What was done, in one line. */
function operationText(operation: WorkspaceFileOperation, changes: FileChanges): string {
  if (operation.action === 'create') return t('Created {name}', { name: fileName(operation.path) });
  if (operation.action === 'rename')
    return t('Renamed {name} to {newName}', { name: fileName(operation.path), newName: operation.name });
  if (operation.action === 'delete')
    return operation.paths.length === 1
      ? t('Deleted {name}', { name: fileName(operation.paths[0]!) })
      : t('Deleted {count} items', { count: operation.paths.length });
  // Without the folder that was made for them.
  const arrived = changes.flatMap(({ to }) =>
    to !== null && (operation.to === null || folderOf(to) === operation.to) ? [to] : [],
  );
  if (arrived.length === 0) return t('Nothing was changed');
  if (operation.to === null)
    return arrived.length === 1
      ? t('Created {name}', { name: fileName(arrived[0]!) })
      : t('Duplicated {count} items', { count: arrived.length });
  const folder = operation.to || t('Project root');
  const count = arrived.length;
  const name = fileName(arrived[0]!);
  if (operation.action === 'copy')
    return count === 1
      ? t('Copied to {folder}: {name}', { name, folder })
      : t('Copied {count} items to {folder}', { count, folder });
  return count === 1
    ? t('Moved to {folder}: {name}', { name, folder })
    : t('Moved {count} items to {folder}', { count, folder });
}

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
  // What was edited and not saved is there again; the other files are added when the list has loaded.
  const [tabs, setTabs] = useState<OpenTab[]>(() => readCodeDrafts(projectId, targetId));
  const [activePath, setActivePath] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [uploadTargetDir, setUploadTargetDir] = useState('');
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pickedPaths, setPicked] = useState<ReadonlySet<string> | null>(null);
  /** A file that could not be saved, as it is another one than was opened. */
  const [outdated, setOutdated] = useState<{ path: string; gone: boolean } | null>(null);
  /** An upload whose names are taken: asked about first. */
  const [waiting, setWaiting] = useState<{ files: UploadWorkspaceFileItem[]; taken: string[] } | null>(null);
  /** Files to close of which some have unsaved changes: asked about first. */
  const [closing, setClosing] = useState<string[] | null>(null);
  const [dialog, setDialog] = useState<FileDialog | null>(null);
  const [operating, setOperating] = useState(false);
  const [notice, setNotice] = useState<{ text: string; undoId: string | null } | null>(null);

  const restored = useRef(false);
  /** The person closed the last open file: none opens by itself then. */
  const closedAll = useRef(false);
  const atWorkIn = (place: string | undefined) =>
    projectRuns.some((run) => run.status.kind === 'working' && run.worktreePath === place);
  const fileList = useWorkspaceFiles(projectId, targetId, atWorkIn);
  const loadWorkspaceFile = useWorkspaceFileLoader(projectId, targetId);

  const loadTab = useCallback(
    async (relPath: string) => {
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
                  unloaded: false,
                  binary: res.binary,
                  sizeBytes: res.sizeBytes,
                  version: res.version,
                  error: undefined,
                }
              : t,
          ),
        );
      } catch (err) {
        // It stays open and says why, with a way to try again.
        setTabs((prev) =>
          prev.map((t) =>
            t.path === relPath ? { ...t, loading: false, unloaded: false, error: errorMessage(err) } : t,
          ),
        );
      }
    },
    [loadWorkspaceFile],
  );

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
      await loadTab(relPath);
    },
    [tabs, loadTab],
  );

  // On a phone the files and an open one take turns, so the open one is in the address and Back works.
  const narrow = useMediaQuery(NARROW);
  const [fileParam, openFileParam, closeFileParam] = useOverlayParam('file');
  const fileOpen = narrow && fileParam !== null;
  const turns = useScrollTurns(fileOpen);
  /** The line of the open file to go to, until another way is taken. */
  const [place, setPlace] = useState<WorkspaceTextHit>();
  const showFile = (path: string, hit?: WorkspaceTextHit) => {
    setPlace(hit && { ...hit });
    void openFile(path);
    if (narrow) openFileParam(path);
  };
  /** The file whose page is being left: its address goes a moment later, and must not open it again. */
  const leaving = useRef<string | null>(null);
  const leaveFile = () => {
    if (!fileOpen) return;
    leaving.current = fileParam;
    closeFileParam();
  };
  useEffect(() => {
    if (leaving.current !== fileParam) leaving.current = null;
    if (fileOpen && activePath !== fileParam && !leaving.current) void openFile(fileParam);
  }, [fileOpen, fileParam, activePath, openFile]);

  useEffect(() => {
    if (activePath || fileOpen || closedAll.current) return;
    const files = (fileList.data?.entries ?? []).filter((f: WorkspaceFileEntry) => f.kind === 'file');
    if (files.length === 0) return;
    if (!restored.current && targetId === 'main') {
      restored.current = true;
      const there = memory.tabs.filter((path) => files.some((f) => f.path === path));
      const last = there.find((path) => path === memory.active) ?? there.at(-1);
      if (last) {
        // The others load when they are opened.
        setTabs([
          ...there.map((path) => tabs.find((tab) => tab.path === path) ?? unloadedTab(path)),
          ...tabs.filter((tab) => !there.includes(tab.path)),
        ]);
        void openFile(last);
        return;
      }
    }
    const draft = tabs.at(-1);
    if (draft) return setActivePath(draft.path);
    const preferred =
      files.find((f) => f.path === 'PROJECT.md') ??
      files.find((f) => f.path === 'README.md') ??
      files.find((f) => f.path === 'src/App.tsx' || f.path === 'src/main.ts' || f.path === 'src/index.ts') ??
      files.find((f) => f.path === 'index.html') ??
      files[0];
    if (preferred) void openFile(preferred.path);
  }, [fileList.data, tabs, activePath, openFile, fileOpen, targetId, memory]);

  // The folders around the open file open with it, so the list shows where it is.
  useEffect(() => {
    if (activePath) setOpenDirs((prev) => new Set([...prev, ...foldersOf(activePath)]));
  }, [activePath]);
  // Only main is remembered: an agent's copy of the files goes with its run.
  const openPaths = tabs.map((tab) => tab.path).join('\n');
  useEffect(() => {
    if (targetId !== 'main' || (!activePath && !restored.current)) return;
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
  useEffect(() => keepCodeDrafts(projectId, targetId, tabs), [projectId, targetId, tabs]);

  const saveTab = useCallback(
    async ({ path, content, version }: OpenTab, overwrite = false) => {
      const res = await api<WorkspaceFileContentResponse>(`/api/projects/${projectId}/files/content`, 'PUT', {
        targetId,
        path,
        content,
        ...(overwrite || !version ? {} : { version }),
      });
      const saved = (all: OpenTab[]) =>
        all.map((t) =>
          t.path === path
            ? { ...t, savedContent: res.content, sizeBytes: res.sizeBytes, version: res.version }
            : t,
        );
      setTabs(saved);
      // Also when another page was opened before the answer came.
      keepCodeDrafts(projectId, targetId, saved(readCodeDrafts(projectId, targetId)));
    },
    [projectId, targetId],
  );

  const saveOne = useCallback(
    async (tab: OpenTab, overwrite = false) => {
      setSaving(true);
      setError(null);
      setStatusMessage(null);
      try {
        await saveTab(tab, overwrite);
        setStatusMessage(t('Saved {path}', { path: tab.path }));
        await fileList.refresh();
      } catch (err) {
        const code = err instanceof ApiRequestError ? err.code : null;
        if (code === FILE_CHANGED_CODES.changed || code === FILE_CHANGED_CODES.gone)
          setOutdated({ path: tab.path, gone: code === FILE_CHANGED_CODES.gone });
        else setError(errorMessage(err));
      } finally {
        setSaving(false);
      }
    },
    [saveTab, fileList],
  );

  const saveActiveFile = useCallback(async () => {
    // Until it has loaded, the text shown is not the file's.
    if (!activeTab || activeTab.loading || saving || !isDirty(activeTab)) return;
    if (isWorktreeYmlPath(activeTab.path)) return;
    await saveOne(activeTab);
  }, [activeTab, saving, saveOne]);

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

  const upload = useCallback(
    async (files: UploadWorkspaceFileItem[], onConflict: UploadWorkspaceFilesBody['onConflict']) => {
      setUploading(true);
      setError(null);
      setStatusMessage(null);
      try {
        const res = await api<UploadWorkspaceFilesResponse>(
          `/api/projects/${projectId}/files/upload`,
          'POST',
          { targetId, files, onConflict },
        );
        if (res.conflicts.length > 0) return setWaiting({ files, taken: res.conflicts });
        setWaiting(null);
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
        setWaiting(null);
        setError(errorMessage(err));
      } finally {
        setUploading(false);
      }
    },
    [projectId, targetId, fileList, openFile],
  );

  const handleUploadFiles = useCallback(
    async (fileItems: FileList | File[], folder = uploadTargetDir) => {
      const list = Array.from(fileItems);
      if (list.length === 0) return;
      const cleanPrefix = folder
        .trim()
        .replace(/\\/g, '/')
        .replace(/^\/+|\/+$/g, '');
      setUploading(true);
      let files: UploadWorkspaceFileItem[];
      try {
        files = await Promise.all(
          list.map(async (file) => {
            const dataBase64 = await readFileAsBase64(file);
            const relName = file.name.replace(/\\/g, '/').replace(/^\/+/, '');
            return { path: cleanPrefix ? `${cleanPrefix}/${relName}` : relName, dataBase64 };
          }),
        );
      } catch (err) {
        setError(errorMessage(err));
        setUploading(false);
        return;
      }
      await upload(files, 'ask');
    },
    [uploadTargetDir, upload],
  );

  const showNext = (tab: OpenTab | undefined) => {
    if (tab) void openFile(tab.path);
    else setActivePath(null);
  };

  // An operation takes a moment, in which the person may open or edit something.
  const latest = useRef({ tabs, activePath });
  useEffect(() => {
    latest.current = { tabs, activePath };
  });

  /** Open files, folders and the picked ones go along with what was moved, and close with what is gone. */
  const follow = (changes: FileChanges) => {
    const after = (path: string) => pathAfter(path, changes);
    const keep = (all: OpenTab[]) =>
      all.flatMap((tab) => {
        const path = after(tab.path);
        // An answer still under way is for the path from before.
        return path === null ? [] : [{ ...tab, path, unloaded: tab.unloaded || tab.loading }];
      });
    setTabs(keep);
    setOpenDirs((prev) => new Set([...prev].flatMap((dir) => after(dir) ?? [])));
    setUploadTargetDir((prev) => after(prev) ?? '');
    const { tabs: opened, activePath: shown } = latest.current;
    if (shown === null) return;
    const active = after(shown);
    if (active === shown) return;
    leaveFile();
    const kept = keep(opened);
    const next = active === null ? kept.at(-1) : kept.find((tab) => tab.path === active);
    setActivePath(next?.path ?? null);
    // Not through openFile, which knows the tabs from before.
    if (next?.unloaded) void loadTab(next.path);
  };

  const operate = async (
    url: string,
    body: Record<string, unknown>,
  ): Promise<WorkspaceFileOperationResponse> => {
    setOperating(true);
    try {
      const res = await api<WorkspaceFileOperationResponse>(
        `/api/projects/${projectId}/files/operations${url}`,
        'POST',
        { targetId, ...body },
      );
      if (res.changes.length > 0) follow(res.changes);
      return res;
    } finally {
      setOperating(false);
      // After a failure too: an agent may have changed what the list shows.
      await fileList.refresh();
    }
  };

  const runOperation = async (operation: WorkspaceFileOperation): Promise<WorkspaceFileOperationResponse> => {
    setError(null);
    setStatusMessage(null);
    const res = await operate('', { operation });
    if (res.conflicts.length === 0) {
      setPicked(null);
      setNotice({ text: operationText(operation, res.changes), undoId: res.undoId });
    }
    return res;
  };

  const undoOperation = async (undoId: string) => {
    setError(null);
    try {
      const res = await operate('/undo', { undoId });
      setNotice(
        res.left.length === 0
          ? { text: t('Undone'), undoId: null }
          : {
              text: t('Not undone, because something changed there since: {list}', {
                list: res.left.map(fileName).join(', '),
              }),
              undoId: res.undoId,
            },
      );
    } catch (err) {
      setNotice(null);
      setError(errorMessage(err));
    }
  };

  const createEntry = async (kind: 'file' | 'directory', path: string): Promise<boolean> => {
    try {
      await runOperation({ action: 'create', kind, path });
    } catch (err) {
      setError(errorMessage(err));
      return false;
    }
    setOpenDirs((prev) => new Set([...prev, ...foldersOf(path), ...(kind === 'directory' ? [path] : [])]));
    if (kind === 'file') showFile(path);
    return true;
  };

  const duplicate = async (paths: readonly string[]) => {
    try {
      await runOperation({ action: 'copy', paths: topmost(paths), to: null });
    } catch (err) {
      setError(errorMessage(err));
    }
  };

  // What an agent took away meanwhile is not picked any more.
  const picked = useMemo(() => {
    if (!pickedPaths || !fileList.data) return pickedPaths;
    const there = new Set(fileList.data.entries.map((entry) => entry.path));
    return new Set([...pickedPaths].filter((path) => there.has(path)));
  }, [pickedPaths, fileList.data]);
  const agentWorking = atWorkIn(fileList.data?.workspacePath);

  const closeNow = (paths: readonly string[]) => {
    const left = tabs.filter((tab) => !paths.includes(tab.path));
    setTabs((prev) => prev.filter((tab) => !paths.includes(tab.path)));
    closedAll.current = left.length === 0;
    if (activePath !== null && paths.includes(activePath)) {
      leaveFile();
      showNext(left.at(-1));
    }
  };
  const closeTabs = (paths: string[]) => {
    if (tabs.some((tab) => paths.includes(tab.path) && isDirty(tab))) setClosing(paths);
    else closeNow(paths);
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

  /** A folder found by its name: the whole list again, with that folder open in it. */
  const showDir = (dirPath: string) => {
    setFilterText('');
    setOpenDirs((prev) => new Set([...prev, ...foldersOf(dirPath), dirPath]));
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
          setTabs(readCodeDrafts(projectId, next));
          setActivePath(null);
          setPlace(undefined);
          setPicked(null);
          setNotice(null);
          setOutdated(null);
          setWaiting(null);
          closedAll.current = false;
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
          onShowDir={showDir}
          activePath={activePath}
          onOpenFile={(path) => showFile(path)}
          onOpenHit={(hit) => showFile(hit.path, hit)}
          picked={picked}
          onPick={setPicked}
          busy={operating}
          onAsk={(ask) => setDialog('paths' in ask ? { ...ask, paths: topmost(ask.paths) } : ask)}
          onDuplicate={(paths) => void duplicate(paths)}
          notice={
            notice && (
              <div className="code-tree-notice" role="status">
                <span>{notice.text}</span>
                {notice.undoId && (
                  <button
                    type="button"
                    className="btn btn-sm"
                    disabled={operating}
                    onClick={() => void undoOperation(notice.undoId!)}
                  >
                    {t('Undo')}
                  </button>
                )}
                <button
                  type="button"
                  className="icon-btn"
                  aria-label={t('Dismiss')}
                  onClick={() => setNotice(null)}
                >
                  <X className="icon" aria-hidden />
                </button>
              </div>
            )
          }
          onRefresh={() => void fileList.refresh()}
          uploading={uploading}
          uploadTargetDir={uploadTargetDir}
          onUploadTargetDirChange={setUploadTargetDir}
          onUploadFiles={handleUploadFiles}
          onCreate={createEntry}
        />

        <ColumnResizer id="code-files" label={t('Width of the file list')} initial={270} />
        <CodeExplorerStage
          projectId={projectId}
          projectSlug={project?.slug}
          targetId={targetId}
          tabs={tabs}
          activePath={activePath}
          activeTab={activeTab}
          place={place?.path === activePath ? place : undefined}
          onBack={fileOpen ? () => closeFileParam() : undefined}
          onSelectTab={(path) => {
            setPlace(undefined);
            void openFile(path);
            if (fileOpen) openFileParam(path);
          }}
          onCloseTabs={closeTabs}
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
          onDeleteFile={(p) => setDialog({ kind: 'delete', paths: [p] })}
          themeMode={themeMode}
          onAskAgent={() => {
            if (activeTab) newTask({ projectId, text: t('Change `{path}`: ', { path: activeTab.path }) });
          }}
        />
      </div>
      {closing && (
        <CloseDialog
          paths={tabs.filter((tab) => closing.includes(tab.path) && isDirty(tab)).map((tab) => tab.path)}
          onSave={async () => {
            for (const tab of tabs) if (closing.includes(tab.path) && isDirty(tab)) await saveTab(tab);
            void fileList.refresh();
          }}
          onLeave={() => {
            closeNow(closing);
            setClosing(null);
          }}
          onCancel={() => setClosing(null)}
        />
      )}
      {outdated && (
        <OutdatedDialog
          path={outdated.path}
          gone={outdated.gone}
          onOverwrite={() => {
            const tab = tabs.find((tab) => tab.path === outdated.path);
            setOutdated(null);
            if (tab) void saveOne(tab, true);
          }}
          onLoad={() => {
            setOutdated(null);
            void openFile(outdated.path, true);
          }}
          onCancel={() => setOutdated(null)}
        />
      )}
      {waiting && (
        <UploadDialog
          taken={waiting.taken}
          unsaved={tabs
            .filter((tab) => isDirty(tab) && waiting.taken.includes(tab.path))
            .map((tab) => tab.path)}
          agentWorking={agentWorking}
          busy={uploading}
          onUpload={(onConflict) => void upload(waiting.files, onConflict)}
          onCancel={() => setWaiting(null)}
        />
      )}
      {dialog && (
        <FileDialogs
          key={JSON.stringify(dialog)}
          dialog={dialog}
          entries={fileList.data?.entries ?? []}
          unsaved={tabs.filter(isDirty).map((tab) => tab.path)}
          agentWorking={agentWorking}
          run={runOperation}
          onClose={() => setDialog(null)}
        />
      )}
    </div>
  );
}
