import type {
  BrowserActionBody,
  BrowserAgentAction,
  BrowserConsoleEntry,
  BrowserUrlResponse,
  BrowserViewportSnapshot,
  BuildDemoResponse,
  Project,
  Run,
  SystemStatus,
} from '@emberline/protocol';
import { X } from 'lucide-react';
import { type FormEvent, type MouseEvent, useCallback, useEffect, useRef, useState } from 'react';
import { Link, useLocation } from 'wouter';
import { api, errorMessage } from '../api';
import {
  type LiveBanner,
  type PreviewLike,
  bannerAfterSnapshot,
  choosePrimaryView,
  FOLLOW_AGENT,
  liveBrowserNote,
  offersFollow,
  playtestRefusalBanner,
  playtestStartBanner,
  qaCheckText,
  qaRequestPrompt,
  resolveRunnerBrowserUrl,
  screenshotPoint,
} from '../containerPreview';
import { useApi } from '../hooks/useApi';
import { useNewTask } from '../newTask';
import { LiveBrowserSidePanel } from './liveBrowser/LiveBrowserSidePanel';
import { type BrowserDeviceSize, LiveBrowserToolbar } from './liveBrowser/LiveBrowserToolbar';
import { LiveBrowserViewport } from './liveBrowser/LiveBrowserViewport';
import { previewApiPath } from './PreviewAndBuildView';
import './liveBrowser/live-browser.css';
import { t } from '../i18n';

const qaRunKey = (projectId: string) => `emberline:qa-check:${projectId}`;

/** The QA check started here last; it is still shown after a reload or a look at another page. */
function rememberedQaRun(projectId: string): string | null {
  try {
    return sessionStorage.getItem(qaRunKey(projectId));
  } catch {
    return null;
  }
}

function rememberQaRun(projectId: string, runId: string | null): void {
  try {
    if (runId) sessionStorage.setItem(qaRunKey(projectId), runId);
    else sessionStorage.removeItem(qaRunKey(projectId));
  } catch {
    // only the line after a reload is lost
  }
}

export function LiveBrowserStudio({
  project,
  targetId = 'main',
  onClose,
}: {
  project: Project;
  targetId?: string;
  onClose?: () => void;
}) {
  const [, navigate] = useLocation();
  const [snap, setSnap] = useState<BrowserViewportSnapshot | null>(null);
  const [loading, setLoading] = useState(true);
  const [acting, setActing] = useState(false);
  const [liveFollow, setLiveFollow] = useState(true);
  const [fullscreen, setFullscreen] = useState(false);
  const [deviceSize, setDeviceSize] = useState<BrowserDeviceSize>('desktop');
  const [panelOpen, setPanelOpen] = useState(false);
  const [sideTab, setSideTab] = useState<'activity' | 'console'>('activity');
  const [urlInput, setUrlInput] = useState('');
  const [editingUrl, setEditingUrl] = useState(false);
  const [typeInput, setTypeInput] = useState('');
  const [clickMarker, setClickMarker] = useState<{ xPct: number; yPct: number; id: number } | null>(null);
  const [banner, setBanner] = useState<LiveBanner>();
  const systemPoll = useApi<SystemStatus>('/api/system', 5_000);
  const newTask = useNewTask();

  const [qaRunId, setQaRunId] = useState(() => rememberedQaRun(project.id));

  const inFlightRef = useRef(false);
  const prevErrorCountRef = useRef(0);

  const fetchSnapshot = useCallback(
    async (silent = false) => {
      if (inFlightRef.current) return;
      inFlightRef.current = true;
      if (!silent) setLoading(true);
      try {
        const res = await api<BrowserViewportSnapshot>(
          `/api/projects/${project.id}/browser-viewport?targetId=${encodeURIComponent(targetId)}`,
        );
        setSnap(res);
        setBanner((b) => bannerAfterSnapshot(b, res));
        if (!editingUrl && res.targetUrl) {
          setUrlInput(res.targetUrl);
        }
        const nextErrCount = (res.consoleLogs ?? []).filter((c) => c.level === 'error').length;
        if (nextErrCount > prevErrorCountRef.current) {
          setPanelOpen(true);
          setSideTab('console');
        }
        prevErrorCountRef.current = nextErrCount;
      } catch (err) {
        if (!silent) setBanner({ kind: 'err', text: errorMessage(err) });
      } finally {
        inFlightRef.current = false;
        if (!silent) setLoading(false);
      }
    },
    [project.id, targetId, editingUrl],
  );

  useEffect(() => {
    void fetchSnapshot(false);
  }, [fetchSnapshot]);

  useEffect(() => {
    if (!liveFollow) return;
    const intervalMs = snap?.agentActive || snap?.playtestActive ? 750 : 1_400;
    const timer = setInterval(() => {
      void fetchSnapshot(true);
    }, intervalMs);
    return () => clearInterval(timer);
  }, [liveFollow, snap?.agentActive, snap?.playtestActive, fetchSnapshot]);

  const sendAction = async (body: BrowserActionBody): Promise<BrowserViewportSnapshot | null> => {
    setActing(true);
    try {
      const res = await api<BrowserViewportSnapshot>(`/api/projects/${project.id}/browser-action`, 'POST', {
        ...body,
        targetId,
      });
      setSnap(res);
      if (res.targetUrl) setUrlInput(res.targetUrl);
      const refusal = playtestRefusalBanner(res);
      if (refusal) setBanner(refusal);
      return res;
    } catch (err) {
      setBanner({ kind: 'err', text: errorMessage(err) });
      return null;
    } finally {
      setActing(false);
    }
  };

  const handleNavigateSubmit = async (e: FormEvent) => {
    e.preventDefault();
    const trimmed = urlInput.trim();
    if (!trimmed) return;
    setEditingUrl(false);
    await sendAction({ action: 'navigate', url: trimmed });
  };

  const targetBrowserUrl = async (): Promise<string | null> => {
    const path = previewApiPath(project.id, {
      id: targetId,
      kind: targetId === 'main' ? 'main' : 'worktree',
    });
    const first = await api<PreviewLike>(path).catch(() => undefined);
    const container =
      choosePrimaryView(
        { kind: targetId === 'main' ? 'main' : 'worktree', exists: true },
        first,
        systemPoll.data?.docker.available ?? false,
      ) === 'container';
    if (container && first?.status !== 'running') {
      setBanner({
        kind: 'info',
        text: t('Starting the container preview; the browser opens it once it answers…'),
      });
    }
    const res = await resolveRunnerBrowserUrl({
      container,
      status: () => api<PreviewLike>(path),
      start: () => api<PreviewLike>(`${path}/start`, 'POST', {}),
      buildStatic: async () => {
        await api<BuildDemoResponse>(`/api/projects/${project.id}/build-demo`, 'POST', { targetId });
      },
      browserUrl: () =>
        api<BrowserUrlResponse>(
          `/api/projects/${project.id}/browser-url?target=${encodeURIComponent(targetId)}`,
        ),
      sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
      now: () => Date.now(),
      describeError: errorMessage,
    });
    setBanner(res.message ? { kind: res.problem ? 'err' : 'info', text: res.message } : undefined);
    return res.url;
  };

  const handleOpenProjectDemo = async () => {
    setActing(true);
    setBanner(undefined);
    try {
      const url = await targetBrowserUrl();
      if (!url) return;
      setEditingUrl(false);
      setUrlInput(url);
      await sendAction({ action: 'navigate', url });
    } catch (err) {
      setBanner({ kind: 'err', text: errorMessage(err) });
    } finally {
      setActing(false);
    }
  };

  const handleTogglePlaytest = async () => {
    setBanner(undefined);
    const isRunning = Boolean(snap?.playtestActive);
    if (isRunning) {
      await sendAction({ action: 'stop_playtest' });
      return;
    }
    setLiveFollow(true);
    setSideTab('activity');
    setPanelOpen(true);
    setActing(true);
    let url: string | null;
    try {
      url = await targetBrowserUrl();
    } catch (err) {
      setBanner({ kind: 'err', text: errorMessage(err) });
      return;
    } finally {
      setActing(false);
    }
    if (!url) return;
    const res = await sendAction({ action: 'start_playtest', url });
    if (res) setBanner(playtestStartBanner(res));
  };

  const handleCanvasClick = async (e: MouseEvent<HTMLImageElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;
    const at = { x: e.clientX - rect.left, y: e.clientY - rect.top };
    const { x, y } = screenshotPoint(at, rect, e.currentTarget);
    setClickMarker({
      xPct: (at.x / rect.width) * 100,
      yPct: (at.y / rect.height) * 100,
      id: Date.now(),
    });
    await sendAction({ action: 'click', x, y, button: 'left' });
  };

  const handleTypeSubmit = async (e: FormEvent, submitKey = false) => {
    e.preventDefault();
    if (!typeInput) return;
    const text = typeInput;
    setTypeInput('');
    await sendAction({ action: 'type', text, submit: submitKey });
  };

  // The agent's check is watched here, so the browser is on the app's page before it starts.
  const handleRunQaBrowserCheck = async () => {
    const url = await targetBrowserUrl().catch(() => null);
    if (url) await sendAction({ action: 'navigate', url }).catch(() => null);
    setLiveFollow(true);
    setSideTab('activity');
    setPanelOpen(true);
    newTask({
      projectId: project.id,
      text: qaRequestPrompt(),
      persona: 'qa',
      onStarted: (run) => {
        rememberQaRun(project.id, run.id);
        setQaRunId(run.id);
        // Opening the app above may have kept the view on the project's tab; the check is what to watch.
        void sendAction({ action: 'follow_agent' });
      },
    });
  };

  const handleFixConsoleError = (entry: BrowserConsoleEntry) =>
    newTask({
      projectId: project.id,
      text: `Fix a browser console error\n\nThe live browser reported this on ${snap?.targetUrl ?? t('the active page')}:\n\n\`\`\`\n${entry.text}\n\`\`\`\n\nFind and fix the cause, then run the project's build.`,
    });

  const consoleLogs = snap?.consoleLogs ?? [];
  const agentActions = snap?.agentActions ?? [];
  const errorCount = consoleLogs.filter((c) => c.level === 'error').length;

  const handleToggleSidePanel = (tab: 'activity' | 'console') => {
    if (panelOpen && sideTab === tab) {
      setPanelOpen(false);
    } else {
      setSideTab(tab);
      setPanelOpen(true);
    }
  };

  return (
    <div className={fullscreen ? 'live-browser-shell-fullscreen' : 'live-browser-shell'}>
      <LiveBrowserToolbar
        snap={snap}
        loading={loading}
        acting={acting}
        liveFollow={liveFollow}
        fullscreen={fullscreen}
        deviceSize={deviceSize}
        panelOpen={panelOpen}
        sideTab={sideTab}
        errorCount={errorCount}
        urlInput={urlInput}
        onUrlInputChange={setUrlInput}
        onEditingUrlChange={setEditingUrl}
        onNavigateSubmit={(e) => void handleNavigateSubmit(e)}
        onBack={() => void sendAction({ action: 'back' })}
        onForward={() => void sendAction({ action: 'forward' })}
        onReload={() => void sendAction({ action: 'reload' })}
        onSelectTab={(tabId) => void sendAction({ action: 'select_tab', tabId })}
        onCloseTab={(tabId) => void sendAction({ action: 'close_tab', tabId })}
        onNewTab={() => void sendAction({ action: 'new_tab', url: 'about:blank' })}
        onToggleLiveFollow={() => setLiveFollow((v) => !v)}
        onTogglePlaytest={() => void handleTogglePlaytest()}
        onOpenProjectDemo={() => void handleOpenProjectDemo()}
        onRunQaCheck={() => void handleRunQaBrowserCheck()}
        onRefreshSnapshot={() => void fetchSnapshot(false)}
        onChangeDeviceSize={setDeviceSize}
        onToggleSidePanel={handleToggleSidePanel}
        onToggleFullscreen={() => setFullscreen((f) => !f)}
        onClose={
          onClose
            ? () => {
                setFullscreen(false);
                onClose();
              }
            : undefined
        }
      />

      {qaRunId && (
        <QaCheckNote
          runId={qaRunId}
          actions={agentActions}
          onHide={() => {
            rememberQaRun(project.id, null);
            setQaRunId(null);
          }}
        />
      )}

      <FollowingNote
        snap={snap}
        acting={acting}
        onFollow={() => void sendAction({ action: 'follow_agent' })}
      />

      {banner && (
        <div
          className={`banner browser-target-notice ${banner.kind === 'ok' ? 'banner-ok' : banner.kind === 'info' ? 'banner-info' : 'banner-error'}`}
          role={banner.kind === 'err' ? 'alert' : 'status'}
        >
          <span>{banner.text}</span>
          <button
            type="button"
            className="btn btn-sm btn-ghost"
            onClick={() => setBanner(undefined)}
            aria-label={t('Close')}
          >
            <X className="icon" aria-hidden />
          </button>
        </div>
      )}

      <div className={`browser-studio-grid${panelOpen ? ' browser-studio-grid-with-panel' : ''}`}>
        <LiveBrowserViewport
          snap={snap}
          loading={loading}
          acting={acting}
          deviceSize={deviceSize}
          clickMarker={clickMarker}
          typeInput={typeInput}
          onTypeInputChange={setTypeInput}
          onCanvasClick={(e) => void handleCanvasClick(e)}
          onTypeSubmit={(e, submitKey) => void handleTypeSubmit(e, submitKey)}
          onPressKey={(key) => void sendAction({ action: 'key', key })}
        />

        {panelOpen && (
          <LiveBrowserSidePanel
            sideTab={sideTab}
            onChangeSideTab={setSideTab}
            onClosePanel={() => setPanelOpen(false)}
            agentActions={agentActions}
            consoleLogs={consoleLogs}
            errorCount={errorCount}
            onOpenTerminal={(runId) => navigate(`/runs/${runId}`)}
            onFixConsoleError={handleFixConsoleError}
          />
        )}
      </div>
    </div>
  );
}

/** What the QA check started here is doing now, with the way to its task. */
function QaCheckNote({
  runId,
  actions,
  onHide,
}: {
  runId: string;
  actions: BrowserAgentAction[];
  onHide: () => void;
}) {
  const run = useApi<Run>(`/api/runs/${runId}`, 3_000).data;
  if (!run) return null;
  return (
    <div className="browser-following-row">
      <p className="small browser-following-note" role="status">
        {qaCheckText(run, actions)}
      </p>
      <div className="actions">
        <Link href={`/runs/${runId}`} className="btn btn-sm">
          {t('Open the task')}
        </Link>
        <button
          type="button"
          className="btn btn-sm btn-ghost"
          onClick={onHide}
          aria-label={t('Hide the QA check')}
        >
          <X className="icon" aria-hidden />
        </button>
      </div>
    </div>
  );
}

/**
 * The line above the viewport while an agent uses the browser. The live region holds the note only;
 * the "Follow it" button sits beside it, so a screen reader does not announce it with every poll.
 */
export function FollowingNote({
  snap,
  acting,
  onFollow,
}: {
  snap: Pick<BrowserViewportSnapshot, 'following' | 'canFollow'> | null;
  acting: boolean;
  onFollow: () => void;
}) {
  const note = liveBrowserNote(snap);
  if (!note) return null;
  return (
    <div className="browser-following-row">
      <p className="muted small browser-following-note" role="status">
        {note}
      </p>
      {offersFollow(snap) && (
        <button type="button" className="btn btn-sm" disabled={acting} onClick={onFollow}>
          {FOLLOW_AGENT}
        </button>
      )}
    </div>
  );
}
