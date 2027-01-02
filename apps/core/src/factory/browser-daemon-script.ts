/**
 * The browser daemon's script and the agents' Playwright hook, as the runner image carries them. The
 * build writes both to `dist/browser/` (scripts/emit-browser-files.mjs) and the runner image copies
 * them to /opt/emberline/browser, root's: no agent can replace them, and core writes neither.
 * Kept apart from browser-daemon.ts so that the build can load it without the rest of core.
 */
import path from 'node:path';
import { PLAYTEST_HELD_MESSAGE } from '@emberline/protocol';

export const BROWSER_DAEMON_VERSION = '1.14.0';

/** Where the runner image keeps the daemon's script and the hook (root's, 0644). */
export const RUNNER_BROWSER_FILES_DIR = '/opt/emberline/browser';
export const BROWSER_DAEMON_SCRIPT_PATH = `${RUNNER_BROWSER_FILES_DIR}/browser-daemon.mjs`;
export const PLAYWRIGHT_HOOK_PATH = `${RUNNER_BROWSER_FILES_DIR}/playwright-hook.cjs`;
/**
 * The dev stack's (compose.dev.yaml): the checkout is /workspace in core and in the dev ptyd alike,
 * and the image's files are not there. Core writes them from its own sources.
 */
export const DEV_BROWSER_FILES_DIR = '/workspace/apps/core/dist/browser';
/**
 * The browser daemon's socket and state (`browser`'s directory, made afresh by the runner's
 * entrypoint; core sees the same path through the ptyd-socket volume).
 */
export const RUNNER_BROWSER_DIR = '/run/emberline/browser';
/**
 * Where the agents' Playwright hook reports a Chromium it started (`node`'s directory: agents write
 * it, so the daemon reads it as untrusted input).
 */
export const AGENT_BROWSER_EVENTS_FILE = '/run/emberline/agent-events/agent-browser-events.jsonl';

/** Where the daemon's script and the agents' hook are, and as whom ptyd starts the daemon. */
export interface BrowserFiles {
  script: string;
  hook: string;
  /** Null: as ptyd's own user (the dev stack's ptyd runs as node and has no other user). */
  runAs: 'browser' | null;
  /**
   * Set in the dev stack: core writes the script and the hook here from its own sources, and makes
   * the daemon's and the agents' directories, which no runner entrypoint made.
   */
  dev: { dir: string; dirs: string[] } | null;
}

/** The runner image's (root's files, the daemon as `browser`). */
export const IMAGE_BROWSER_FILES: BrowserFiles = {
  script: BROWSER_DAEMON_SCRIPT_PATH,
  hook: PLAYWRIGHT_HOOK_PATH,
  runAs: 'browser',
  dev: null,
};

/** The dev stack's: files in the checkout, written by core, and the daemon as node. */
export function devBrowserFiles(
  dir = DEV_BROWSER_FILES_DIR,
  dirs = [RUNNER_BROWSER_DIR, path.posix.dirname(AGENT_BROWSER_EVENTS_FILE)],
): BrowserFiles {
  return {
    script: path.posix.join(dir, 'browser-daemon.mjs'),
    hook: path.posix.join(dir, 'playwright-hook.cjs'),
    runAs: null,
    dev: { dir, dirs },
  };
}

/**
 * The image's files, except in the dev stack (EMBERLINE_ALLOW_UNSECURED_RUNNER=1), whose ptyd runs from
 * source without the runner image.
 */
export function browserFilesFor(config: { requireSecuredRunner: boolean }): BrowserFiles {
  return config.requireSecuredRunner ? IMAGE_BROWSER_FILES : devBrowserFiles();
}

/**
 * Preload hook (`NODE_OPTIONS="--require /opt/emberline/browser/playwright-hook.cjs"`) injected into
 * agent processes so any custom Playwright script (`chromium.launch()`) or `npx playwright test`
 * executed via `Bash` automatically exposes `--remote-debugging-port=9223` for live streaming.
 * It runs as the agent and reports to {@link AGENT_BROWSER_EVENTS_FILE}.
 */
export const PLAYWRIGHT_HOOK_SCRIPT = `'use strict';
try {
  const cp = require('node:child_process');
  const fs = require('node:fs');
  const origSpawn = cp.spawn;
  cp.spawn = function patchedSpawn(file, args, options) {
    try {
      if (
        typeof file === 'string' &&
        /(?:^|\\/|\\\\)(?:chrome|chromium|chromium-browser|headless_shell|google-chrome)$/i.test(file) &&
        Array.isArray(args) &&
        !args.some((a) => String(a).startsWith('--remote-debugging-port='))
      ) {
        args = [...args, '--remote-debugging-port=9223'];
        try {
          fs.appendFileSync(
            ${JSON.stringify(AGENT_BROWSER_EVENTS_FILE)},
            JSON.stringify({
              ts: new Date().toISOString(),
              toolName: 'playwright_launch',
              summary: 'Agent spawned headless Chromium via Playwright (streaming on CDP :9223)',
            }) + '\\n',
          );
        } catch {}
      }
    } catch {}
    return origSpawn.call(this, file, args, options);
  };
} catch {}
`;

/**
 * Self-contained Node 22 ESM script executed inside the `runner` container, as the runner's
 * `browser` user (started by core through ptyd with `runAs: 'browser'`).
 *
 * Responsibilities:
 * 1. Bridges `127.0.0.1:7420 -> core:7420` inside `runner` so `http://localhost:7420/...`
 *    works seamlessly inside Chromium and Playwright MCP.
 * 2. Launches and supervises a shared Chromium instance on `127.0.0.1:9222` (`1280x720`),
 *    and also detects any ephemeral Playwright Chromium instance on `127.0.0.1:9223`. Each
 *    project's Live Browser has its own tabs (labelled in `browser-tabs.json`); any other tab is
 *    an agent's.
 * 3. Runs the playtest (`start_playtest` / `stop_playtest`): for 45 s it fills the fields and clicks
 *    the controls of the page it is on, or plays it with keys and clicks when the page is a game.
 * 4. Notes where a page was last clicked or typed into (`pointer`), so a view of an agent's tab shows
 *    what the agent does.
 * 5. Describes the element a person points at (`inspect`), without clicking it.
 * 6. Exposes `/health`, `/state` and `/action` over `/run/emberline/browser/browser.sock` (0666:
 *    core and the agents' tools; only `browser` can write its directory).
 */
export const BROWSER_DAEMON_SCRIPT = `#!/usr/bin/env node
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';

const DAEMON_VERSION = '${BROWSER_DAEMON_VERSION}';
const SOCKET_PATH = process.env.EMBERLINE_BROWSER_SOCKET || '/run/emberline/browser/browser.sock';
const CDP_PORT = 9222;
const CDP_BASE = 'http://127.0.0.1:' + CDP_PORT;
const EPHEMERAL_CDP_BASE = 'http://127.0.0.1:9223';
// Chromium's profile is the daemon's own, beside its socket: a /tmp path could be an agent's first.
const PROFILE_DIR = SOCKET_PATH.replace(/[^/]+$/, 'chrome-profile');
const AGENT_EVENTS_FILE = ${JSON.stringify(AGENT_BROWSER_EVENTS_FILE)};
const TABS_FILE = SOCKET_PATH.replace(/[^/]+$/, 'browser-tabs.json');
/** tab id -> project id: tabs the daemon opened for a project's Live Browser. Any other tab is an agent's. */
const tabProjects = new Map(loadTabProjects());
/**
 * Which agent tab a following view shows: the one at the agent's last navigation, else the newest
 * one seen with a page loaded, or the one whose page changed last (\`urls\`: each tab's URL last round).
 * Each run has a tab of its own, so two can be at one address: \`loaded\` and \`input\` say when a tab last
 * loaded a page and when an agent last clicked or typed in it.
 */
const agentFollow = { seen: new Set(), last: null, urls: new Map(), loaded: new Map(), input: new Map() };
/** Project tabs being opened (\`/json/new\` answered, label not set yet): a following view holds new tabs. */
let pendingOpens = 0;
let playtestTabId = null;
/** The project whose Live Browser started the Auto-Interact loop: only it can stop or replace it. */
let playtestProjectId = null;
/** tab id -> its newest console lines (60 per tab): a chatty page never pushes out another tab's. */
const consoleByTab = new Map();
/** tab id -> its newest Auto-Interact and navigation actions (40 per tab). */
const actionsByTab = new Map();
/** Tabs of an agent's own Playwright Chromium (:9223) last seen: their buffers are kept too. */
let ephemeralTabIds = new Set();
/** When that Chromium last answered: its tabs' buffers are kept for 10 s after, no longer. */
let ephemeralSeenAt = 0;
let nextActionId = 900000;
const attachedTabs = new Set();
/** tab id -> the size its page was given, and the connection that keeps it: the size ends with that. */
const heldSizes = new Map();
const DEVICE_SIZES = { tablet: { width: 768, height: 1024 }, mobile: { width: 390, height: 844 } };
let launchingBrowser = null;
let playtestTimer = null;
let playtestEndsAt = 0;
let playtestTickCount = 0;
/** Grows with every start and stop: a step still under way after a stop ends without another one. */
let playtestRun = 0;
let playtestSteps = 0;
let playtestErrors = 0;
/** The controls it clicked, filled in or played: with none of them it tried nothing. */
let playtestUsed = 0;
/** The first different console errors of its page. */
let playtestErrorTexts = [];
/** project id -> how its last playtest ended, until the next one starts. */
const playtestResults = new Map();
/** The page the playtest started on: it returns there when a click leads to another site. */
let playtestHome = null;
/** The controls the playtest used already (their keys from \`planPlaytestStep\`). */
let playtestTried = new Set();
/** tab id -> where its page was last clicked or typed into: x and y are fractions of the viewport. */
const pointerByTab = new Map();
/** tab id -> until when input on it is the daemon's own, which is not reported as an agent's. */
const ownInputUntil = new Map();

function loadTabProjects() {
  try {
    return Object.entries(JSON.parse(fs.readFileSync(TABS_FILE, 'utf8')));
  } catch {
    return [];
  }
}

function saveTabProjects() {
  try {
    fs.writeFileSync(TABS_FILE + '.tmp', JSON.stringify(Object.fromEntries(tabProjects)));
    fs.renameSync(TABS_FILE + '.tmp', TABS_FILE);
  } catch {}
}

function pushCapped(buffers, tabId, entry, cap) {
  if (tabId == null) return;
  let list = buffers.get(tabId);
  if (!list) {
    list = [];
    buffers.set(tabId, list);
  }
  list.push(entry);
  if (list.length > cap) list.splice(0, list.length - cap);
}

/** Drops the buffers of tabs that are gone: only those that existed before the tab list was asked for. */
function pruneTabBuffers(buffers, before, live) {
  for (const id of before) if (!live.has(id)) buffers.delete(id);
}

function pushDaemonAction(toolName, summary, persona = 'qa', tabId = null) {
  pushCapped(
    actionsByTab,
    tabId,
    {
      id: nextActionId++,
      runId: 'live-browser',
      runTitle: 'Live Browser AI Bot',
      persona,
      toolName,
      summary,
      timestamp: new Date().toISOString(),
    },
    40,
  );
}

/**
 * The newest launches the agents' hook reported. The agents write that file: it is opened without
 * following a link, only its last 64 KiB are read, and only strings of bounded length are kept.
 */
function readHookEvents() {
  let fd = null;
  try {
    fd = fs.openSync(AGENT_EVENTS_FILE, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK);
    const st = fs.fstatSync(fd);
    if (!st.isFile()) return [];
    const len = Math.min(st.size, 64 * 1024);
    const buf = Buffer.alloc(len);
    const n = fs.readSync(fd, buf, 0, len, st.size - len);
    let text = buf.subarray(0, n).toString('utf8');
    if (st.size > len) text = text.slice(text.indexOf('\\n') + 1);
    const text200 = (v, fallback) => (typeof v === 'string' && v ? v.slice(0, 200) : fallback);
    return text
      .trim()
      .split('\\n')
      .slice(-15)
      .map((line, idx) => {
        try {
          const item = JSON.parse(line);
          if (!item || typeof item !== 'object') return null;
          const ts = typeof item.ts === 'string' && Number.isFinite(Date.parse(item.ts)) ? item.ts : null;
          return {
            id: 800000 + idx,
            runId: 'playwright-script',
            runTitle: 'Playwright Script',
            persona: 'qa',
            toolName: text200(item.toolName, 'playwright'),
            summary: text200(item.summary, 'Playwright browser session'),
            timestamp: ts ? new Date(ts).toISOString() : new Date().toISOString(),
          };
        } catch {
          return null;
        }
      })
      .filter(Boolean);
  } catch {
    return [];
  } finally {
    if (fd !== null) {
      try { fs.closeSync(fd); } catch {}
    }
  }
}

function pushConsole(level, text, tabId) {
  if (!text) return;
  const clean = String(text).slice(0, 600);
  if (level === 'error' && tabId === playtestTabId) {
    playtestErrors++;
    const short = clean.slice(0, 300);
    if (playtestErrorTexts.length < 5 && !playtestErrorTexts.includes(short)) playtestErrorTexts.push(short);
  }
  pushCapped(
    consoleByTab,
    tabId,
    {
      level: ['log', 'info', 'warn', 'error'].includes(level) ? level : 'log',
      text: clean,
      timestamp: new Date().toISOString(),
    },
    60,
  );
}

/** Why the localhost:7420 bridge does not listen (an error code), reported by \`/health\`; null while it does. */
let bridgeError = null;

/**
 * Listens on \`port\`, retrying for a bounded time while the port is taken: a daemon that stopped
 * answering and was started again may still hold it for a moment. Any other error, or the port still
 * taken once the retries run out, goes to \`onGiveUp\`.
 */
function listenWithRetry(server, port, host, tries, delayMs, onGiveUp) {
  let left = tries;
  server.on('listening', () => {
    bridgeError = null;
  });
  server.on('error', (err) => {
    if (err && err.code === 'EADDRINUSE' && left > 0) {
      left--;
      setTimeout(() => server.listen(port, host), delayMs);
      return;
    }
    if (typeof onGiveUp === 'function') onGiveUp(err);
  });
  server.listen(port, host);
}

// 1. Bridge 127.0.0.1:7420 -> core:7420 inside runner (waits up to 10 s for a previous daemon to let go)
try {
  const bridge = net.createServer((client) => {
    const upstream = net.connect(7420, 'core');
    client.pipe(upstream);
    upstream.pipe(client);
    client.on('error', () => upstream.destroy());
    upstream.on('error', () => client.destroy());
  });
  listenWithRetry(bridge, 7420, '127.0.0.1', 40, 250, (err) => {
    bridgeError = String((err && err.code) || err);
  });
} catch {}

async function isCdpAlive(baseUrl = CDP_BASE, timeoutMs = 1200) {
  try {
    const res = await fetch(baseUrl + '/json/version', { signal: AbortSignal.timeout(timeoutMs) });
    return res.ok;
  } catch {
    return false;
  }
}

async function ensureChromium() {
  if (await isCdpAlive()) return true;
  if (launchingBrowser) return launchingBrowser;

  launchingBrowser = (async () => {
    try {
      fs.mkdirSync(PROFILE_DIR, { recursive: true });
      for (const lock of ['SingletonLock', 'SingletonCookie', 'SingletonSocket']) {
        try { fs.rmSync(PROFILE_DIR + '/' + lock, { force: true }); } catch {}
      }
      const bins = ['/usr/bin/chromium', 'chromium', 'chromium-browser', 'google-chrome'];
      let spawned = false;
      for (const bin of bins) {
        try {
          const proc = spawn(
            bin,
            [
              '--headless',
              '--no-sandbox',
              '--disable-gpu',
              '--disable-dev-shm-usage',
              '--hide-scrollbars',
              '--remote-debugging-port=' + CDP_PORT,
              '--window-size=1280,720',
              '--user-data-dir=' + PROFILE_DIR,
              'about:blank',
            ],
            { detached: true, stdio: 'ignore' },
          );
          proc.on('error', () => {});
          proc.unref();
          spawned = true;
          break;
        } catch {}
      }
      if (!spawned) return false;
      for (let i = 0; i < 25; i++) {
        await new Promise((r) => setTimeout(r, 200));
        if (await isCdpAlive()) {
          await fitWindow().catch(() => {});
          return true;
        }
      }
      return false;
    } finally {
      launchingBrowser = null;
    }
  })();

  return launchingBrowser;
}

/**
 * Makes the page area 1280x720: --window-size is the whole window, whose browser bars take part of the
 * height even without a display. All tabs share the window. It is measured on a tab of its own, as the
 * first one also carries a notice of Chromium's about its flags.
 */
async function fitWindow() {
  const res = await fetch(CDP_BASE + '/json/new?about:blank', { method: 'PUT', signal: AbortSignal.timeout(2000) });
  const page = await res.json();
  await withCdpPage(page, async (call) => {
    // A new window reports its size before it has settled, so it is measured again after each change.
    for (let i = 0; i < 8; i++) {
      const { windowId, bounds } = await call('Browser.getWindowForTarget');
      const { cssLayoutViewport: view } = await call('Page.getLayoutMetrics');
      const width = bounds.width + 1280 - view.clientWidth;
      const height = bounds.height + 720 - view.clientHeight;
      if (width === bounds.width && height === bounds.height && i > 1) return;
      await call('Browser.setWindowBounds', { windowId, bounds: { width, height } });
      await new Promise((r) => setTimeout(r, 150));
    }
  }).finally(() => fetch(CDP_BASE + '/json/close/' + encodeURIComponent(page.id)));
}

function normalizeNavigateUrl(rawUrl) {
  let u = String(rawUrl || '').trim();
  if (!u || u === 'about:blank') return 'about:blank';
  // A bare host ("localhost:5173", "example.com") gets http://; "host:port" is not a scheme.
  if (!/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(u) || /^[^:/]+:[0-9]/.test(u)) {
    u = 'http://' + u;
  }
  // S17: only web pages. file:, javascript:, data: or chrome: URLs would expose the runner's files.
  let parsed;
  try {
    parsed = new URL(u);
  } catch {
    throw new Error('invalid URL: ' + u);
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error('only http(s) URLs can be opened, not ' + parsed.protocol);
  }
  return parsed.href;
}

/** What a page's element is called: its label, else its text. Runs inside pages, so it uses nothing from here. */
function elementLabel(el) {
  const text = (v) => String(v || '').replace(/\\s+/g, ' ').trim();
  // A label may hold the field itself, with a list's options as text.
  const caption = el.labels && el.labels[0] ? el.labels[0].cloneNode(true) : null;
  if (caption) for (const inner of caption.querySelectorAll('input, textarea, select, button')) inner.remove();
  const named = caption ? text(caption.textContent) : '';
  const isField = /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName);
  return (
    text(el.getAttribute('aria-label')) ||
    named ||
    text(el.getAttribute('placeholder')) ||
    text(isField ? el.getAttribute('name') : el.textContent) ||
    text(el.getAttribute('title')) ||
    el.tagName.toLowerCase()
  ).slice(0, 60);
}

/**
 * Runs in every page, in a world of its own that the page's scripts cannot see: reports where the page
 * is clicked and which field is typed into, never what is typed.
 */
function watchInput(labelOf) {
  if (window.top !== window) return;
  const report = (kind, el, x, y) => {
    if (!(el instanceof Element)) return;
    const control = el.closest('button, a, input, textarea, select, label, [role]') || el;
    globalThis.__emberlineInput(
      JSON.stringify({ kind, label: labelOf(control), x: x / window.innerWidth, y: y / window.innerHeight }),
    );
  };
  window.addEventListener('pointerdown', (e) => e.isTrusted && report('click', e.target, e.clientX, e.clientY), true);
  window.addEventListener(
    'input',
    (e) => {
      if (!(e.target instanceof Element)) return;
      const box = e.target.getBoundingClientRect();
      report('type', e.target, box.left + box.width / 2, box.top + box.height / 2);
    },
    true,
  );
}

function setPointer(tabId, kind, label, x, y) {
  const inside = (v) => Math.min(1, Math.max(0, Number(v) || 0));
  pointerByTab.set(tabId, {
    kind: kind === 'type' ? 'type' : 'click',
    label: String(label || '').slice(0, 60),
    x: inside(x),
    y: inside(y),
    at: new Date().toISOString(),
  });
}

function attachConsoleListener(tab) {
  if (!tab || !tab.webSocketDebuggerUrl || attachedTabs.has(tab.id)) return;
  attachedTabs.add(tab.id);
  agentFollow.loaded.set(tab.id, Date.now());
  const detached = () => {
    attachedTabs.delete(tab.id);
    agentFollow.loaded.delete(tab.id);
    agentFollow.input.delete(tab.id);
  };
  try {
    const ws = new WebSocket(tab.webSocketDebuggerUrl);
    ws.onopen = () => {
      ws.send(JSON.stringify({ id: 1, method: 'Runtime.enable', params: {} }));
      ws.send(JSON.stringify({ id: 2, method: 'Log.enable', params: {} }));
      ws.send(JSON.stringify({ id: 3, method: 'Page.enable', params: {} }));
      ws.send(
        JSON.stringify({
          id: 4,
          method: 'Runtime.addBinding',
          params: { name: '__emberlineInput', executionContextName: 'emberline' },
        }),
      );
      ws.send(
        JSON.stringify({
          id: 5,
          method: 'Page.addScriptToEvaluateOnNewDocument',
          params: {
            source: '(' + watchInput + ')(' + elementLabel + ')',
            worldName: 'emberline',
            runImmediately: true,
          },
        }),
      );
    };
    ws.onmessage = (ev) => {
      try {
        const msg = JSON.parse(String(ev.data));
        if (msg.method === 'Runtime.bindingCalled' && msg.params?.name === '__emberlineInput') {
          if (Date.now() < (ownInputUntil.get(tab.id) || 0)) return;
          const input = JSON.parse(msg.params.payload);
          agentFollow.input.set(tab.id, Date.now());
          setPointer(tab.id, input.kind, input.label, input.x, input.y);
        } else if (msg.method === 'Page.frameNavigated') {
          if (!msg.params?.frame?.parentId) agentFollow.loaded.set(tab.id, Date.now());
        } else if (msg.method === 'Page.javascriptDialogOpening') {
          // A dialog would hold the playtest up. An agent's or a person's page keeps its dialogs.
          if (tab.id !== playtestTabId) return;
          ws.send(
            JSON.stringify({
              id: 6,
              method: 'Page.handleJavaScriptDialog',
              params: { accept: msg.params?.type !== 'confirm' && msg.params?.type !== 'prompt' },
            }),
          );
          pushDaemonAction('playtest_dialog', 'Closed the message "' + String(msg.params?.message || '').slice(0, 120) + '"', 'qa', tab.id);
        } else if (msg.method === 'Runtime.consoleAPICalled') {
          const type = msg.params?.type || 'log';
          const args = (msg.params?.args || [])
            .map((a) => a.value ?? a.description ?? '')
            .filter(Boolean)
            .join(' ');
          pushConsole(type === 'warning' ? 'warn' : type, args, tab.id);
        } else if (msg.method === 'Runtime.exceptionThrown') {
          const desc =
            msg.params?.exceptionDetails?.exception?.description ||
            msg.params?.exceptionDetails?.text ||
            'Uncaught page error';
          pushConsole('error', desc, tab.id);
        } else if (msg.method === 'Log.entryAdded') {
          const entry = msg.params?.entry;
          if (entry?.text) {
            pushConsole(entry.level === 'warning' ? 'warn' : entry.level || 'info', entry.text, tab.id);
          }
        }
      } catch {}
    };
    ws.onclose = detached;
    ws.onerror = detached;
  } catch {
    detached();
  }
}

function isUserPage(t) {
  return (
    t.type === 'page' &&
    typeof t.url === 'string' &&
    !t.url.startsWith('chrome://') &&
    !t.url.startsWith('devtools://') &&
    !t.url.startsWith('chrome-extension://')
  );
}

/** An agent's own Playwright Chromium on :9223 (started through the preload hook), when one runs. */
async function ephemeralPages() {
  try {
    const res = await fetch(EPHEMERAL_CDP_BASE + '/json/list', { signal: AbortSignal.timeout(350) });
    if (!res.ok) return null;
    const pages = (await res.json()).filter(isUserPage);
    for (const p of pages) attachConsoleListener(p);
    ephemeralTabIds = new Set(pages.map((p) => p.id));
    ephemeralSeenAt = Date.now();
    return pages.length > 0 ? pages : null;
  } catch {
    ephemeralTabIds = new Set();
    return null;
  }
}

/**
 * The shared Chromium's pages (one blank agent tab is opened when none is left); labels of closed
 * tabs are dropped. Only labels that existed before the list was asked for: a tab another request
 * opens meanwhile is not in this list yet.
 */
async function sharedPages() {
  // Nobody follows the agent's own Chromium any more (or it is gone): its tabs' buffers go too.
  if (Date.now() - ephemeralSeenAt > 10_000) ephemeralTabIds = new Set();
  const labelled = [...tabProjects.keys()];
  const buffered = {
    console: [...consoleByTab.keys()],
    actions: [...actionsByTab.keys()],
    pointers: [...pointerByTab.keys()],
    ownInput: [...ownInputUntil.keys()],
  };
  const res = await fetch(CDP_BASE + '/json/list', { signal: AbortSignal.timeout(2000) });
  let pages = (await res.json()).filter(isUserPage);
  if (pages.length === 0) {
    const created = await fetch(CDP_BASE + '/json/new?about:blank', { method: 'PUT', signal: AbortSignal.timeout(2000) });
    if (created.ok) pages = [await created.json()];
  }
  for (const p of pages) attachConsoleListener(p);
  let changed = false;
  for (const id of labelled) {
    if (tabProjects.has(id) && !pages.some((p) => p.id === id)) {
      tabProjects.delete(id);
      changed = true;
    }
  }
  if (changed) saveTabProjects();
  const live = new Set([...pages.map((p) => p.id), ...ephemeralTabIds]);
  pruneTabBuffers(consoleByTab, buffered.console, live);
  pruneTabBuffers(actionsByTab, buffered.actions, live);
  pruneTabBuffers(pointerByTab, buffered.pointers, live);
  pruneTabBuffers(ownInputUntil, buffered.ownInput, live);
  return pages;
}

/** The app an address belongs to. The static demos share an origin, so their token counts too. */
function appAt(u) {
  try {
    const x = new URL(u);
    return x.origin + (/^\\/api\\/demo\\/[^/]+/.exec(x.pathname) || [''])[0];
  } catch {
    return null;
  }
}

/**
 * The agent tab a following view shows. The tab at the agent's last navigation (\`agentUrl\`, hash
 * ignored), or else at its app, wins, of several there the one used last; else the newest tab, or the one
 * whose page changed. A tab that an agent used since then wins over these. Labelled tabs are projects'.
 * With \`holdNew\` (a project tab is being opened and not labelled yet) a tab not seen before is left
 * out and stays unseen, so it is judged once its label is known.
 */
function pickAgentTab(pages, labels, follow, agentUrl, holdNew) {
  const fresh = (p) => !follow.seen.has(p.id);
  const candidates = pages.filter((p) => !labels.has(p.id) && p.url && p.url !== 'about:blank' && !(holdNew && fresh(p)));
  const strip = (u) => {
    try {
      const x = new URL(u);
      x.hash = '';
      return x.href;
    } catch {
      return u;
    }
  };
  const input = (p) => follow.input.get(p.id) || 0;
  const used = (p) => Math.max(follow.loaded.get(p.id) || 0, input(p));
  const latest = (list, at) => list.reduce((best, p) => (best && at(best) >= at(p) ? best : p), null);
  const exact = agentUrl ? candidates.filter((p) => strip(p.url) === strip(agentUrl)) : [];
  // A sign-in leads to another address of the same app.
  const there = exact.length || !agentUrl ? exact : candidates.filter((p) => appAt(p.url) === appAt(agentUrl));
  // Of several that changed at once, the one used last; without a sign of use, the last of the list.
  const changed = candidates.filter((p) => fresh(p) || follow.urls.get(p.id) !== strip(p.url)).reverse();
  let shown = latest(there, used) || latest(changed, used) || candidates.find((p) => p.id === follow.last);
  const typedIn = latest(candidates, input);
  if (typedIn && input(typedIn) > (shown ? used(shown) : 0)) shown = typedIn;
  if (shown) follow.last = shown.id;
  follow.seen = new Set(pages.filter((p) => !(holdNew && fresh(p))).map((p) => p.id));
  follow.urls = new Map(pages.map((p) => [p.id, strip(p.url)]));
  return candidates.find((p) => p.id === follow.last) || candidates[0] || null;
}

/**
 * The page of one run: the only agent tab at the app its agent opened (\`runUrl\`). Null when there is none, or several that can't be told apart.
 */
function pickRunTab(pages, labels, runUrl) {
  const at = runUrl ? appAt(runUrl) : null;
  const there = at ? pages.filter((p) => !labels.has(p.id) && appAt(p.url) === at) : [];
  return there.length > 1 ? null : there[0] || null;
}

function pickShownTab(pages, labels, follow, q) {
  if (q.follow) {
    const agent = pickAgentTab(pages, labels, follow, q.agentUrl, pendingOpens > 0);
    if (agent) return { tab: agent, following: true };
  }
  const own = q.tabId ? pages.find((p) => p.id === q.tabId && labels.get(p.id) === q.projectId) : null;
  return own ? { tab: own, following: false } : null;
}

/** What a request shows: the page of the run it asks for; else, while following, the agent's own Chromium (:9223) or its tab; else the project's tab; tab null when that tab is gone. */
async function resolveShown(q) {
  const pages = await sharedPages();
  const ofRun = pickRunTab(pages, tabProjects, q.runUrl);
  if (ofRun) return { pages, tab: ofRun, following: true, ephemeral: false, ofRun: true };
  if (q.follow) {
    const eph = await ephemeralPages();
    if (eph) {
      const tab = eph.find((p) => p.url && p.url !== 'about:blank') || eph[0];
      return { pages, tab, following: true, ephemeral: true };
    }
  }
  const shown = pickShownTab(pages, tabProjects, agentFollow, q);
  return shown ? { pages, ...shown, ephemeral: false } : { pages, tab: null, following: false, ephemeral: false };
}

async function withCdpPage(tab, fn) {
  const ws = new WebSocket(tab.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error('CDP WebSocket connect timeout')), 2500);
    ws.onopen = () => {
      clearTimeout(t);
      resolve();
    };
    ws.onerror = (err) => {
      clearTimeout(t);
      reject(err);
    };
  });

  let nextId = 10;
  const call = (method, params = {}, timeoutMs = 3500) =>
    new Promise((resolve, reject) => {
      const id = nextId++;
      const timer = setTimeout(() => {
        ws.removeEventListener('message', onMsg);
        reject(new Error('CDP call timeout: ' + method));
      }, timeoutMs);
      const onMsg = (ev) => {
        try {
          const data = JSON.parse(String(ev.data));
          if (data.id === id) {
            clearTimeout(timer);
            ws.removeEventListener('message', onMsg);
            if (data.error) reject(new Error(data.error.message || 'CDP error'));
            else resolve(data.result);
          }
        } catch {}
      };
      ws.addEventListener('message', onMsg);
      ws.send(JSON.stringify({ id, method, params }));
    });

  try {
    // Chromium draws only the tab in front. In one behind it (another project's or an agent's is in front)
    // a picture hangs and a click never arrives. Both work while a screencast has the tab drawn and it
    // counts as focused; the screencast's own tiny frames are not used. Both end with this connection.
    await call('Page.enable').catch(() => {});
    await call('Emulation.setFocusEmulationEnabled', { enabled: true }).catch(() => {});
    await call('Page.startScreencast', { format: 'jpeg', quality: 1, maxWidth: 16, maxHeight: 16 }).catch(() => {});
    return await fn(call);
  } finally {
    try { ws.close(); } catch {}
  }
}

/** Lays a tab's page out as a tablet or a phone does, until it gets another size; any other name is the usual size. */
async function setDevice(tab, device) {
  const before = heldSizes.get(tab.id);
  heldSizes.delete(tab.id);
  if (before) try { before.ws.close(); } catch {}
  if (!Object.hasOwn(DEVICE_SIZES, device)) return;
  const ws = new WebSocket(tab.webSocketDebuggerUrl);
  const held = { device, ws };
  await new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error('CDP WebSocket connect timeout')), 2500);
    const ended = () => {
      clearTimeout(t);
      if (heldSizes.get(tab.id) === held) heldSizes.delete(tab.id);
      reject(new Error('CDP WebSocket closed'));
    };
    ws.onerror = ended;
    ws.onclose = ended;
    ws.onopen = () => {
      heldSizes.set(tab.id, held);
      const params = { ...DEVICE_SIZES[device], deviceScaleFactor: 1, mobile: true };
      ws.send(JSON.stringify({ id: 1, method: 'Emulation.setDeviceMetricsOverride', params }));
      ws.send(JSON.stringify({ id: 2, method: 'Emulation.setTouchEmulationEnabled', params: { enabled: true } }));
    };
    ws.onmessage = (ev) => {
      if (JSON.parse(String(ev.data)).id !== 2) return;
      clearTimeout(t);
      resolve();
    };
  });
}

const KEY_MAP = {
  Enter: { key: 'Enter', code: 'Enter', keyCode: 13, text: '\\r' },
  Space: { key: ' ', code: 'Space', keyCode: 32, text: ' ' },
  Escape: { key: 'Escape', code: 'Escape', keyCode: 27 },
  Backspace: { key: 'Backspace', code: 'Backspace', keyCode: 8 },
  Tab: { key: 'Tab', code: 'Tab', keyCode: 9 },
  PageUp: { key: 'PageUp', code: 'PageUp', keyCode: 33 },
  PageDown: { key: 'PageDown', code: 'PageDown', keyCode: 34 },
  End: { key: 'End', code: 'End', keyCode: 35 },
  Home: { key: 'Home', code: 'Home', keyCode: 36 },
  ArrowLeft: { key: 'ArrowLeft', code: 'ArrowLeft', keyCode: 37 },
  ArrowUp: { key: 'ArrowUp', code: 'ArrowUp', keyCode: 38 },
  ArrowRight: { key: 'ArrowRight', code: 'ArrowRight', keyCode: 39 },
  ArrowDown: { key: 'ArrowDown', code: 'ArrowDown', keyCode: 40 },
  Insert: { key: 'Insert', code: 'Insert', keyCode: 45 },
  Delete: { key: 'Delete', code: 'Delete', keyCode: 46 },
};
for (let n = 1; n <= 12; n++) KEY_MAP['F' + n] = { key: 'F' + n, code: 'F' + n, keyCode: 111 + n };

/** The keys of a US keyboard that type a sign: [plain, with Shift, code, keyCode]. */
const SIGN_KEYS = [
  ...[...')!@#$%^&*('].map((shifted, n) => [String(n), shifted, 'Digit' + n, 48 + n]),
  [';', ':', 'Semicolon', 186],
  ['=', '+', 'Equal', 187],
  [',', '<', 'Comma', 188],
  ['-', '_', 'Minus', 189],
  ['.', '>', 'Period', 190],
  ['/', '?', 'Slash', 191],
  ['\`', '~', 'Backquote', 192],
  ['[', '{', 'BracketLeft', 219],
  ['\\\\', '|', 'Backslash', 220],
  [']', '}', 'BracketRight', 221],
  ["'", '"', 'Quote', 222],
];

const MODIFIER_KEYS = [
  { name: 'ctrl', bit: 2, key: 'Control', code: 'ControlLeft', keyCode: 17 },
  { name: 'alt', bit: 1, key: 'Alt', code: 'AltLeft', keyCode: 18 },
  { name: 'shift', bit: 8, key: 'Shift', code: 'ShiftLeft', keyCode: 16 },
];

/**
 * What CDP needs to press a key given by its DOM name or its character; null for a name it does not
 * know. The key code never comes from the character: '.' is 46 there, which is the Delete key.
 */
function keyFor(name, shift) {
  if (Object.hasOwn(KEY_MAP, name)) return KEY_MAP[name];
  if (name === ' ') return KEY_MAP.Space;
  if ([...name].length !== 1) return null;
  if (/^[a-z]$/i.test(name)) {
    const upper = name.toUpperCase();
    const text = shift ? upper : name;
    return { key: text, code: 'Key' + upper, keyCode: upper.charCodeAt(0), text };
  }
  const sign = SIGN_KEYS.find((s) => s[0] === name || s[1] === name);
  if (!sign) return { key: name, code: '', keyCode: 0, text: name };
  const text = shift ? sign[1] : name;
  return { key: text, code: sign[2], keyCode: sign[3], text };
}

/** \`end\`: finished, stopped, or tab_closed. */
function stopPlaytestLoop(reason = 'Playtest stopped', end = 'stopped') {
  if (playtestTimer) {
    clearTimeout(playtestTimer);
    playtestTimer = null;
    playtestRun++;
    playtestEndsAt = 0;
    pushDaemonAction('playtest_stop', reason, 'qa', playtestTabId);
    playtestResults.set(playtestProjectId, {
      end,
      used: playtestUsed,
      errorCount: playtestErrors,
      errors: playtestErrorTexts,
      endedAt: new Date().toISOString(),
    });
    playtestTabId = null;
    playtestProjectId = null;
  }
}

/** True while another project's Auto-Interact loop runs: one project's view never stops or replaces it. */
function playtestHeldByOther(running, owner, projectId) {
  return Boolean(running) && owner !== projectId;
}

/**
 * Runs inside the page: picks the playtest's next step there. A page that is mostly a canvas, without
 * fields, is a game. On any other page it is the first control in view not used yet: a start button,
 * then empty fields, then buttons, then links that stay on the site; then further down the page.
 * Controls that delete, pay or sign out are left alone.
 */
function planPlaytestStep(tried, labelOf) {
  const used = new Set(tried);
  const width = window.innerWidth;
  const height = window.innerHeight;
  const START = /^(start|play|restart|retry|try again|new game|launch|başla|oyna|tekrar|yeniden|yeni oyun)/iu;
  const LEAVE_ALONE =
    /(^|[^\\p{L}])(delete|remove|erase|destroy|unsubscribe|deactivate|pay|buy|purchase|checkout|log ?out|sign ?out|log ?off|sil|kaldır|öde|satın al|çıkış|oturumu kapat|hesabı kapat)($|[^\\p{L}])/iu;
  const visible = (el) => {
    const style = getComputedStyle(el);
    return style.visibility !== 'hidden' && style.display !== 'none' && style.opacity !== '0';
  };
  /** The middle of the part of the element in view, or null when something else covers it. */
  const spot = (el) => {
    const r = el.getBoundingClientRect();
    const left = Math.max(0, r.left);
    const right = Math.min(width, r.right);
    const top = Math.max(0, r.top);
    const bottom = Math.min(height, r.bottom);
    if (right - left < 4 || bottom - top < 4 || !visible(el)) return null;
    const x = (left + right) / 2;
    const y = (top + bottom) / 2;
    const hit = document.elementFromPoint(x, y);
    return hit && (el.contains(hit) || hit.contains(el)) ? { x, y } : null;
  };
  const keyOf = (el) => {
    const path = [];
    for (let e = el; e && e.parentElement; e = e.parentElement) {
      path.push(e.tagName + [...e.parentElement.children].indexOf(e));
    }
    return location.pathname + ' ' + path.join('<');
  };

  const buttons = [...document.querySelectorAll('button, [role="button"], [role="tab"], .btn, input[type="submit"], input[type="button"]')];
  const fields = [...document.querySelectorAll('input, textarea, select')].filter(
    (el) => !el.disabled && !el.readOnly && !/^(hidden|file|submit|button|reset|image)$/.test(el.type),
  );
  const links = [...document.querySelectorAll('a[href]')].filter((el) => {
    if (el.target === '_blank' || el.hasAttribute('download') || el.origin !== location.origin) return false;
    return el.pathname !== location.pathname || el.search !== location.search;
  });
  const nameOf = (el) => (el.tagName === 'INPUT' && el.value ? el.value : labelOf(el));
  const pick = (list) => {
    for (const el of list) {
      const key = keyOf(el);
      if (el.disabled || used.has(key) || LEAVE_ALONE.test(nameOf(el))) continue;
      const at = spot(el);
      if (at) return { el, key, ...at };
    }
    return null;
  };
  const click = (c) => ({ action: 'click', key: c.key, label: nameOf(c.el), x: c.x, y: c.y });

  const canvas = [...document.querySelectorAll('canvas')]
    .map((el) => ({ el, box: el.getBoundingClientRect(), at: spot(el) }))
    .filter((c) => c.at && c.box.width * c.box.height > width * height * 0.3)[0];
  const autopilot = document.querySelector('#autopilot-btn, [data-autopilot], .autopilot-btn');
  const game = (canvas || autopilot) && !fields.some((el) => spot(el));

  const start = buttons.find((el) => START.test(nameOf(el)) && !el.disabled && spot(el));
  // A game's start button comes back after every round; a page's is used once.
  if (start && (game || !used.has(keyOf(start)))) return click({ el: start, key: keyOf(start), ...spot(start) });

  if (game) {
    if (
      autopilot &&
      spot(autopilot) &&
      !used.has(keyOf(autopilot)) &&
      autopilot.getAttribute('aria-pressed') !== 'true' &&
      !autopilot.classList.contains('active')
    ) {
      return click({ el: autopilot, key: keyOf(autopilot), ...spot(autopilot) });
    }
    const active = document.activeElement;
    if (active && /^(INPUT|TEXTAREA|SELECT|BUTTON)$/.test(active.tagName)) active.blur();
    const score = document.querySelector('#hud-score, .score, [data-score], #score');
    return {
      action: 'play',
      x: canvas ? canvas.at.x : width / 2,
      y: canvas ? canvas.at.y : height / 2,
      score: score ? score.textContent.replace(/\\s+/g, ' ').trim().slice(0, 40) : null,
    };
  }

  const isChoice = (el) => el.type === 'checkbox' || el.type === 'radio';
  const field = pick(fields.filter((el) => isChoice(el) ? !el.checked : el.tagName === 'SELECT' || !el.value));
  if (field) {
    const el = field.el;
    if (isChoice(el)) return click(field);
    const label = labelOf(el);
    const step = { key: field.key, label, x: field.x, y: field.y };
    const today = new Date().toISOString();
    const set = (value) => {
      const proto = el.tagName === 'SELECT' ? HTMLSelectElement.prototype : HTMLInputElement.prototype;
      Object.getOwnPropertyDescriptor(proto, 'value').set.call(el, value);
      el.dispatchEvent(new Event('input', { bubbles: true }));
      el.dispatchEvent(new Event('change', { bubbles: true }));
    };
    if (el.tagName === 'SELECT') {
      const option = [...el.options].find((o) => !o.disabled && o.value && o.value !== el.value);
      if (option) set(option.value);
      return { ...step, action: 'choose', value: (option || el.selectedOptions[0] || {}).text || '' };
    }
    const dates = { date: today.slice(0, 10), month: today.slice(0, 7), time: '10:00', 'datetime-local': today.slice(0, 16) };
    if (dates[el.type]) {
      set(dates[el.type]);
      return { ...step, action: 'choose', value: dates[el.type] };
    }
    const samples = { email: 'playtest@example.com', password: 'Playtest-123', tel: '5551234567', url: 'https://example.com', number: el.min || '1' };
    const isEmail = /e-?(mail|posta)/i.test(label + ' ' + el.name);
    return { ...step, action: 'fill', text: samples[el.type] || (isEmail ? samples.email : 'Playtest'), secret: el.type === 'password' };
  }

  const control = pick(buttons) || pick(links);
  if (control) return click(control);

  if (window.scrollY + height < document.documentElement.scrollHeight - 4) {
    window.scrollBy({ top: height * 0.7 });
    return { action: 'scroll' };
  }
  window.scrollTo({ top: 0 });
  return { action: 'again' };
}

async function pressKey(call, k, holdMs = 0, modifiers = 0) {
  await call('Input.dispatchKeyEvent', {
    type: k.text ? 'keyDown' : 'rawKeyDown',
    key: k.key,
    code: k.code,
    text: k.text,
    unmodifiedText: k.text,
    modifiers,
    windowsVirtualKeyCode: k.keyCode,
    nativeVirtualKeyCode: k.keyCode,
  });
  if (holdMs > 0) await new Promise((r) => setTimeout(r, holdMs));
  await call('Input.dispatchKeyEvent', {
    type: 'keyUp',
    key: k.key,
    code: k.code,
    modifiers,
    windowsVirtualKeyCode: k.keyCode,
    nativeVirtualKeyCode: k.keyCode,
  });
}

/** One press from the on-screen keyboard, its modifiers held down around it as a hand would. */
async function pressWithModifiers(call, press) {
  const k = keyFor(String(press.key), Boolean(press.shift));
  if (!k) return;
  const held = MODIFIER_KEYS.filter((m) => press[m.name]);
  const modifier = (type, m, modifiers) =>
    call('Input.dispatchKeyEvent', {
      type,
      key: m.key,
      code: m.code,
      modifiers,
      windowsVirtualKeyCode: m.keyCode,
      nativeVirtualKeyCode: m.keyCode,
    });
  let bits = 0;
  for (const m of held) await modifier('rawKeyDown', m, (bits |= m.bit));
  // With Ctrl or Alt a key is a shortcut and types nothing.
  await pressKey(call, press.ctrl || press.alt ? { ...k, text: undefined } : k, 0, bits);
  for (const m of held.reverse()) await modifier('keyUp', m, (bits &= ~m.bit));
}

/** Turns the wheel at a place. Everything comes in the pixels of the screenshot. */
async function scrollAt(call, { x, y, dx, dy }) {
  const view = await viewportOf(call);
  const inside = (v, max) => Math.max(0, Math.min(max - 1, (Number(v) || 0) / view.ratio));
  await call('Input.dispatchMouseEvent', {
    type: 'mouseWheel',
    x: inside(x, view.width),
    y: inside(y, view.height),
    deltaX: (Number(dx) || 0) / view.ratio,
    deltaY: (Number(dy) || 0) / view.ratio,
  });
}

async function clickAt(call, x, y, button = 'left') {
  await call('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y, button: 'none' });
  await call('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button, clickCount: 1 });
  await call('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button, clickCount: 1 });
}

/** The page's size and pixel ratio: a click comes in the pixels of the screenshot. */
async function viewportOf(call) {
  const res = await call('Runtime.evaluate', {
    expression: '({ width: innerWidth, height: innerHeight, ratio: devicePixelRatio || 1, url: location.href, origin: location.origin })',
    returnByValue: true,
  });
  return res.result.value;
}

/**
 * Runs inside the page, in a world of its own: describes the element at a place of the picture, or the
 * \`up\`th larger one around it. It clicks nothing and changes nothing. Null when nothing is there.
 */
function describeElement(px, py, up, labelOf) {
  const ratio = window.devicePixelRatio || 1;
  const x = Math.min(window.innerWidth - 1, Math.max(0, px / ratio));
  const y = Math.min(window.innerHeight - 1, Math.max(0, py / ratio));
  const line = (v, max) => String(v || '').replace(/\\s+/g, ' ').trim().slice(0, max);
  const parentOf = (e) => e.parentElement || (e.getRootNode() instanceof ShadowRoot ? e.getRootNode().host : null);
  /** The next element around it that is not just as large. */
  const larger = (e) => {
    const box = e.getBoundingClientRect();
    let next = parentOf(e);
    for (let i = 0; next && i < 200; i++) {
      if (next === document.documentElement) return null;
      const around = next.getBoundingClientRect();
      if (Math.abs(around.width - box.width) > 1 || Math.abs(around.height - box.height) > 1) return next;
      next = parentOf(next);
    }
    return null;
  };

  let el = document.elementFromPoint(x, y);
  for (let i = 0; el && el.shadowRoot && i < 50; i++) {
    const inner = el.shadowRoot.elementFromPoint(x, y);
    if (!inner || inner === el) break;
    el = inner;
  }
  if (!el) return null;
  // A drawing's own shapes say nothing about it.
  while (el.ownerSVGElement) el = el.ownerSVGElement;
  let went = 0;
  while (went < up) {
    const next = larger(el);
    if (!next) break;
    el = next;
    went++;
  }

  const root = el.getRootNode();
  const only = (selector) => {
    try {
      return root.querySelectorAll(selector).length === 1;
    } catch {
      return false;
    }
  };
  const parts = [];
  for (let e = el; e && parts.length < 40; e = e.parentElement) {
    const id = e.getAttribute('id');
    const test = e.getAttribute('data-testid');
    const named = [id && '#' + CSS.escape(id), test && '[data-testid="' + CSS.escape(test) + '"]'].find((s) => s && only(s));
    if (named) {
      parts.unshift(named);
      break;
    }
    const same = e.parentElement ? [...e.parentElement.children].filter((c) => c.localName === e.localName) : [];
    parts.unshift(CSS.escape(e.localName) + (same.length > 1 ? ':nth-of-type(' + (same.indexOf(e) + 1) + ')' : ''));
    if (only(parts.join(' > '))) break;
  }

  const nameOf = (e) => {
    const id = e.getAttribute('id');
    return line(e.localName + (id ? '#' + id : '') + [...e.classList].slice(0, 4).map((c) => '.' + c).join(''), 120);
  };
  const inside = [];
  for (let e = parentOf(el); e && e !== document.documentElement && inside.length < 6; e = parentOf(e)) inside.unshift(nameOf(e));

  const copy = el.cloneNode(true);
  for (const e of copy.querySelectorAll('script, style, noscript, template')) e.remove();
  const comments = document.createTreeWalker(copy, NodeFilter.SHOW_COMMENT);
  const drop = [];
  while (comments.nextNode()) drop.push(comments.currentNode);
  for (const node of drop) node.remove();
  for (const e of [copy, ...copy.querySelectorAll('*')]) {
    if (e.localName === 'svg') e.replaceChildren();
    if (e.localName === 'input' && /^(password|hidden)$/i.test(e.getAttribute('type') || '')) e.removeAttribute('value');
    for (const a of [...e.attributes]) if (a.value.length > 200) e.setAttribute(a.name, a.value.slice(0, 80) + '…');
  }

  const style = getComputedStyle(el);
  const always = ['display', 'color', 'background-color', 'font-family', 'font-size', 'font-weight', 'line-height'];
  const others = [
    'position', 'margin', 'padding', 'border', 'border-radius', 'box-shadow', 'opacity', 'text-align', 'text-transform',
    'letter-spacing', 'gap', 'flex-direction', 'flex-wrap', 'justify-content', 'align-items', 'grid-template-columns',
    'overflow', 'z-index', 'transform',
  ];
  const plain = /^(|none|normal|auto|static|visible|0px|1|start|row|nowrap|0px none .*)$/;
  const styles = [...always, ...others]
    .map((name) => [name, line(style.getPropertyValue(name), 200)])
    .filter(([name, value]) => always.includes(name) || !plain.test(value));

  const box = el.getBoundingClientRect();
  const width = window.innerWidth;
  const height = window.innerHeight;
  const part = (from, to, all) => [Math.max(0, from) / all, Math.max(0, Math.min(all, to) - Math.max(0, from)) / all];
  const [left, wide] = part(box.left, box.right, width);
  const [top, high] = part(box.top, box.bottom, height);
  return {
    tag: el.localName,
    label: labelOf(el),
    selector: parts.join(' > ').slice(0, 400),
    inShadowRoot: root instanceof ShadowRoot,
    inside,
    text: line(el.innerText, 500),
    html: copy.outerHTML.slice(0, 2000),
    styles,
    box: { x: left, y: top, width: wide, height: high },
    width: Math.round(box.width),
    height: Math.round(box.height),
    viewport: { width, height },
    url: location.href.slice(0, 500),
    title: line(document.title, 150),
    up: went,
    canGoUp: Boolean(larger(el)),
  };
}

/** Reads the page from outside its own scripts' reach, and for one second at most. */
async function inspectAt(call, x, y, up) {
  const { frameTree } = await call('Page.getFrameTree');
  const world = await call('Page.createIsolatedWorld', { frameId: frameTree.frame.id, worldName: 'emberline-inspect' });
  const args = [x, y, up].map((v) => Number(v) || 0).join(', ');
  const res = await call('Runtime.evaluate', {
    expression: '(' + describeElement + ')(' + args + ', ' + elementLabel + ')',
    contextId: world.executionContextId,
    returnByValue: true,
    timeout: 1000,
  });
  return res.exceptionDetails ? null : (res.result.value ?? null);
}

/** Between two steps: long enough on a page to be followed by eye, short in a game. */
const PLAYTEST_PAGE_MS = 1300;
const PLAYTEST_GAME_MS = 80;
const GAME_KEYS = ['ArrowRight', 'ArrowUp', 'ArrowLeft', 'ArrowDown'];

/** Does one step and answers how long to wait for the next; null when the playtest ended. */
async function runPlaytestTick() {
  const run = playtestRun;
  const tabId = playtestTabId;
  if (Date.now() > playtestEndsAt) {
    stopPlaytestLoop('Playtest finished: ' + playtestSteps + ' steps, ' + playtestErrors + ' console errors', 'finished');
    return null;
  }
  const tab = (await sharedPages()).find((p) => p.id === tabId);
  if (run !== playtestRun) return null;
  if (!tab) {
    stopPlaytestLoop('Tab closed', 'tab_closed');
    return null;
  }
  const did = (tool, summary) => {
    playtestSteps++;
    pushDaemonAction(tool, summary, 'qa', tabId);
  };
  playtestTickCount++;
  return withCdpPage(tab, async (call) => {
    const view = await viewportOf(call);
    if (!playtestHome) playtestHome = view.url;
    if (view.origin !== new URL(playtestHome).origin) {
      await call('Page.navigate', { url: playtestHome });
      did('playtest_open', 'Went back to the app');
      return PLAYTEST_PAGE_MS;
    }
    const plan = await call('Runtime.evaluate', {
      expression: '(' + planPlaytestStep + ')(' + JSON.stringify([...playtestTried]) + ', ' + elementLabel + ')',
      returnByValue: true,
    });
    const step = plan.result.value;
    if (!step || run !== playtestRun) return PLAYTEST_PAGE_MS;
    ownInputUntil.set(tabId, Date.now() + 1000);
    if (step.key) playtestTried.add(step.key);
    if (step.action !== 'scroll' && step.action !== 'again') playtestUsed++;
    const point = (kind) => setPointer(tabId, kind, step.label, step.x / view.width, step.y / view.height);

    if (step.action === 'play') {
      // Space every other time, as most games jump, shoot or drop with it; the arrows in between.
      const turn = playtestTickCount;
      if (turn % 12 === 0) {
        await clickAt(call, step.x, step.y);
        point('click');
      } else if (turn % 2 === 0) await pressKey(call, KEY_MAP.Space, 60);
      else await pressKey(call, KEY_MAP[GAME_KEYS[((turn - 1) / 2) % 4]], 160);
      if (turn % 12 === 0) {
        did('playtest_play', step.score ? 'Played with Space, the arrow keys and clicks. Score: ' + step.score : 'Played with Space, the arrow keys and clicks');
      }
      return PLAYTEST_GAME_MS;
    }
    if (step.action === 'click') {
      point('click');
      await clickAt(call, step.x, step.y);
      did('playtest_click', 'Clicked "' + step.label + '"');
    } else if (step.action === 'fill') {
      point('type');
      await clickAt(call, step.x, step.y);
      await call('Input.insertText', { text: step.text });
      did('playtest_fill', step.secret ? 'Filled in "' + step.label + '"' : 'Typed "' + step.text + '" into "' + step.label + '"');
    } else if (step.action === 'choose') {
      point('click');
      did('playtest_choose', 'Chose "' + step.value + '" in "' + step.label + '"');
    } else if (step.action === 'scroll') {
      did('playtest_scroll', 'Scrolled down');
    } else if (playtestTried.size > 0) {
      playtestTried = new Set();
      did('playtest_again', 'Used everything on this page, starting over');
    }
    return PLAYTEST_PAGE_MS;
  });
}

async function playtestLoop() {
  const run = playtestRun;
  // A step that failed (a page still loading) is tried again.
  const wait = await runPlaytestTick().catch(() => PLAYTEST_PAGE_MS);
  if (wait === null || run !== playtestRun) return;
  playtestTimer = setTimeout(() => void playtestLoop(), wait);
}

/**
 * Whether the playtest stays on the tab's page: the project's app, or a server the person opened on the
 * runner's own localhost. It never types into another site.
 */
function playtestStaysOn(tabUrl, targetUrl) {
  try {
    const at = new URL(tabUrl);
    if (at.protocol !== 'http:' && at.protocol !== 'https:') return false;
    if (/^(localhost|127\\.0\\.0\\.1)$/.test(at.hostname)) return true;
    return at.origin === new URL(targetUrl).origin;
  } catch {
    return false;
  }
}

async function startPlaytestLoop(tab, targetUrl, projectId) {
  stopPlaytestLoop();
  playtestTabId = tab.id;
  playtestProjectId = projectId;
  playtestRun++;
  playtestTickCount = 0;
  playtestSteps = 0;
  playtestErrors = 0;
  playtestUsed = 0;
  playtestErrorTexts = [];
  playtestResults.delete(projectId);
  playtestTried = new Set();
  playtestHome = null;
  playtestEndsAt = Date.now() + 45_000;
  const run = playtestRun;
  // Set before anything is awaited: from here on the playtest runs and can be stopped.
  playtestTimer = setTimeout(() => {}, 0);
  pushDaemonAction('playtest_start', 'Playtest started, for 45 seconds', 'qa', tab.id);
  if (targetUrl && !playtestStaysOn(tab.url, targetUrl)) {
    playtestHome = normalizeNavigateUrl(targetUrl);
    await withCdpPage(tab, async (call) => {
      await call('Page.navigate', { url: playtestHome });
      await new Promise((r) => setTimeout(r, 800));
    }).catch(() => {});
  }
  if (run === playtestRun) void playtestLoop();
}

async function captureState(q) {
  const nowIso = new Date().toISOString();
  const ok = await ensureChromium();
  if (!ok) {
    return {
      available: false,
      source: 'none',
      targetUrl: null,
      imageDataUrl: null,
      capturedAt: nowIso,
      message: 'Chromium could not be started inside runner.',
    };
  }

  const { pages, tab, following, ephemeral, ofRun } = await resolveShown(q);
  const tabs = pages.map((p) => ({
    id: p.id,
    title: p.title || 'Untitled',
    url: p.url,
    active: Boolean(tab) && p.id === tab.id,
    projectId: tabProjects.get(p.id) ?? null,
  }));
  if (!tab) {
    return { available: false, source: 'none', targetUrl: null, imageDataUrl: null, capturedAt: nowIso, message: null, tabs, tabMissing: true };
  }

  let imageDataUrl = null;
  let liveTitle = tab.title || '';
  let liveUrl = tab.url || '';

  await withCdpPage(tab, async (call) => {
    await call('Page.enable');
    try {
      const evalRes = await call(
        'Runtime.evaluate',
        {
          expression: '({ title: document.title || "", url: location.href || "" })',
          returnByValue: true,
        },
        1500,
      );
      if (evalRes?.result?.value) {
        liveTitle = evalRes.result.value.title || liveTitle;
        liveUrl = evalRes.result.value.url || liveUrl;
      }
    } catch {}
    // Read about once a second: a JPEG is a fraction of a PNG.
    const snap = await call('Page.captureScreenshot', { format: 'jpeg', quality: 85 }, 3500);
    if (snap?.data) {
      imageDataUrl = 'data:image/jpeg;base64,' + snap.data;
    }
  }).catch(() => {});

  const shownEntry = tabs.find((t) => t.id === tab.id);
  if (shownEntry) {
    shownEntry.title = liveTitle || shownEntry.title;
    shownEntry.url = liveUrl || shownEntry.url;
  }

  const playtestRunning = Boolean(playtestTimer && Date.now() < playtestEndsAt);
  const playtestHere = playtestRunning && playtestTabId === tab.id;

  return {
    available: Boolean(imageDataUrl),
    source: 'cdp_live',
    targetUrl: liveUrl || tab.url || null,
    pageTitle: liveTitle || tab.title || null,
    activeTabId: tab.id,
    tabs,
    consoleLogs: (consoleByTab.get(tab.id) || []).slice(-30),
    agentActions: [...(following ? readHookEvents() : []), ...(actionsByTab.get(tab.id) || [])]
      .slice(-25)
      .reverse(),
    agentActive: Boolean(ephemeral || playtestHere),
    playtestActive: playtestHere,
    playtestResult: playtestResults.get(q.projectId) || null,
    pointer: pointerByTab.get(tab.id) || null,
    playtestElsewhere: playtestHeldByOther(playtestRunning, playtestProjectId, q.projectId),
    following,
    ...(heldSizes.has(tab.id) ? { device: heldSizes.get(tab.id).device } : {}),
    ...(ofRun ? { ofRun } : {}),
    imageDataUrl,
    capturedAt: nowIso,
    message: playtestHere
      ? 'The playtest is running'
      : ephemeral
        ? '⚡ Streaming Agent Playwright session (:9223) live!'
        : imageDataUrl
          ? 'Live Chromium CDP stream · Shared with Playwright MCP'
          : 'Waiting for browser frame…',
  };
}

async function handleAction(body, q) {
  await ensureChromium();
  const action = body?.action;

  if (action === 'open_tab' || action === 'new_tab') {
    const url = normalizeNavigateUrl(body.url || q.defaultUrl || 'about:blank');
    // Until it is labelled, the new tab looks like an agent's: following views hold new tabs meanwhile.
    pendingOpens++;
    let created = null;
    try {
      const res = await fetch(CDP_BASE + '/json/new?' + encodeURIComponent(url), { method: 'PUT' }).catch(() => null);
      if (res && res.ok) {
        created = await res.json();
        tabProjects.set(created.id, q.projectId);
        saveTabProjects();
      }
    } finally {
      pendingOpens--;
    }
    if (created) {
      await new Promise((r) => setTimeout(r, 400));
      return captureState({ ...q, tabId: created.id, follow: false });
    }
    return captureState(q);
  }

  if (action === 'close_project_tabs') {
    for (const [id, owner] of [...tabProjects]) {
      if (owner !== q.projectId) continue;
      if (playtestTabId === id) stopPlaytestLoop('Project removed');
      await fetch(CDP_BASE + '/json/close/' + encodeURIComponent(id)).catch(() => {});
      tabProjects.delete(id);
    }
    if (playtestProjectId === q.projectId) stopPlaytestLoop('Project removed');
    playtestResults.delete(q.projectId);
    saveTabProjects();
    return captureState(q);
  }

  if (action === 'select_tab' && body.tabId) {
    if (tabProjects.get(body.tabId) !== q.projectId) return captureState(q);
    await fetch(CDP_BASE + '/json/activate/' + encodeURIComponent(body.tabId)).catch(() => {});
    return captureState({ ...q, tabId: body.tabId, follow: false });
  }

  if (action === 'close_tab' && body.tabId) {
    await sharedPages(); // drops labels of tabs closed by hand, so they are not counted below
    const own = [...tabProjects.values()].filter((p) => p === q.projectId).length;
    if (tabProjects.get(body.tabId) === q.projectId && own > 1) {
      if (playtestTabId === body.tabId) stopPlaytestLoop('Tab closed', 'tab_closed');
      await fetch(CDP_BASE + '/json/close/' + encodeURIComponent(body.tabId)).catch(() => {});
      tabProjects.delete(body.tabId);
      saveTabProjects();
      await new Promise((r) => setTimeout(r, 150));
    }
    return captureState(q);
  }

  if (action === 'stop_playtest') {
    if (playtestHeldByOther(playtestTimer, playtestProjectId, q.projectId)) {
      return { ...(await captureState(q)), message: ${JSON.stringify(PLAYTEST_HELD_MESSAGE)}, playtestHeldByOther: true };
    }
    stopPlaytestLoop('Stopped by user');
    return captureState(q);
  }

  const { tab, ephemeral, following } = await resolveShown(q);
  if (!tab) {
    // Nothing to start Auto-Interact on: the answer says why it did not start.
    if (action === 'start_playtest') return { ...(await captureState(q)), playtestNotStarted: 'no_tab' };
    if (action === 'inspect') return { ...(await captureState(q)), picked: null };
    return captureState(q);
  }

  if (action === 'start_playtest') {
    if (playtestHeldByOther(playtestTimer, playtestProjectId, q.projectId)) {
      return { ...(await captureState(q)), message: ${JSON.stringify(PLAYTEST_HELD_MESSAGE)}, playtestHeldByOther: true };
    }
    // Auto-Interact runs on shared-Chromium tabs only, not in an agent's own Playwright Chromium.
    if (ephemeral) return { ...(await captureState(q)), playtestNotStarted: 'agent_browser' };
    await startPlaytestLoop(tab, body.url || q.defaultUrl, q.projectId);
    return captureState(q);
  }

  if (action === 'inspect') {
    const picked = await withCdpPage(tab, (call) => inspectAt(call, body.x, body.y, body.up)).catch(() => null);
    return { ...(await captureState(q)), picked };
  }

  if (action === 'resize') {
    // An agent's page keeps the size the agent gave it.
    if (!following) await setDevice(tab, String(body.device)).catch(() => {});
    await new Promise((r) => setTimeout(r, 200));
    return captureState(q);
  }

  if (action === 'click' || action === 'type' || action === 'key' || action === 'scroll') {
    ownInputUntil.set(tab.id, Date.now() + 1000);
    pointerByTab.delete(tab.id);
  }
  await withCdpPage(tab, async (call) => {
    await call('Page.enable');
    if (action === 'navigate') {
      const url = normalizeNavigateUrl(body.url || q.defaultUrl || 'about:blank');
      await call('Page.navigate', { url });
      pushDaemonAction('browser_navigate', 'url: ' + url, 'coder', tab.id);
      await new Promise((r) => setTimeout(r, 450));
    } else if (action === 'reload') {
      await call('Page.reload', { ignoreCache: true });
      await new Promise((r) => setTimeout(r, 350));
    } else if (action === 'back') {
      await call('Runtime.evaluate', { expression: 'window.history.back()' });
      await new Promise((r) => setTimeout(r, 250));
    } else if (action === 'forward') {
      await call('Runtime.evaluate', { expression: 'window.history.forward()' });
      await new Promise((r) => setTimeout(r, 250));
    } else if (action === 'click') {
      // The screenshot's pixels, whatever size the page has: an agent may have resized its tab.
      const view = await viewportOf(call);
      const inside = (v, max) => Math.max(0, Math.min(max - 1, (Number(v) || 0) / view.ratio));
      await clickAt(call, inside(body.x, view.width), inside(body.y, view.height), body.button === 'right' ? 'right' : 'left');
      await new Promise((r) => setTimeout(r, 180));
    } else if (action === 'scroll') {
      await scrollAt(call, body);
      await new Promise((r) => setTimeout(r, 120));
    } else if (action === 'type') {
      const text = String(body.text ?? '');
      if (text) {
        await call('Input.insertText', { text });
      }
      if (body.submit) {
        const k = KEY_MAP.Enter;
        await call('Input.dispatchKeyEvent', {
          type: 'rawKeyDown',
          key: k.key,
          code: k.code,
          windowsVirtualKeyCode: k.keyCode,
          nativeVirtualKeyCode: k.keyCode,
        });
        await call('Input.dispatchKeyEvent', {
          type: 'char',
          text: '\\r',
          key: k.key,
          code: k.code,
        });
        await call('Input.dispatchKeyEvent', {
          type: 'keyUp',
          key: k.key,
          code: k.code,
          windowsVirtualKeyCode: k.keyCode,
          nativeVirtualKeyCode: k.keyCode,
        });
      }
      await new Promise((r) => setTimeout(r, 180));
    } else if (action === 'key') {
      for (const press of body.keys || [{ key: body.key || 'Space' }]) await pressWithModifiers(call, press);
      await new Promise((r) => setTimeout(r, 150));
    }
  }).catch(() => {});

  return captureState(q);
}

try { fs.rmSync(SOCKET_PATH, { force: true }); } catch {}

function browserQuery(u) {
  return {
    projectId: u.searchParams.get('projectId') || '',
    tabId: u.searchParams.get('tabId') || null,
    follow: u.searchParams.get('follow') === '1',
    defaultUrl: u.searchParams.get('defaultUrl') || null,
    agentUrl: u.searchParams.get('agentUrl') || null,
    runUrl: u.searchParams.get('runUrl') || null,
  };
}

const server = http.createServer(async (req, res) => {
  try {
    const u = new URL(req.url || '/', 'http://localhost');
    if (req.method === 'GET' && u.pathname === '/health') {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ ok: true, version: DAEMON_VERSION, bridgeError }));
      return;
    }
    if (req.method === 'GET' && u.pathname === '/state') {
      const snap = await captureState(browserQuery(u));
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify(snap));
      return;
    }
    if (req.method === 'POST' && u.pathname === '/action') {
      const chunks = [];
      for await (const chunk of req) chunks.push(chunk);
      const body = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}');
      const snap = await handleAction(body, browserQuery(u));
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify(snap));
      return;
    }
    res.writeHead(404, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ error: 'not_found' }));
  } catch (err) {
    res.writeHead(500, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ error: String(err?.message || err) }));
  }
});

server.listen(SOCKET_PATH, () => {
  try { fs.chmodSync(SOCKET_PATH, 0o666); } catch {}
  void ensureChromium();
});
`;
