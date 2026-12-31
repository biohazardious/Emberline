import type {
  AppEndpoint,
  BrowserDevice,
  BrowserTabInfo,
  BrowserViewportSnapshot,
} from '@emberline/protocol';
import {
  ArrowLeft,
  ArrowRight,
  Bot,
  Download,
  Maximize2,
  Minimize2,
  Monitor,
  MousePointerClick,
  Pause,
  Play,
  RotateCw,
  Smartphone,
  Square,
  Tablet,
  Target,
  Waypoints,
  X,
  Zap,
} from 'lucide-react';
import type { FormEvent } from 'react';
import { MoreMenu, type MoreMenuItem } from '../ui/MoreMenu';
import { t } from '../../i18n';
import { isOpenable, needsValue } from '../PreviewPageBar';

export interface LiveBrowserToolbarProps {
  snap: BrowserViewportSnapshot | null;
  loading: boolean;
  acting: boolean;
  liveFollow: boolean;
  fullscreen: boolean;
  /** The size of the page shown. */
  deviceSize: BrowserDevice;
  panelOpen: boolean;
  sideTab: 'activity' | 'console';
  errorCount: number;
  urlInput: string;
  onUrlInputChange: (next: string) => void;
  onUrlFocus: () => void;
  onUrlBlur: () => void;
  /** Back to the address of the page that is open. */
  onUrlReset: () => void;
  onNavigateSubmit: (e: FormEvent) => void;
  onBack: () => void;
  onForward: () => void;
  onReload: () => void;
  onSelectTab: (tabId: string) => void;
  onCloseTab: (tabId: string) => void;
  onNewTab: () => void;
  onToggleLiveFollow: () => void;
  onTogglePlaytest: () => void;
  /** Clicks on the picture select an element instead of clicking the page. */
  pointing: boolean;
  onTogglePointing: () => void;
  onOpenProjectDemo: () => void;
  /** What the app of the target answers while its preview runs. */
  endpoints: readonly AppEndpoint[];
  onOpenEndpoint: (endpoint: AppEndpoint) => void;
  onRunQaCheck: () => void;
  onRefreshSnapshot: () => void;
  onChangeDeviceSize: (size: BrowserDevice) => void;
  onToggleSidePanel: (tab: 'activity' | 'console') => void;
  onToggleFullscreen: () => void;
  onClose?: () => void;
}

const screenshotName = (snap: BrowserViewportSnapshot | null) => {
  const kind = /^data:image\/(png|jpeg|svg)/.exec(snap?.imageDataUrl ?? '')?.[1] ?? 'png';
  return `screenshot-${(snap?.capturedAt ?? '').slice(0, 19).replace(/[^\dT]/g, '-')}.${kind}`;
};

export function LiveBrowserToolbar({
  snap,
  loading,
  acting,
  liveFollow,
  fullscreen,
  deviceSize,
  panelOpen,
  sideTab,
  errorCount,
  urlInput,
  onUrlInputChange,
  onUrlFocus,
  onUrlBlur,
  onUrlReset,
  onNavigateSubmit,
  onBack,
  onForward,
  onReload,
  onSelectTab,
  onCloseTab,
  onNewTab,
  onToggleLiveFollow,
  onTogglePlaytest,
  pointing,
  onTogglePointing,
  onOpenProjectDemo,
  endpoints,
  onOpenEndpoint,
  onRunQaCheck,
  onRefreshSnapshot,
  onChangeDeviceSize,
  onToggleSidePanel,
  onToggleFullscreen,
  onClose,
}: LiveBrowserToolbarProps) {
  const tabs: BrowserTabInfo[] = snap?.tabs ?? [];
  const consoleCount = snap?.consoleLogs?.length ?? 0;
  // The page of an agent keeps the size the agent gave it.
  const sizeFixed = acting || !snap?.available || Boolean(snap.following);
  const activityCount = snap?.agentActions?.length ?? 0;

  const menuItems: MoreMenuItem[] = [
    {
      id: 'open-demo',
      label: t('Open project demo'),
      description: t('Start preview or build static demo'),
      icon: <Target className="icon" aria-hidden />,
      disabled: acting,
      onSelect: onOpenProjectDemo,
    },
    {
      id: 'playtest',
      label: snap?.playtestActive ? t('Stop playtest') : t('Start playtest'),
      description: t('Fill in fields and click through the app for 45 seconds'),
      icon: snap?.playtestActive ? (
        <Square className="icon" aria-hidden />
      ) : (
        <Bot className="icon" aria-hidden />
      ),
      disabled: acting,
      onSelect: onTogglePlaytest,
    },
    {
      id: 'qa-check',
      label: t('Run QA check'),
      description: t('Start an agent that tests the app, and watch it here'),
      icon: <Bot className="icon" aria-hidden />,
      disabled: acting,
      onSelect: onRunQaCheck,
    },
    {
      id: 'snapshot',
      label: t('Refresh the picture'),
      icon: <RotateCw className="icon" aria-hidden />,
      disabled: loading || acting,
      onSelect: onRefreshSnapshot,
    },
    {
      id: 'download-screenshot',
      label: t('Download screenshot'),
      icon: <Download className="icon" aria-hidden />,
      href: snap?.imageDataUrl ?? undefined,
      download: screenshotName(snap),
      disabled: !snap?.imageDataUrl,
    },
    {
      id: 'console',
      label:
        panelOpen && sideTab === 'console'
          ? t('Hide console')
          : t('Show console ({consoleCount})', { consoleCount }),
      description: errorCount > 0 ? t('{errorCount} error(s) recorded', { errorCount }) : undefined,
      icon: <Monitor className="icon" aria-hidden />,
      onSelect: () => onToggleSidePanel('console'),
    },
    {
      id: 'activity',
      label:
        panelOpen && sideTab === 'activity'
          ? t('Hide activity')
          : t('Show activity ({activityCount})', { activityCount }),
      icon: <Bot className="icon" aria-hidden />,
      onSelect: () => onToggleSidePanel('activity'),
    },
    {
      id: 'device-desktop',
      label: deviceSize === 'desktop' ? t('Resize desktop (active)') : t('Resize desktop'),
      description: t('{width} px width', { width: 1280 }),
      disabled: sizeFixed,
      icon: <Monitor className="icon" aria-hidden />,
      onSelect: () => onChangeDeviceSize('desktop'),
    },
    {
      id: 'device-tablet',
      label: deviceSize === 'tablet' ? t('Resize tablet (active)') : t('Resize tablet'),
      description: t('{width} px width', { width: 768 }),
      disabled: sizeFixed,
      icon: <Tablet className="icon" aria-hidden />,
      onSelect: () => onChangeDeviceSize('tablet'),
    },
    {
      id: 'device-mobile',
      label: deviceSize === 'mobile' ? t('Resize phone (active)') : t('Resize phone'),
      description: t('{width} px width', { width: 390 }),
      disabled: sizeFixed,
      icon: <Smartphone className="icon" aria-hidden />,
      onSelect: () => onChangeDeviceSize('mobile'),
    },
    {
      id: 'live-follow',
      label: liveFollow ? t('Pause live stream') : t('Resume live stream'),
      icon: liveFollow ? <Pause className="icon" aria-hidden /> : <Play className="icon" aria-hidden />,
      onSelect: onToggleLiveFollow,
    },
    {
      id: 'fullscreen',
      label: fullscreen ? t('Exit fullscreen') : t('Enter fullscreen'),
      icon: fullscreen ? (
        <Minimize2 className="icon" aria-hidden />
      ) : (
        <Maximize2 className="icon" aria-hidden />
      ),
      onSelect: onToggleFullscreen,
    },
  ];

  return (
    <>
      {/* There from the start, so that nothing below moves once the browser has connected. */}
      <div className="live-browser-tabs">
        {tabs.map((tab) => {
          const isActive = tab.active && !snap?.following;
          return (
            <div key={tab.id} className={`live-browser-tab${isActive ? ' live-browser-tab-active' : ''}`}>
              <button
                type="button"
                className="live-browser-tab-title"
                aria-current={isActive ? 'page' : undefined}
                onClick={() => onSelectTab(tab.id)}
              >
                {tab.title || tab.url || t('New tab')}
              </button>
              {tabs.length > 1 && (
                <button
                  type="button"
                  className="live-browser-tab-close"
                  onClick={() => onCloseTab(tab.id)}
                  aria-label={t('Close {title}', { title: tab.title || tab.url || t('New tab') })}
                >
                  <X className="icon" aria-hidden />
                </button>
              )}
            </div>
          );
        })}
        <button
          type="button"
          className="btn btn-sm btn-ghost live-browser-new-tab"
          disabled={!snap?.available}
          onClick={onNewTab}
          aria-label={t('Open tab')}
        >
          {t('Open tab')}
        </button>
      </div>

      <form onSubmit={onNavigateSubmit} className="browser-address-row">
        <span
          className={`pill pill-live live-browser-status-pill ${
            snap?.agentActive ? 'live-browser-status-pill-agent' : 'live-browser-status-pill-ready'
          }`}
        >
          <span className="dot" />
          <span className="live-browser-status-words" data-widest={t('Starting…')}>
            {snap?.agentActive ? (
              <>
                <Zap className="icon" aria-hidden /> {t('Agent active')}
              </>
            ) : snap?.available ? (
              t('Ready')
            ) : (
              t('Starting…')
            )}
          </span>
        </span>

        <button
          type="button"
          className="btn btn-sm"
          disabled={acting}
          onClick={onBack}
          aria-label={t('Back')}
        >
          <ArrowLeft className="icon" aria-hidden />
        </button>
        <button
          type="button"
          className="btn btn-sm"
          disabled={acting}
          onClick={onForward}
          aria-label={t('Forward')}
        >
          <ArrowRight className="icon" aria-hidden />
        </button>
        <button
          type="button"
          className="btn btn-sm"
          disabled={acting}
          onClick={onReload}
          aria-label={t('Reload current tab')}
        >
          <RotateCw className="icon" aria-hidden />
        </button>

        <input
          type="text"
          className="input mono browser-address-input"
          value={urlInput}
          onFocus={onUrlFocus}
          onBlur={onUrlBlur}
          onKeyDown={(e) => {
            if (e.key !== 'Escape') return;
            // Not the Escape that leaves the full screen.
            e.stopPropagation();
            onUrlReset();
          }}
          onChange={(e) => onUrlInputChange(e.target.value)}
          aria-label={t("Address as the runner's browser sees it")}
          placeholder="http://localhost:5173"
        />

        <button type="submit" className="btn btn-sm btn-primary" disabled={acting}>
          {t('Go')}
        </button>
        {endpoints.length > 0 && (
          <MoreMenu
            icon={Waypoints}
            className="live-browser-endpoints"
            label={t('Endpoints')}
            items={endpoints.map((endpoint) => ({
              id: `${endpoint.method} ${endpoint.path}`,
              label: <span className="mono">{`${endpoint.method} ${endpoint.path}`}</span>,
              description: !isOpenable(endpoint)
                ? t('Can change data, so it is only listed')
                : needsValue(endpoint)
                  ? t('Needs a value in the address')
                  : undefined,
              disabled: acting || !isOpenable(endpoint),
              onSelect: () => onOpenEndpoint(endpoint),
            }))}
          />
        )}

        <button
          type="button"
          className="btn btn-sm live-browser-point-toggle"
          aria-pressed={pointing}
          disabled={!snap?.imageDataUrl}
          onClick={onTogglePointing}
          title={t('Select a part of the page and say what should change')}
        >
          <MousePointerClick className="icon" aria-hidden />
          <span>{t('Select element')}</span>
        </button>

        {snap?.playtestActive && (
          <button type="button" className="btn btn-sm danger" disabled={acting} onClick={onTogglePlaytest}>
            <Square className="icon" aria-hidden /> {t('Stop playtest')}
          </button>
        )}

        <MoreMenu items={menuItems} ariaLabel={t('Browser tools')} />

        {onClose && (
          <button
            type="button"
            className="btn btn-sm btn-ghost"
            onClick={onClose}
            aria-label={t('Close live browser')}
          >
            <X className="icon" aria-hidden />
          </button>
        )}
      </form>
    </>
  );
}
