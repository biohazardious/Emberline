/**
 * Container previews in Preview & Build and Live Browser: which view a target opens with, the
 * texts of a preview's state, the runner browser's URL for a target, and the QA request text.
 */
import {
  BROWSER_CHECK_TITLE,
  PLAYTEST_HELD_MESSAGE,
  type BrowserAgentAction,
  type BrowserUrlResponse,
  type BrowserViewportSnapshot,
  type PreviewUse,
  type RunPreviewStatus,
  type WorkspaceDemoTarget,
} from '@emberline/protocol';
import { t, tServer } from './i18n';

/** The fields of a run's or main's preview status these helpers read (`unavailable`: main only). */
export type PreviewLike = Pick<
  RunPreviewStatus,
  'status' | 'kind' | 'port' | 'url' | 'error' | 'command' | 'detectedCommand' | 'framing' | 'uses'
> & {
  unavailable?: string;
};

/**
 * How long Live Browser waits for a preview to answer before it opens the static build: the
 * readiness timeout of a preview (120 s) plus a little, for it and for each project it starts first.
 */
export const PREVIEW_WAIT_MS = 125_000;
export const PREVIEW_POLL_MS = 2_000;

/** Core's prefix of a main preview whose refresh after a merge failed (it is then down). */
const REFRESH_FAILED = 'the refresh after a merge failed: ';

/**
 * The view a target opens with: its container preview when the approved worktree.yml previews a
 * compose service and the Docker engine can run it (main: core reports no `unavailable` reason;
 * a run: a compose preview, the engine and its worktree), else the static build. A preview that was
 * started (also a command preview, the fallback) stays the primary view, so its state and Stop stay
 * in reach. So does a command preview that brings up other projects, or that runs for them (main
 * has one only then): a static build shows nothing of them. Null until the status answered.
 */
export function choosePrimaryView(
  target: Pick<WorkspaceDemoTarget, 'kind' | 'exists'>,
  preview: PreviewLike | undefined,
  engineAvailable: boolean,
): 'container' | 'static' | null {
  if (!preview) return null;
  // A started preview (a command preview too: the fallback) stays in view with its state and Stop.
  if (preview.status !== 'stopped') return 'container';
  if (target.kind === 'main') return preview.unavailable ? 'static' : 'container';
  if (!target.exists) return 'static';
  if (preview.kind !== 'compose') return preview.uses?.length ? 'container' : 'static';
  return engineAvailable ? 'container' : 'static';
}

/** The projects a start brings up too, before the preview itself. */
export function startsToo(p: Pick<PreviewLike, 'uses'> | null | undefined): PreviewUse[] {
  return p?.uses?.filter((u) => !u.leftOut) ?? [];
}

/** The preview failed while a project it uses does not run: it may start without them. */
export function canStartAlone(p: PreviewLike): boolean {
  return p.status === 'failed' && startsToo(p).some((u) => u.status !== 'running');
}

/** The projects a preview uses in one line: how many, and which of them need a look. */
export function usesSummary(uses: readonly PreviewUse[]): {
  count: string;
  badge: { text: string; className: string };
  leftOut: string | null;
} {
  const all = startsToo({ uses: [...uses] });
  const running = all.filter((u) => u.status === 'running').length;
  const down = all.filter((u) => u.status === 'failed' || u.status === 'exited').map((u) => u.name);
  const badge = () => {
    if (down.length > 0)
      return { text: t('Not running: {names}', { names: down.join(', ') }), className: 'badge badge-bad' };
    if (all.some((u) => u.status === 'starting'))
      return {
        text: t('Starting: {running} of {total} run', { running, total: all.length }),
        className: 'badge badge-soft',
      };
    if (running === 0) return { text: t('Stopped'), className: 'badge' };
    if (running === all.length) return { text: t('All running'), className: 'badge badge-ok' };
    return { text: t('{running} of {total} run', { running, total: all.length }), className: 'badge' };
  };
  const out = uses.length - all.length;
  return {
    count: t('Projects it uses: {count}', { count: uses.length }),
    badge: badge(),
    leftOut: out > 0 ? t('{count} not started', { count: out }) : null,
  };
}

/** Why a start leaves a project out. */
export function leftOutText(reason: NonNullable<PreviewUse['leftOut']>): string {
  switch (reason) {
    case 'no_preview':
      return t('Not started: its main has nothing to preview.');
    case 'local_only':
      return t('Not started: it allows only local models, and this project does not.');
    case 'memory':
      return t('Not started: the server is short of memory. Stop other previews, then restart all.');
    case 'ports':
      return t('Not started: no preview port is free. Stop other previews, then restart all.');
  }
}

/** The preview's state as a badge. */
export function previewBadge(p: Pick<PreviewLike, 'status' | 'port'>): { text: string; className: string } {
  switch (p.status) {
    case 'running':
      return {
        text: p.port ? t('Running on :{port}', { port: p.port }) : t('Running'),
        className: 'badge badge-ok',
      };
    case 'starting':
      return { text: t('Starting…'), className: 'badge badge-soft' };
    case 'failed':
      return { text: t('Failed'), className: 'badge badge-bad' };
    case 'exited':
      return { text: t('Exited'), className: 'badge badge-warn' };
    default:
      return { text: t('Stopped'), className: 'badge' };
  }
}

/**
 * What went wrong with a failed or exited preview; null otherwise. A main preview whose refresh
 * after a merge failed was taken down: its hint says so and how to bring it back.
 */
export function previewProblem(
  p: PreviewLike,
): { title: string; detail: string; hint: string | null } | null {
  if (p.status !== 'failed' && p.status !== 'exited') return null;
  const error = p.error?.trim() || t('no reason was recorded');
  const refreshFailed = error.startsWith(REFRESH_FAILED);
  return {
    title:
      p.kind === 'compose'
        ? t('The container preview {status}', { status: p.status })
        : p.status === 'failed'
          ? t('The preview failed')
          : t('The preview ended'),
    detail: tServer(refreshFailed ? error.slice(REFRESH_FAILED.length) : error),
    hint: refreshFailed ? t('the refresh after the last merge failed — Start to retry') : null,
  };
}

/** The container view's body while no page is shown: what Start runs, or what is happening. */
export function previewEmptyText(p: PreviewLike, label: string): string {
  switch (p.status) {
    case 'starting':
      if (startsToo(p).some((u) => u.status !== 'running'))
        return t('Starting the projects it uses first; this can take a few minutes.');
      if (p.kind === 'command') return t('Starting the server; the first start can take a few minutes.');
      return t('Building and starting the container; the first start can take a few minutes.');
    case 'running':
      return t('The preview runs but has no address yet.');
    case 'failed':
    case 'exited':
      return t('Nothing is serving. Start to try again.');
    default: {
      const command = p.command ?? p.detectedCommand;
      if (p.kind === 'command')
        return command
          ? t('Start runs {what} from {label}.', { what: command, label })
          : t('Start runs the dev server from {label}.', { label });
      const what = command ?? t('the compose preview service');
      return t('Start runs {what} from {label} in the Docker engine.', { what, label });
    }
  }
}

/** Shown above a preview on an IPv6 address: core's frame policy then allows any http(s) origin. */
export const IPV6_FRAME_NOTE = t(
  "Emberline is open on an IPv6 address, which a browser's frame policy cannot name, so previews can be framed from any address. Open Emberline by its host name to limit that to the preview ports.",
);

/**
 * Whether the preview can show in a frame: an https page cannot frame a plain-http preview (mixed
 * content), so it opens in a new tab instead. A preview on an IPv6 address is framed with
 * {@link IPV6_FRAME_NOTE}.
 */
export function previewFrameMode(pageProtocol: string, url: string): { frame: boolean; note: string | null } {
  if (pageProtocol === 'https:' && url.startsWith('http:')) {
    return {
      frame: false,
      note: t('The preview is plain HTTP and this page is HTTPS, so it opens in a new tab.'),
    };
  }
  if (/^https?:\/\/\[/.test(url)) return { frame: true, note: IPV6_FRAME_NOTE };
  return { frame: true, note: null };
}

export const FRAMING_UNKNOWN_NOTE = t('If the preview stays blank, open it in a new tab.');
export const OPEN_IN_NEW_TAB = t('Open in new tab');

/** The refused panel's text; `reason` is core's header description (none: no parentheses). */
export function framingRefusedText(reason: string | null): string {
  return reason
    ? t('This app does not allow being shown inside another page ({reason}). Open it in a new tab.', {
        reason,
      })
    : t('This app does not allow being shown inside another page. Open it in a new tab.');
}

/**
 * How the running preview is shown: 'refused' (no iframe), 'unknown' (iframe plus a note) or
 * 'allowed'. A missing framing (older core, or not running) is 'allowed'.
 */
export function framingView(p: Pick<PreviewLike, 'status' | 'framing'>): 'allowed' | 'refused' | 'unknown' {
  if (p.status !== 'running' || !p.framing) return 'allowed';
  return p.framing.state === 'allowed' ? 'allowed' : p.framing.state;
}

/** The panel header's Open link: not for a refused app or a plain-http preview in an https page (the panel body has its own link). */
export function headerOpenShown(
  framing: 'allowed' | 'refused' | 'unknown',
  frameMode: { frame: boolean } | null,
): boolean {
  return framing !== 'refused' && frameMode?.frame !== false;
}

/**
 * Reload of the framing panel: shows the answer of the recheck, rereads the status only after a
 * failure, and runs one at a time (`ran` false: another was in flight).
 */
export async function recheckFraming<T>(
  inFlight: { current: boolean },
  deps: { post: () => Promise<T>; show: (status: T) => void; refresh: () => Promise<void> },
): Promise<{ ran: boolean; error: unknown }> {
  if (inFlight.current) return { ran: false, error: null };
  inFlight.current = true;
  try {
    deps.show(await deps.post());
    return { ran: true, error: null };
  } catch (error) {
    await deps.refresh().catch(() => undefined);
    return { ran: true, error };
  } finally {
    inFlight.current = false;
  }
}

/**
 * The task of Live Browser's QA check, for whichever agent gets it. It names no URL: the run opens its
 * own work through the `preview` tool, which knows where the run's preview answers for the runner.
 */
export function qaRequestPrompt(): string {
  return `${BROWSER_CHECK_TITLE}

Use the app the way a person would and report what works and what doesn't. This is a check: don't change any files.

1. Call the \`preview\` tool. It starts this run's own app if needed and returns the address to open. Without that tool, build the project and open $EMBERLINE_DEMO_URL.
2. Open that address with your browser tools (their names start with \`browser_\`) and try the main controls and flows: click, type, and look at the page after each step. If the app asks you to sign in, call the \`test_account\` tool for the login; never make one up.
3. Read the browser console for errors, and leave the app open.
4. Finish with the \`check_result\` tool: \`passed\`, \`problems\` with each problem as a finding, or \`not_tested\` with the reason.

If you have no browser tools, don't guess from the code: report \`not_tested\`, or say so in your answer.`;
}

export interface RunnerBrowserDeps {
  /** The target's container preview applies ({@link choosePrimaryView} is 'container'). */
  container: boolean;
  status: () => Promise<PreviewLike>;
  /** Starts the container preview; throws when core refuses (e.g. 409 without the engine). */
  start: () => Promise<PreviewLike>;
  /** Builds the static demo; its outcome does not matter here (browser-url says what exists). */
  buildStatic: () => Promise<void>;
  /** `GET /api/projects/:id/browser-url?target=`: the URL as the runner sees it. */
  browserUrl: () => Promise<BrowserUrlResponse>;
  sleep: (ms: number) => Promise<void>;
  now: () => number;
  describeError?: (err: unknown) => string;
}

export interface RunnerBrowserUrl {
  /** Where the runner browser goes; null when the target has nothing to open. */
  url: string | null;
  /** What to tell the person (why it is the static build, or why nothing opens). */
  message: string | null;
  /** The message reports a problem (show it as an error). */
  problem: boolean;
}

/**
 * Where Live Browser navigates the runner's browser for a target. With a container preview it
 * starts the preview when it is not running, waits for it (up to `timeoutMs`, and as long again for
 * each project it starts first), then asks core for
 * the runner-side URL; without one it builds the static demo first, as Open Live Demo always did.
 */
export async function resolveRunnerBrowserUrl(
  deps: RunnerBrowserDeps,
  opts: { timeoutMs: number; pollMs: number } = { timeoutMs: PREVIEW_WAIT_MS, pollMs: PREVIEW_POLL_MS },
): Promise<RunnerBrowserUrl> {
  const describe =
    deps.describeError ?? ((err: unknown) => (err instanceof Error ? err.message : String(err)));
  let previewError: string | null = null;
  if (deps.container) {
    try {
      let status = await deps.status();
      if (status.status !== 'running' && status.status !== 'starting') status = await deps.start();
      const deadline = deps.now() + opts.timeoutMs * (1 + startsToo(status).length);
      while (status.status === 'starting' && deps.now() < deadline) {
        await deps.sleep(Math.min(opts.pollMs, Math.max(0, deadline - deps.now())));
        status = await deps.status();
      }
      const problem = previewProblem(status);
      if (problem) previewError = `${problem.title}: ${problem.detail}`;
    } catch (err) {
      previewError = t('The preview could not start: {describe}', { describe: describe(err) });
    }
  } else {
    await deps.buildStatic().catch(() => undefined);
  }

  const res = await deps.browserUrl();
  if (!res.url) {
    const message = previewError
      ? t('{previewError}. There is nothing else to open yet.', { previewError })
      : t('Nothing to open yet: {note}.', {
          note: (res.note && tServer(res.note)) ?? t('build the project or start its preview first'),
        });
    return { url: null, message, problem: true };
  }
  if (previewError && res.kind === 'static') {
    return {
      url: res.url,
      message: t('{previewError}. Opening the static build instead.', { previewError }),
      problem: true,
    };
  }
  return { url: res.url, message: res.note ? tServer(res.note) : null, problem: false };
}

/**
 * What a browser tool call did, in words: the values of its summary (`url: … · element: …`, written by
 * core) in a sentence. The playtest's steps are sentences already.
 */
export function browserStepText(act: Pick<BrowserAgentAction, 'toolName' | 'summary'>): string {
  const values: Record<string, string> = {};
  for (const part of act.summary.split(' · ')) {
    const m = /^(url|element|text|key|filename): ([\s\S]+)$/.exec(part);
    if (m) values[m[1]!] = m[2]!;
  }
  const { url, element, text, key } = values;
  switch (act.toolName) {
    case 'browser_navigate':
      return url ? t('Opened {url}', { url }) : t('Opened a page');
    case 'browser_navigate_back':
      return t('Went back');
    case 'browser_click':
      return element ? t('Clicked {element}', { element }) : t('Clicked on the page');
    case 'browser_hover':
      return element ? t('Pointed at {element}', { element }) : t('Pointed at the page');
    case 'browser_type':
      return element ? t('Typed into {element}', { element }) : t('Typed text');
    case 'browser_fill_form':
      return t('Filled in a form');
    case 'browser_select_option':
      return element ? t('Chose an option in {element}', { element }) : t('Chose an option');
    case 'browser_press_key':
      return key ? t('Pressed {key}', { key }) : t('Pressed a key');
    case 'browser_snapshot':
      return t('Read the page');
    case 'browser_take_screenshot':
      return t('Took a screenshot');
    case 'browser_console_messages':
      return t('Checked the console for errors');
    case 'browser_network_requests':
      return t('Checked the network requests');
    case 'browser_wait_for':
      return text ? t('Waited for "{text}"', { text }) : t('Waited for the page');
    case 'browser_evaluate':
    case 'browser_run_code':
      return t('Ran a script in the page');
    case 'browser_resize':
      return t('Resized the page');
    case 'browser_tabs':
      return t('Looked at the open tabs');
    case 'playwright_cli':
      return t('Ran a browser script: {summary}', { summary: act.summary });
    default:
      // A call without arguments has `{}` for a summary.
      return (act.summary !== '{}' && tServer(act.summary)) || act.toolName.replaceAll('_', ' ');
  }
}

/** How long the place of a click or of typing stays marked on the picture. */
const POINTER_SHOWN_MS = 4_000;

/** The marker of the last input on the shown page, null when there was none lately. */
export function shownPointer(
  snap: Pick<BrowserViewportSnapshot, 'pointer' | 'capturedAt'> | null,
): { left: string; top: string; text: string } | null {
  const p = snap?.pointer;
  if (!p || Date.parse(snap.capturedAt) - Date.parse(p.at) > POINTER_SHOWN_MS) return null;
  return {
    left: `${p.x * 100}%`,
    top: `${p.y * 100}%`,
    text:
      p.kind === 'type' ? t('Typing: {label}', { label: p.label }) : t('Click: {label}', { label: p.label }),
  };
}

/** A click on the picture in the screenshot's own pixels, which is what the browser daemon takes. */
export function screenshotPoint(
  at: { x: number; y: number },
  shown: { width: number; height: number },
  image: { naturalWidth: number; naturalHeight: number },
): { x: number; y: number } {
  return {
    x: Math.round((at.x / shown.width) * (image.naturalWidth || 1280)),
    y: Math.round((at.y / shown.height) * (image.naturalHeight || 720)),
  };
}

export const LIVE_BROWSER_FOLLOWING_NOTE = t(
  "An agent of this project is using the browser, so this shows its tab. The project's own tab comes back when it stops.",
);

export const LIVE_BROWSER_CAN_FOLLOW_NOTE = t('An agent is using the browser.');
export const FOLLOW_AGENT = t('Follow it');

type FollowFields = Pick<BrowserViewportSnapshot, 'following' | 'canFollow'>;

/**
 * The line above the viewport while the Live Browser follows an agent, or while an agent uses the
 * browser and the person stays on the project's tab; null otherwise.
 */
export function liveBrowserNote(snap: FollowFields | null): string | null {
  if (snap?.following) return LIVE_BROWSER_FOLLOWING_NOTE;
  return snap?.canFollow ? LIVE_BROWSER_CAN_FOLLOW_NOTE : null;
}

/** True when the note offers the "Follow it" button (the `follow_agent` action). */
export function offersFollow(snap: FollowFields | null): boolean {
  return Boolean(snap?.canFollow && !snap.following);
}

export { PLAYTEST_HELD_MESSAGE };
export const PLAYTEST_ELSEWHERE_TEXT = t(
  'Auto-Interact is running for another project. Start it here once that one stops.',
);
export const PLAYTEST_STARTED_TEXT = t(
  'Playtest started. For 45 seconds it fills in fields and clicks through the app, or plays it if it is a game.',
);

export const PLAYTEST_SHARED_ONLY_TEXT = t(
  "Auto-Interact runs only in the shared browser, not in an agent's own browser. Show this project's tab, then start it again.",
);
export const PLAYTEST_NO_TAB_TEXT = t(
  "Auto-Interact did not start: this project's browser tab was not open yet. Start it again once the tab shows.",
);
export const PLAYTEST_TAB_NOT_SHOWN_TEXT = t(
  "Auto-Interact did not start: the view was not on this project's tab. It is now, so start it again.",
);
/** A daemon older than `playtestNotStarted` does not say why. */
export const PLAYTEST_NOT_STARTED_TEXT = t(
  "Auto-Interact did not start. Show this project's tab in the shared browser, then start it again.",
);

const PLAYTEST_NOT_STARTED: Record<NonNullable<BrowserViewportSnapshot['playtestNotStarted']>, string> = {
  agent_browser: PLAYTEST_SHARED_ONLY_TEXT,
  no_tab: PLAYTEST_NO_TAB_TEXT,
  tab_not_shown: PLAYTEST_TAB_NOT_SHOWN_TEXT,
};

/** `playtestRefusal`: the banner says another project runs Auto-Interact; it goes once that one stops. */
export type LiveBanner = {
  kind: 'ok' | 'err' | 'info';
  text: string;
  playtestRefusal?: true;
  nothingOpen?: boolean;
};

/** The banner after Start Auto-Interact: started, refused (another project runs it), not started here, or none. */
export function playtestStartBanner(
  res: Pick<BrowserViewportSnapshot, 'playtestActive' | 'playtestElsewhere' | 'playtestNotStarted'> | null,
): LiveBanner | undefined {
  if (!res) return undefined;
  if (res.playtestElsewhere) return { kind: 'info', text: PLAYTEST_ELSEWHERE_TEXT, playtestRefusal: true };
  if (res.playtestActive) return { kind: 'ok', text: PLAYTEST_STARTED_TEXT };
  const text = res.playtestNotStarted ? PLAYTEST_NOT_STARTED[res.playtestNotStarted] : undefined;
  return { kind: 'info', text: text ?? PLAYTEST_NOT_STARTED_TEXT };
}

/** The banner for a start or stop the daemon refused (flagged, never matched by its text). */
export function playtestRefusalBanner(
  res: Pick<BrowserViewportSnapshot, 'playtestHeldByOther' | 'message'>,
): LiveBanner | undefined {
  return res.playtestHeldByOther
    ? { kind: 'info', text: tServer(res.message ?? PLAYTEST_HELD_MESSAGE), playtestRefusal: true }
    : undefined;
}

/**
 * The banner after a poll: a start or stop refusal goes once the other project's Auto-Interact stopped,
 * and that there is nothing to open once an agent has the app open.
 */
export function bannerAfterSnapshot(
  b: LiveBanner | undefined,
  snap: Pick<BrowserViewportSnapshot, 'playtestElsewhere' | 'following'>,
): LiveBanner | undefined {
  if (b?.nothingOpen && snap.following) return undefined;
  return b?.playtestRefusal && !snap.playtestElsewhere ? undefined : b;
}
