import {
  type BrowserActionBody,
  type AppEndpoint,
  type BrowserConsoleEntry,
  type BrowserKeyPress,
  type BrowserUrlResponse,
  type BrowserViewportSnapshot,
  type BuildDemoResponse,
  type Project,
  qaRequestPrompt,
  type SystemStatus,
} from '@emberline/protocol';
import { X } from 'lucide-react';
import {
  type FormEvent,
  type MouseEvent,
  type RefObject,
  useCallback,
  useEffect,
  useRef,
  useState,
} from 'react';
import { useLocation } from 'wouter';
import { api, errorMessage } from '../api';
import {
  type LiveBanner,
  type PreviewLike,
  bannerAfterSnapshot,
  choosePrimaryView,
  FOLLOW_AGENT,
  liveBrowserNote,
  offersFollow,
  PLAYTEST_STARTED_TEXT,
  playtestRefusalBanner,
  playtestStartBanner,
  resolveRunnerBrowserUrl,
  screenshotPoint,
} from '../containerPreview';
import { useApi } from '../hooks/useApi';
import { useModalFocus } from '../hooks/useModalFocus';
import { useNewTask } from '../newTask';
import { timeAgo } from '../time';
import { runPath } from '../projectPaths';
import { browserSnapshot } from '../runBrowser';
import { LiveBrowserSidePanel } from './liveBrowser/LiveBrowserSidePanel';
import { LiveBrowserToolbar } from './liveBrowser/LiveBrowserToolbar';
import { LiveBrowserViewport } from './liveBrowser/LiveBrowserViewport';
import { type PointedElement, PointPanel } from './liveBrowser/PointPanel';
import { PlaytestResultNote } from './liveBrowser/PlaytestResultNote';
import { QaCheckNote, useQaCheck } from './liveBrowser/QaCheckNote';
import type { PageScroll } from './liveBrowser/usePageInput';
import { previewApiPath } from './PreviewAndBuildView';
import { needsValue } from './PreviewPageBar';
import './liveBrowser/live-browser.css';
import { language, t } from '../i18n';

/** One picture that did not come is soon made up for; after two the picture is called old. */
const LOST_AFTER = 2;
/** A picture on its way for this long counts as one that did not come. */
const SLOW_MS = 10_000;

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
  const snapRef = useRef(snap);
  snapRef.current = snap;
  const [loading, setLoading] = useState(true);
  const [acting, setActing] = useState(false);
  const [liveFollow, setLiveFollow] = useState(true);
  const [fullscreen, setFullscreen] = useState(false);
  const shell = useRef<HTMLDivElement>(null);
  const [panelOpen, setPanelOpen] = useState(false);
  const [sideTab, setSideTab] = useState<'activity' | 'console'>('activity');
  const [urlInput, setUrlInput] = useState('');
  const [editingUrl, setEditingUrl] = useState(false);
  const [typeInput, setTypeInput] = useState('');
  const [clickMarker, setClickMarker] = useState<{ xPct: number; yPct: number; id: number } | null>(null);
  const [banner, setBanner] = useState<LiveBanner>();
  /** When the playtest ended whose result was closed. */
  const [closedResult, setClosedResult] = useState<string>();
  // Pointing at an element: a click on the picture then selects, and the picture stands still.
  const [pointing, setPointing] = useState(false);
  const [pointed, setPointed] = useState<PointedElement | null>(null);
  /** Grows with every stop: an answer still on its way then selects nothing any more. */
  const pointingStops = useRef(0);
  const systemPoll = useApi<SystemStatus>('/api/system', 5_000);
  const previewPath = previewApiPath(project.id, {
    id: targetId,
    kind: targetId === 'main' ? 'main' : 'worktree',
  });
  /** For the endpoints of the target's app. */
  const app = useApi<PreviewLike>(previewPath, 8_000);
  const newTask = useNewTask();

  const qaCheck = useQaCheck(project.id);

  /** The target whose picture is on its way. */
  const inFlightRef = useRef<string | null>(null);
  const askedAt = useRef(0);
  /** Pictures in a row that did not come, and when the last one did. */
  const [missed, setMissed] = useState(0);
  const pictureAt = useRef(0);
  const waitingScroll = useRef<PageScroll | null>(null);
  const sendingScroll = useRef(false);
  const waitingKeys = useRef<BrowserKeyPress[]>([]);
  const sendingKeys = useRef(false);
  const prevErrorCountRef = useRef(0);
  /** The person closed the panel or chose what it shows, so a new error leaves it alone. */
  const panelChosen = useRef(false);
  const editingRef = useRef(editingUrl);
  editingRef.current = editingUrl;
  const targetRef = useRef(targetId);
  targetRef.current = targetId;

  const fetchSnapshot = useCallback(
    async (silent = false) => {
      if (inFlightRef.current === targetId) return;
      inFlightRef.current = targetId;
      askedAt.current = Date.now();
      if (!silent) setLoading(true);
      try {
        const res = await browserSnapshot(
          project.id,
          `targetId=${encodeURIComponent(targetId)}`,
          snapRef.current,
        );
        // Another target was chosen meanwhile.
        if (targetRef.current !== targetId) return;
        setSnap(res);
        setMissed(0);
        pictureAt.current = Date.now();
        setBanner((b) => bannerAfterSnapshot(b, res));
        // The end of a playtest says more than that it started.
        if (res.playtestResult) setBanner((b) => (b?.text === PLAYTEST_STARTED_TEXT ? undefined : b));
        if (!editingRef.current && res.targetUrl) {
          setUrlInput(res.targetUrl);
        }
        const nextErrCount = (res.consoleLogs ?? []).filter((c) => c.level === 'error').length;
        if (nextErrCount > prevErrorCountRef.current && !panelChosen.current) {
          setPanelOpen(true);
          setSideTab('console');
        }
        prevErrorCountRef.current = nextErrCount;
      } catch (err) {
        if (targetRef.current !== targetId) return;
        setMissed((n) => n + 1);
        if (!silent) setBanner({ kind: 'err', text: errorMessage(err) });
      } finally {
        if (inFlightRef.current === targetId) inFlightRef.current = null;
        if (!silent) setLoading(false);
      }
    },
    [project.id, targetId],
  );

  useEffect(() => {
    panelChosen.current = false;
    prevErrorCountRef.current = 0;
  }, [targetId]);

  useEffect(() => {
    void fetchSnapshot(false);
  }, [fetchSnapshot]);

  useEffect(() => {
    if (!liveFollow) return;
    const intervalMs = snap?.agentActive || snap?.playtestActive ? 750 : 1_400;
    const timer = setInterval(() => {
      if (document.hidden) return;
      if (inFlightRef.current && Date.now() - askedAt.current > SLOW_MS) setMissed((n) => n + 1);
      void fetchSnapshot(true);
    }, intervalMs);
    return () => clearInterval(timer);
  }, [liveFollow, snap?.agentActive, snap?.playtestActive, fetchSnapshot]);

  /** `quiet` for typing and scrolling, which would otherwise turn every button off and on. */
  const sendAction = async (
    body: BrowserActionBody,
    { quiet = false } = {},
  ): Promise<BrowserViewportSnapshot | null> => {
    if (!quiet) setActing(true);
    // Anything else leads to another picture than the one the element was chosen on.
    if (body.action !== 'inspect') setPointed(null);
    try {
      const res = await api<BrowserViewportSnapshot>(`/api/projects/${project.id}/browser-action`, 'POST', {
        ...body,
        targetId,
      });
      setSnap(res);
      setMissed(0);
      pictureAt.current = Date.now();
      if (res.targetUrl) {
        setUrlInput(res.targetUrl);
        setEditingUrl(false);
      }
      const refusal = playtestRefusalBanner(res);
      if (refusal) setBanner(refusal);
      return res;
    } catch (err) {
      setBanner({ kind: 'err', text: errorMessage(err) });
      return null;
    } finally {
      if (!quiet) setActing(false);
    }
  };

  const handleNavigateSubmit = async (e: FormEvent) => {
    e.preventDefault();
    const trimmed = urlInput.trim();
    if (!trimmed) return;
    setEditingUrl(false);
    setBanner(undefined);
    // Not opened: the address stays, to be put right.
    if (!(await sendAction({ action: 'navigate', url: trimmed }))) setEditingUrl(true);
  };

  const targetBrowserUrl = async (): Promise<string | null> => {
    const path = previewPath;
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
        text: t('Starting the preview; the browser opens it once it answers…'),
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
    setBanner(
      res.message
        ? { kind: res.problem ? 'err' : 'info', text: res.message, nothingOpen: res.url === null }
        : undefined,
    );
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

  /** Opens an endpoint of the target's app; one that still needs a value goes to the address field. */
  const handleOpenEndpoint = async (endpoint: AppEndpoint) => {
    setActing(true);
    setBanner(undefined);
    try {
      const root = await targetBrowserUrl();
      if (!root) return;
      const url = new URL(root).origin + endpoint.path;
      setUrlInput(url);
      setEditingUrl(needsValue(endpoint));
      if (needsValue(endpoint))
        setBanner({ kind: 'info', text: t('Put a value in place of the part in braces.') });
      else await sendAction({ action: 'navigate', url });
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

  const stopPointing = useCallback(() => {
    pointingStops.current++;
    setPointing(false);
    setPointed(null);
  }, []);
  // Another target's app is another page.
  useEffect(() => stopPointing, [targetId, stopPointing]);

  const inspect = async (x: number, y: number, up = 0) => {
    setBanner(undefined);
    const stops = pointingStops.current;
    const res = await sendAction({ action: 'inspect', x, y, up });
    if (!res || stops !== pointingStops.current) return;
    if (res.picked) setPointed({ element: res.picked, snap: res, x, y });
    else
      setBanner({
        kind: 'err',
        text:
          res.picked === null
            ? t('Nothing could be selected there. Try another place, or reload the page.')
            : t('Selecting an element needs a newer runner. Update the runner image, then try again.'),
      });
  };

  const handleCanvasClick = async (e: MouseEvent<HTMLImageElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;
    const at = { x: e.clientX - rect.left, y: e.clientY - rect.top };
    const { x, y } = screenshotPoint(at, rect, e.currentTarget);
    if (pointing) return inspect(x, y);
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
    const sent = await sendAction({ action: 'type', text, submit: submitKey });
    // Not sent: it stays to be tried again. Typed on meanwhile: that stays too.
    if (sent) setTypeInput((now) => (now === text ? '' : now));
  };

  // Keys are tapped faster than the browser answers: those pressed meanwhile go together, in order.
  const handlePressKey = async (press: BrowserKeyPress) => {
    waitingKeys.current.push(press);
    if (sendingKeys.current) return;
    sendingKeys.current = true;
    while (waitingKeys.current.length > 0) {
      const keys = waitingKeys.current.splice(0, 50);
      const sent = await sendAction({ action: 'key', keys }, { quiet: true });
      if (!sent) waitingKeys.current = [];
    }
    sendingKeys.current = false;
  };

  // The wheel turns faster than the browser answers too: what was turned meanwhile goes as one.
  const handleScroll = async (scroll: PageScroll) => {
    const waiting = waitingScroll.current;
    waitingScroll.current = {
      ...scroll,
      dx: scroll.dx + (waiting?.dx ?? 0),
      dy: scroll.dy + (waiting?.dy ?? 0),
    };
    if (sendingScroll.current) return;
    sendingScroll.current = true;
    while (waitingScroll.current) {
      const next: PageScroll = waitingScroll.current;
      waitingScroll.current = null;
      if (!(await sendAction({ action: 'scroll', ...next }, { quiet: true }))) waitingScroll.current = null;
    }
    sendingScroll.current = false;
  };

  // The agent's check is watched here, so the browser is on the app's page before it starts.
  const handleRunQaBrowserCheck = async () => {
    setActing(true);
    setBanner({ kind: 'info', text: t('Preparing the QA check…') });
    try {
      const url = await targetBrowserUrl();
      if (url) await sendAction({ action: 'navigate', url });
    } catch (err) {
      // The agent can open the app itself, so the check is offered all the same.
      setBanner({ kind: 'err', text: errorMessage(err) });
    } finally {
      setActing(false);
    }
    setLiveFollow(true);
    setSideTab('activity');
    setPanelOpen(true);
    newTask({
      projectId: project.id,
      text: qaRequestPrompt(language),
      persona: 'qa',
      onStarted: (run) => {
        qaCheck.show(run.id);
        // Opening the app above may have kept the view on the project's tab; the check is what to watch.
        void sendAction({ action: 'follow_agent' });
      },
    });
  };

  const handleFixConsoleError = (entry: BrowserConsoleEntry) =>
    newTask({
      projectId: project.id,
      text: [
        t('Fix a browser console error'),
        t('The live browser reported this on {page}:', { page: snap?.targetUrl ?? t('the active page') }),
        `\`\`\`\n${entry.text}\n\`\`\``,
        t("Find and fix the cause, then run the project's build."),
      ].join('\n\n'),
    });

  const deviceSize = snap?.device ?? 'desktop';
  const consoleLogs = snap?.consoleLogs ?? [];
  const agentActions = snap?.agentActions ?? [];
  const errorCount = consoleLogs.filter((c) => c.level === 'error').length;

  const handleToggleSidePanel = (tab: 'activity' | 'console') => {
    panelChosen.current = true;
    if (panelOpen && sideTab === tab) {
      setPanelOpen(false);
    } else {
      setSideTab(tab);
      setPanelOpen(true);
    }
  };

  const lost = missed >= LOST_AFTER;
  const still = lost ? (
    <div className="live-browser-still" role="status">
      <span>
        {snap
          ? t('Connection lost. This picture is from {ago}.', {
              ago: timeAgo(new Date(pictureAt.current).toISOString()),
            })
          : t('Connection lost.')}
      </span>
      <button
        type="button"
        className="btn btn-sm"
        disabled={loading}
        onClick={() => void fetchSnapshot(false)}
      >
        {t('Try again')}
      </button>
    </div>
  ) : !liveFollow ? (
    <div className="live-browser-still" role="status">
      <span>{t('Paused')}</span>
      <button type="button" className="btn btn-sm" onClick={() => setLiveFollow(true)}>
        {t('Resume')}
      </button>
    </div>
  ) : null;

  return (
    <div
      ref={shell}
      className={fullscreen ? 'live-browser-shell-fullscreen' : 'live-browser-shell'}
      {...(fullscreen && { role: 'dialog', 'aria-modal': true, 'aria-label': t('Live browser') })}
    >
      {fullscreen && <CoveringKeyboard panel={shell} onClose={() => setFullscreen(false)} />}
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
        onUrlFocus={() => setEditingUrl(true)}
        // A typed address stays until it is opened, taken back with Escape or emptied.
        onUrlBlur={() => setEditingUrl(urlInput.trim() !== '' && urlInput !== (snap?.targetUrl ?? ''))}
        onUrlReset={() => setUrlInput(snap?.targetUrl ?? '')}
        onNavigateSubmit={(e) => void handleNavigateSubmit(e)}
        onBack={() => void sendAction({ action: 'back' })}
        onForward={() => void sendAction({ action: 'forward' })}
        onReload={() => void sendAction({ action: 'reload' })}
        onSelectTab={(tabId) => void sendAction({ action: 'select_tab', tabId })}
        onCloseTab={(tabId) => void sendAction({ action: 'close_tab', tabId })}
        onNewTab={() => void sendAction({ action: 'new_tab', url: 'about:blank' })}
        onToggleLiveFollow={() => setLiveFollow((v) => !v)}
        onTogglePlaytest={() => void handleTogglePlaytest()}
        pointing={pointing}
        onTogglePointing={() => (pointing ? stopPointing() : setPointing(true))}
        onOpenProjectDemo={() => void handleOpenProjectDemo()}
        endpoints={app.data?.status === 'running' ? (app.data.pages?.endpoints ?? []) : []}
        onOpenEndpoint={(endpoint) => void handleOpenEndpoint(endpoint)}
        onRunQaCheck={() => void handleRunQaBrowserCheck()}
        onRefreshSnapshot={() => void fetchSnapshot(false)}
        onChangeDeviceSize={(device) => void sendAction({ action: 'resize', device })}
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

      {qaCheck.runId && <QaCheckNote runId={qaCheck.runId} onHide={qaCheck.hide} />}

      {/* The check's own line says whose tab this is. */}
      {!(qaCheck.runId && snap?.following) && (
        <FollowingNote
          snap={snap}
          acting={acting}
          onFollow={() => void sendAction({ action: 'follow_agent' })}
        />
      )}

      {snap?.playtestResult && !snap.playtestActive && snap.playtestResult.endedAt !== closedResult && (
        <PlaytestResultNote
          result={snap.playtestResult}
          onClose={() => setClosedResult(snap.playtestResult?.endedAt)}
        />
      )}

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

      {pointing && (
        <PointPanel
          project={project}
          targetId={targetId}
          pointed={pointed}
          acting={acting}
          onLarger={() => pointed && void inspect(pointed.x, pointed.y, pointed.element.up + 1)}
          onClose={stopPointing}
        />
      )}

      <div className={`browser-studio-grid${panelOpen ? ' browser-studio-grid-with-panel' : ''}`}>
        <LiveBrowserViewport
          snap={pointed?.snap ?? snap}
          selected={pointed?.element.box ?? null}
          loading={loading}
          acting={acting}
          deviceSize={deviceSize}
          clickMarker={pointing ? null : clickMarker}
          typeInput={typeInput}
          onTypeInputChange={setTypeInput}
          onCanvasClick={(e) => void handleCanvasClick(e)}
          onPick={
            pointing
              ? (picture, x, y) => {
                  const rect = picture.getBoundingClientRect();
                  const at = screenshotPoint({ x: x * rect.width, y: y * rect.height }, rect, picture);
                  void inspect(at.x, at.y);
                }
              : undefined
          }
          onTypeSubmit={(e, submitKey) => void handleTypeSubmit(e, submitKey)}
          onPressKey={(press) => void handlePressKey(press)}
          onPasteText={(text) => void sendAction({ action: 'type', text }, { quiet: true })}
          onScroll={(scroll) => void handleScroll(scroll)}
          notice={still}
        />

        {panelOpen && (
          <LiveBrowserSidePanel
            sideTab={sideTab}
            onChangeSideTab={(tab) => {
              panelChosen.current = true;
              setSideTab(tab);
            }}
            onClosePanel={() => {
              panelChosen.current = true;
              setPanelOpen(false);
            }}
            agentActions={agentActions}
            consoleLogs={consoleLogs}
            errorCount={errorCount}
            onOpenTerminal={(runId) => navigate(runPath(runId, 'terminal'))}
            onFixConsoleError={handleFixConsoleError}
          />
        )}
      </div>
    </div>
  );
}

/** While the view covers the page: Escape leaves it, and Tab stays in it. */
function CoveringKeyboard({ panel, onClose }: { panel: RefObject<HTMLElement | null>; onClose: () => void }) {
  useModalFocus(panel, onClose);
  return null;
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
