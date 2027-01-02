import { PLAYTEST_HELD_MESSAGE } from '@emberline/protocol';
import fs, { mkdtempSync, readdirSync, symlinkSync, writeFileSync } from 'node:fs';
import http from 'node:http';
import net, { type AddressInfo, type Server } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { EventEmitter } from 'node:events';
import { type ExecRequest, localCommandExecutor, RUNNER_BIN, setCommandExecutor } from './command-exec.js';
import {
  AGENT_BROWSER_EVENTS_FILE,
  BROWSER_DAEMON_SCRIPT,
  BROWSER_DAEMON_VERSION,
  browserFilesFor,
  DEV_BROWSER_FILES_DIR,
  devBrowserFiles,
  ensureRunnerBrowserDaemon,
  IMAGE_BROWSER_FILES,
  isBrowsableUrl,
  logBridgeErrorOnce,
  PLAYWRIGHT_HOOK_PATH,
  PLAYWRIGHT_HOOK_SCRIPT,
  resetBridgeErrorLog,
  RUNNER_BROWSER_DIR,
} from './factory/browser-daemon.js';
import type { PtydBridge } from './ptyd-bridge.js';
import { rmTemp } from './test-rm.js';

/** The daemon is a standalone script run in the runner; its URL guard is evaluated from the source. */
function loadNormalizeNavigateUrl(): (raw: string) => string {
  const match = /function normalizeNavigateUrl\(rawUrl\) \{[\s\S]*?\n\}/.exec(BROWSER_DAEMON_SCRIPT);
  if (!match) throw new Error('normalizeNavigateUrl not found in the daemon script');
  return new Function(`${match[0]}; return normalizeNavigateUrl;`)() as (raw: string) => string;
}

describe('browser daemon navigation (S17)', () => {
  const normalize = loadNormalizeNavigateUrl();

  it('opens web pages and bare hosts', () => {
    expect(normalize('')).toBe('about:blank');
    expect(normalize('about:blank')).toBe('about:blank');
    expect(normalize('https://example.com/a')).toBe('https://example.com/a');
    expect(normalize('localhost:5173')).toBe('http://localhost:5173/');
    expect(normalize('example.com')).toBe('http://example.com/');
  });

  it('notes the opened address in the form Activity reads it from', () => {
    expect(BROWSER_DAEMON_SCRIPT).toContain("pushDaemonAction('browser_navigate', 'url: ' + url,");
  });

  it('refuses file, javascript, data and browser-internal URLs', () => {
    for (const url of [
      'file:///etc/passwd',
      'javascript:alert(1)',
      'data:text/html,<b>x</b>',
      'chrome://settings',
    ]) {
      expect(() => normalize(url)).toThrow(/only http\(s\) URLs/);
    }
  });

  it('core applies the same rule before forwarding an action', () => {
    for (const url of ['', 'about:blank', 'https://example.com', 'localhost:5173', 'example.com']) {
      expect(isBrowsableUrl(url)).toBe(true);
      expect(() => normalize(url)).not.toThrow();
    }
    for (const url of [
      'file:///etc/passwd',
      'javascript:alert(1)',
      'data:text/html,x',
      'chrome://settings',
    ]) {
      expect(isBrowsableUrl(url)).toBe(false);
    }
  });
});

type Follow = {
  seen: Set<string>;
  last: string | null;
  urls: Map<string, string>;
  loaded: Map<string, number>;
  input: Map<string, number>;
};
function loadTabPickers(): {
  pickAgentTab: (
    pages: Page[],
    labels: Map<string, string>,
    follow: Follow,
    agentUrl?: string | null,
    holdNew?: boolean,
  ) => Page | null;
  pickShownTab: (
    pages: Page[],
    labels: Map<string, string>,
    follow: Follow,
    q: { projectId: string; tabId: string | null; follow: boolean; agentUrl?: string | null },
  ) => { tab: Page; following: boolean } | null;
  pickRunTab: (pages: Page[], labels: Map<string, string>, runUrl: string | null) => Page | null;
} {
  const src = (name: string) => {
    const m = new RegExp(`function ${name}\\(([^)]*)\\) \\{[\\s\\S]*?\\n\\}`).exec(BROWSER_DAEMON_SCRIPT);
    if (!m) throw new Error(`${name} not found in the daemon script`);
    return m[0];
  };
  return new Function(
    `let pendingOpens = 0;\n${src('appAt')}\n${src('pickAgentTab')}\n${src('pickShownTab')}\n${src('pickRunTab')}\nreturn { pickAgentTab, pickShownTab, pickRunTab };`,
  )();
}
type Page = { id: string; url: string };

describe('browser daemon tabs per project', () => {
  const { pickShownTab } = loadTabPickers();
  const pages: Page[] = [
    { id: 'start', url: 'about:blank' },
    { id: 'ta', url: 'http://core:7420/a' },
    { id: 'tb', url: 'http://core:7420/b' },
  ];
  const labels = new Map([
    ['ta', 'A'],
    ['tb', 'B'],
  ]);
  const fresh = (): Follow => ({
    seen: new Set<string>(),
    last: null,
    urls: new Map(),
    loaded: new Map(),
    input: new Map(),
  });

  it("finds a run's page by the app it opened, and none when two could be it", () => {
    const { pickRunTab } = loadTabPickers();
    const demo = 'http://core:7420/api/demo';
    const tabs: Page[] = [
      ...pages,
      { id: 'r1', url: 'http://localhost:4403/orders?x=1' },
      { id: 'r2', url: 'http://localhost:4406/login' },
      { id: 'd1', url: `${demo}/one/index.html` },
      { id: 'd2', url: `${demo}/two/index.html` },
    ];
    const at = (url: string | null) => pickRunTab(tabs, labels, url)?.id;
    expect(at('http://localhost:4403/')).toBe('r1');
    expect(at('http://localhost:4406/')).toBe('r2');
    expect(at(`${demo}/two/a.html`)).toBe('d2');
    expect([at('http://localhost:4499/'), at('http://core:7420/a'), at(null)]).toEqual(
      Array(3).fill(undefined),
    );
    tabs.push({ id: 'r3', url: 'http://localhost:4403/' });
    expect(at('http://localhost:4403/')).toBeUndefined();
  });

  it('shows the requested tab only to its own project', () => {
    expect(pickShownTab(pages, labels, fresh(), { projectId: 'A', tabId: 'ta', follow: false })).toEqual({
      tab: pages[1],
      following: false,
    });
    expect(pickShownTab(pages, labels, fresh(), { projectId: 'B', tabId: 'ta', follow: false })).toBeNull();
    expect(pickShownTab(pages, labels, fresh(), { projectId: 'A', tabId: 'gone', follow: false })).toBeNull();
    expect(
      pickShownTab(pages, labels, fresh(), { projectId: 'A', tabId: 'start', follow: false }),
    ).toBeNull();
  });
  it('follows an unlabelled tab with a page loaded; a newly seen one wins', () => {
    const follow = fresh();
    // Nothing loaded in an agent tab yet: the project's tab.
    expect(pickShownTab(pages, labels, follow, { projectId: 'A', tabId: 'ta', follow: true })?.tab.id).toBe(
      'ta',
    );
    const withAgent = [
      ...pages.slice(0, 1).map((p) => ({ ...p, url: 'http://core:7420/x' })),
      ...pages.slice(1),
    ];
    expect(pickShownTab(withAgent, labels, follow, { projectId: 'A', tabId: 'ta', follow: true })).toEqual({
      tab: withAgent[0],
      following: true,
    });
    const newer = [...withAgent, { id: 'agent2', url: 'http://core:7420/y' }];
    expect(pickShownTab(newer, labels, follow, { projectId: 'A', tabId: 'ta', follow: true })?.tab.id).toBe(
      'agent2',
    );
    // A labelled tab is never followed.
    expect(pickShownTab(newer, labels, follow, { projectId: 'B', tabId: 'tb', follow: true })?.tab.id).toBe(
      'agent2',
    );
  });
});

type CdpKey = { type: string; key: string; windowsVirtualKeyCode: number; modifiers: number; text?: string };

describe('browser daemon keys', () => {
  const from = BROWSER_DAEMON_SCRIPT.indexOf('const KEY_MAP = {');
  const keys = BROWSER_DAEMON_SCRIPT.slice(
    from,
    BROWSER_DAEMON_SCRIPT.indexOf('\nfunction stopPlaytestLoop', from),
  );
  const press =
    /async function pressKey\([\s\S]*?\n\}[\s\S]*?async function pressWithModifiers\([\s\S]*?\n\}/.exec(
      BROWSER_DAEMON_SCRIPT,
    )?.[0];
  const pressWithModifiers = new Function(`${keys}\n${press}\nreturn pressWithModifiers;`)() as (
    call: (method: string, event: CdpKey) => Promise<void>,
    press: { key: string; ctrl?: boolean; alt?: boolean; shift?: boolean },
  ) => Promise<void>;
  const events = async (one: Parameters<typeof pressWithModifiers>[1]) => {
    const seen: CdpKey[] = [];
    await pressWithModifiers(async (_method, event) => void seen.push(event), one);
    return seen.map((e) => [e.type, e.key, e.windowsVirtualKeyCode, e.modifiers, e.text ?? null]);
  };

  it('presses Delete as the Delete key, and types no text with it', async () => {
    expect(await events({ key: 'Delete' })).toEqual([
      ['rawKeyDown', 'Delete', 46, 0, null],
      ['keyUp', 'Delete', 46, 0, null],
    ]);
  });

  it('types a full stop as a full stop, whose character code is that of Delete', async () => {
    expect((await events({ key: '.' }))[0]).toEqual(['keyDown', '.', 190, 0, '.']);
    expect((await events({ key: '-' }))[0]).toEqual(['keyDown', '-', 189, 0, '-']);
  });

  it('types what a keyboard types with Shift', async () => {
    expect((await events({ key: 'a', shift: true }))[1]).toEqual(['keyDown', 'A', 65, 8, 'A']);
    expect((await events({ key: '1', shift: true }))[1]).toEqual(['keyDown', '!', 49, 8, '!']);
  });

  it('holds Ctrl down around the key, which then types nothing', async () => {
    expect(await events({ key: 'a', ctrl: true })).toEqual([
      ['rawKeyDown', 'Control', 17, 2, null],
      ['rawKeyDown', 'a', 65, 2, null],
      ['keyUp', 'a', 65, 2, null],
      ['keyUp', 'Control', 17, 0, null],
    ]);
  });

  it('presses nothing for a name it does not know', async () => {
    expect(await events({ key: 'Del' })).toEqual([]);
  });

  it('the daemon version moved with the script', () => {
    expect(BROWSER_DAEMON_VERSION).toBe('1.14.0');
  });

  it("turns the wheel in the page's own pixels, inside the page", async () => {
    const source = /async function scrollAt\([\s\S]*?\n\}/.exec(BROWSER_DAEMON_SCRIPT)?.[0];
    const scrollAt = new Function('viewportOf', `${source}\nreturn scrollAt;`)(async () => ({
      width: 640,
      height: 360,
      ratio: 2,
    })) as (call: (method: string, event: object) => Promise<void>, body: object) => Promise<void>;
    const sent: unknown[] = [];
    await scrollAt(async (method, event) => void sent.push([method, event]), { x: 200, y: 9000, dy: 100 });
    expect(sent).toEqual([
      ['Input.dispatchMouseEvent', { type: 'mouseWheel', x: 100, y: 359, deltaX: 0, deltaY: 50 }],
    ]);
  });
});

describe('browser daemon: which agent tab a following view shows (B-10, B-27)', () => {
  const { pickAgentTab, pickShownTab } = loadTabPickers();
  const fresh = (): Follow => ({
    seen: new Set<string>(),
    last: null,
    urls: new Map(),
    loaded: new Map(),
    input: new Map(),
  });
  const none = new Map<string, string>();

  it('an old unlabelled tab whose URL changes wins over a newer static one', () => {
    const follow = fresh();
    expect(pickAgentTab([{ id: 'old', url: 'http://h/1' }], none, follow)?.id).toBe('old');
    expect(
      pickAgentTab(
        [
          { id: 'old', url: 'http://h/1' },
          { id: 'new', url: 'http://h/static' },
        ],
        none,
        follow,
      )?.id,
    ).toBe('new');
    expect(
      pickAgentTab(
        [
          { id: 'old', url: 'http://h/2' },
          { id: 'new', url: 'http://h/static' },
        ],
        none,
        follow,
      )?.id,
    ).toBe('old');
    // Nothing changed since: the view stays where it is.
    expect(
      pickAgentTab(
        [
          { id: 'old', url: 'http://h/2' },
          { id: 'new', url: 'http://h/static' },
        ],
        none,
        follow,
      )?.id,
    ).toBe('old');
  });

  it('a page that only rewrites its hash does not take the view', () => {
    const follow = fresh();
    pickAgentTab([{ id: 'game', url: 'http://h/game#t1' }], none, follow);
    const both = (hash: string) => [
      { id: 'game', url: `http://h/game#${hash}` },
      { id: 'new', url: 'http://h/static' },
    ];
    expect(pickAgentTab(both('t1'), none, follow)?.id).toBe('new');
    expect(pickAgentTab(both('t2'), none, follow)?.id).toBe('new');
    expect(
      pickAgentTab(
        [
          { id: 'game', url: 'http://h/level-2#t3' },
          { id: 'new', url: 'http://h/static' },
        ],
        none,
        follow,
      )?.id,
    ).toBe('game');
  });

  it('of two agents at one address, the one that loaded or used its page last is shown', () => {
    const follow = fresh();
    // The newest tab comes first, as Chromium lists them.
    const pages = [
      { id: 'ben', url: 'http://h/orders' },
      { id: 'anna', url: 'http://h/orders' },
    ];
    const shown = (list = pages) => pickAgentTab(list, none, follow, 'http://h/orders')?.id;
    follow.loaded.set('anna', 1).set('ben', 2);
    expect(shown()).toBe('ben');
    follow.loaded.set('anna', 3);
    expect(shown()).toBe('anna');
    follow.input.set('ben', 4);
    expect(shown()).toBe('ben');
    // A click that led to another page: the address of the last navigation is only the other one's.
    follow.input.set('anna', 5);
    expect(shown([pages[0]!, { id: 'anna', url: 'http://h/orders/7' }])).toBe('anna');
    follow.loaded.set('ben', 6);
    expect(shown([pages[0]!, { id: 'anna', url: 'http://h/orders/7' }])).toBe('ben');
  });

  it('after a sign-in that led elsewhere, the page used last is shown too', () => {
    const follow = fresh();
    const pages = [
      { id: 'ben', url: 'http://h/orders' },
      { id: 'anna', url: 'http://h/orders' },
    ];
    const shown = (list = pages) => pickAgentTab(list, none, follow, 'http://h/login')?.id;
    follow.loaded.set('anna', 1).set('ben', 2);
    expect(shown()).toBe('ben');
    follow.input.set('anna', 3);
    expect(shown()).toBe('anna');
    // A window that a click opened is newer than the click.
    follow.loaded.set('popup', 4);
    expect(shown([{ id: 'popup', url: 'http://h/print' }, ...pages])).toBe('popup');
  });

  it('after a sign-in that led elsewhere, the page at that app is shown', () => {
    const pages = [
      { id: 'ben', url: 'http://h:2/orders' },
      { id: 'anna', url: 'http://h:1/orders' },
    ];
    expect(pickAgentTab(pages, none, fresh(), 'http://h:1/login')?.id).toBe('anna');
    expect(pickAgentTab(pages, none, fresh(), 'http://h:2/login')?.id).toBe('ben');
  });

  it("the tab at the agent's last navigation (hash ignored) wins over everything", () => {
    const follow = fresh();
    pickAgentTab([{ id: 'old', url: 'http://h/app#start' }], none, follow);
    const pages = [
      { id: 'old', url: 'http://h/app#start' },
      { id: 'new', url: 'http://h/other' },
    ];
    expect(pickAgentTab(pages, none, follow, 'http://h/app#level-2')?.id).toBe('old');
    expect(
      pickShownTab(pages, none, fresh(), {
        projectId: 'A',
        tabId: null,
        follow: true,
        agentUrl: 'http://h/app',
      })?.tab.id,
    ).toBe('old');
  });

  it('a labelled tab is never picked, not even at the agent URL', () => {
    const labels = new Map([['ta', 'A']]);
    const pages = [
      { id: 'ta', url: 'http://h/app' },
      { id: 'agent', url: 'http://h/x' },
    ];
    expect(pickAgentTab(pages, labels, fresh(), 'http://h/app')?.id).toBe('agent');
    expect(pickAgentTab([{ id: 'ta', url: 'http://h/app' }], labels, fresh(), 'http://h/app')).toBeNull();
  });

  it('holds a tab that appears while a project tab is being opened until it is labelled or the open is done', () => {
    const follow = fresh();
    expect(pickAgentTab([{ id: 'agent', url: 'http://h/a' }], none, follow)?.id).toBe('agent');
    const opening = [
      { id: 'agent', url: 'http://h/a' },
      { id: 'opening', url: 'http://h/demo' },
    ];
    expect(pickAgentTab(opening, none, follow, null, true)?.id).toBe('agent');
    expect(follow.seen.has('opening')).toBe(false);
    // Still unlabelled once the open is done: an agent's new tab after all.
    const later = fresh();
    pickAgentTab([{ id: 'agent', url: 'http://h/a' }], none, later);
    pickAgentTab(opening, none, later, null, true);
    expect(pickAgentTab(opening, none, later, null, false)?.id).toBe('opening');
    // Labelled meanwhile: the project's tab, never followed.
    expect(pickAgentTab(opening, new Map([['opening', 'A']]), follow, null, false)?.id).toBe('agent');
  });
});

/** `sharedPages` with its globals injected: the CDP fetch, the label map and its save. */
function loadSharedPages(env: {
  fetch: (url: string) => Promise<{ ok: boolean; json: () => Promise<unknown> }>;
  tabProjects: Map<string, string>;
  consoleByTab?: Map<string, unknown>;
  ephemeralTabIds?: Set<string>;
  ephemeralSeenAt?: number;
  now?: number;
}): () => Promise<{ id: string }[]> {
  const src = (re: RegExp, name: string) => {
    const m = re.exec(BROWSER_DAEMON_SCRIPT);
    if (!m) throw new Error(`${name} not found in the daemon script`);
    return m[0];
  };
  const body = [
    src(/function isUserPage\(t\) \{[\s\S]*?\n\}/, 'isUserPage'),
    src(/async function sharedPages\(\) \{[\s\S]*?\n\}/, 'sharedPages'),
    src(/function pruneTabBuffers\(buffers, before, live\) \{[\s\S]*?\n\}/, 'pruneTabBuffers'),
    'return sharedPages;',
  ].join('\n');
  return new Function(
    'fetch',
    'tabProjects',
    'CDP_BASE',
    'attachConsoleListener',
    'saveTabProjects',
    'consoleByTab',
    'actionsByTab',
    'pointerByTab',
    'ownInputUntil',
    'ephemeralTabIds',
    'ephemeralSeenAt',
    'Date',
    body,
  )(
    env.fetch,
    env.tabProjects,
    'http://cdp',
    () => undefined,
    () => undefined,
    env.consoleByTab ?? new Map(),
    new Map(),
    new Map(),
    new Map(),
    env.ephemeralTabIds ?? new Set(),
    env.ephemeralSeenAt ?? 0,
    { now: () => env.now ?? 0 },
  ) as () => Promise<{ id: string }[]>;
}

describe('browser daemon tab labels', () => {
  const page = (id: string) => ({ id, type: 'page', url: 'http://core:7420/x' });

  it('drops the label of a tab that was closed', async () => {
    const tabProjects = new Map([
      ['ta', 'A'],
      ['gone', 'A'],
    ]);
    const sharedPages = loadSharedPages({
      fetch: async () => ({ ok: true, json: async () => [page('ta')] }),
      tabProjects,
    });
    await sharedPages();
    expect([...tabProjects.keys()]).toEqual(['ta']);
  });

  it('keeps the label of a tab opened while the list was on its way', async () => {
    const tabProjects = new Map([['ta', 'A']]);
    let answer!: () => void;
    const sharedPages = loadSharedPages({
      fetch: () =>
        new Promise((resolve) => {
          answer = () => resolve({ ok: true, json: async () => [page('ta')] });
        }),
      tabProjects,
    });
    const listing = sharedPages();
    // Another request opens B's tab and labels it before this list (taken earlier) comes back.
    tabProjects.set('tb', 'B');
    answer();
    await listing;
    expect(tabProjects.get('tb')).toBe('B');
  });

  it("drops the buffers of an agent's own Chromium tabs once that Chromium has not been seen for 10 s (B-31)", async () => {
    const run = async (ageMs: number) => {
      const consoleByTab = new Map<string, unknown>([['eph', ['agent line']]]);
      const sharedPages = loadSharedPages({
        fetch: async () => ({ ok: true, json: async () => [page('ta')] }),
        tabProjects: new Map([['ta', 'A']]),
        consoleByTab,
        ephemeralTabIds: new Set(['eph']),
        ephemeralSeenAt: 100_000,
        now: 100_000 + ageMs,
      });
      await sharedPages();
      return consoleByTab.has('eph');
    };
    expect(await run(11_000)).toBe(false);
    expect(await run(1_000)).toBe(true);
  });
});

describe('browser daemon Auto-Interact per project', () => {
  const src = /function playtestHeldByOther\(running, owner, projectId\) \{[\s\S]*?\n\}/.exec(
    BROWSER_DAEMON_SCRIPT,
  );
  const heldByOther = src
    ? (new Function(`${src[0]}; return playtestHeldByOther;`)() as (
        running: boolean,
        owner: string | null,
        projectId: string,
      ) => boolean)
    : null;

  it("B's stop or start leaves A's running loop alone", () => {
    expect(heldByOther).not.toBeNull();
    expect(heldByOther!(true, 'A', 'B')).toBe(true);
    expect(heldByOther!(true, 'A', 'A')).toBe(false);
    expect(heldByOther!(false, 'A', 'B')).toBe(false);
    expect(heldByOther!(false, null, 'B')).toBe(false);
  });

  it('stop_playtest and start_playtest ask before touching the loop', () => {
    const handle =
      /async function handleAction\(body, q\) \{[\s\S]*?\n\}/.exec(BROWSER_DAEMON_SCRIPT)?.[0] ?? '';
    const stop = /if \(action === 'stop_playtest'\) \{[\s\S]*?\n {2}\}/.exec(handle)?.[0] ?? '';
    const start = /if \(action === 'start_playtest'\) \{[\s\S]*?\n {2}\}/.exec(handle)?.[0] ?? '';
    for (const branch of [stop, start]) {
      expect(branch.indexOf('playtestHeldByOther(')).toBeGreaterThan(-1);
      expect(branch.indexOf('playtestHeldByOther(')).toBeLessThan(
        branch.search(/stopPlaytestLoop\(|startPlaytestLoop\(/),
      );
    }
  });
});

describe('the end of a playtest', () => {
  it('keeps what it used and the errors it met, for its project', () => {
    const results = new Map<string, Record<string, unknown>>();
    const stop = new Function(
      'playtestResults',
      `let playtestTimer = 1, playtestRun = 1, playtestEndsAt = 1, playtestTabId = 'ta', playtestProjectId = 'A';
       const playtestUsed = 7, playtestErrors = 2, playtestErrorTexts = ['TypeError: x'];
       const clearTimeout = () => {}, pushDaemonAction = () => {};
       ${daemonSource('stopPlaytestLoop')}; return stopPlaytestLoop;`,
    )(results) as (reason: string, end: string) => void;
    stop('Playtest finished', 'finished');
    expect(results.get('A')).toMatchObject({
      end: 'finished',
      used: 7,
      errorCount: 2,
      errors: ['TypeError: x'],
    });
  });
});

describe('the playtest keeps to the app', () => {
  const staysOn = new Function(`${daemonSource('playtestStaysOn')}; return playtestStaysOn;`)() as (
    tabUrl: string,
    targetUrl: string,
  ) => boolean;

  it("runs on the app's own address or the runner's localhost, and leaves any other page for the app", () => {
    const app = 'http://docker:4348/';
    expect(staysOn('http://docker:4348/giris', app)).toBe(true);
    expect(staysOn('http://localhost:5173/', app)).toBe(true);
    expect(staysOn('http://core:7420/api/demo/token/', app)).toBe(false);
    expect(staysOn('https://example.com/login', app)).toBe(false);
    expect(staysOn('about:blank', app)).toBe(false);
  });
});

/** Daemon functions by name from the script source (a function ends with `}` at column 0). */
function daemonSource(name: string): string {
  const m = new RegExp(`function ${name}\\(([^)]*)\\) \\{[\\s\\S]*?\\n\\}`).exec(BROWSER_DAEMON_SCRIPT);
  if (!m) throw new Error(`${name} not found in the daemon script`);
  return m[0];
}

describe('browser daemon console and actions per tab', () => {
  type Entry = { text?: string; summary?: string };
  const load = () => {
    const consoleByTab = new Map<string, Entry[]>();
    const actionsByTab = new Map<string | null, Entry[]>();
    const fns = new Function(
      'consoleByTab',
      'actionsByTab',
      `let nextActionId = 1;\n${daemonSource('pushCapped')}\n${daemonSource('pushConsole')}\n${daemonSource('pushDaemonAction')}\n${daemonSource('pruneTabBuffers')}\nreturn { pushConsole, pushDaemonAction, pruneTabBuffers };`,
    )(consoleByTab, actionsByTab) as {
      pushConsole: (level: string, text: string, tabId: string) => void;
      pushDaemonAction: (toolName: string, summary: string, persona: string, tabId: string) => void;
      pruneTabBuffers: (buffers: Map<string, unknown>, before: string[], live: Set<string>) => void;
    };
    return { ...fns, consoleByTab, actionsByTab };
  };

  it("a chatty tab does not push out another tab's console lines or actions", () => {
    const { pushConsole, pushDaemonAction, consoleByTab, actionsByTab } = load();
    pushConsole('log', 'B says hi', 'tb');
    pushDaemonAction('auto_interact_click', 'B clicked', 'qa', 'tb');
    for (let i = 0; i < 100; i++) {
      pushConsole('log', `A line ${i}`, 'ta');
      pushDaemonAction('auto_interact_key', `A key ${i}`, 'qa', 'ta');
    }
    expect(consoleByTab.get('tb')?.map((e) => e.text)).toEqual(['B says hi']);
    expect(actionsByTab.get('tb')?.map((e) => e.summary)).toEqual(['B clicked']);
    expect(consoleByTab.get('ta')).toHaveLength(60);
    expect(consoleByTab.get('ta')?.at(-1)?.text).toBe('A line 99');
    expect(actionsByTab.get('ta')).toHaveLength(40);
  });

  it('drops the buffers of closed tabs, but not of a tab opened while the list was on its way', () => {
    const { pruneTabBuffers } = load();
    const buffers = new Map<string, unknown>([
      ['ta', []],
      ['gone', []],
      ['new', []],
    ]);
    pruneTabBuffers(buffers, ['ta', 'gone'], new Set(['ta']));
    expect([...buffers.keys()]).toEqual(['ta', 'new']);
  });

  it('an entry without a tab is not kept (B-32)', () => {
    const buffers = new Map();
    const pushCapped = new Function(`${daemonSource('pushCapped')}; return pushCapped;`)() as (
      buffers: Map<unknown, unknown>,
      tabId: string | null,
      entry: unknown,
      cap: number,
    ) => void;
    pushCapped(buffers, null, { text: 'x' }, 40);
    expect(buffers.size).toBe(0);
  });

  it('the shown tab reads its own buffers', () => {
    const capture = daemonSource('captureState');
    expect(capture).toContain('consoleByTab.get(tab.id)');
    expect(capture).toContain('actionsByTab.get(tab.id)');
    expect(BROWSER_DAEMON_SCRIPT).not.toMatch(/const consoleLogs = \[\]|const daemonActions = \[\]/);
  });
});

describe('browser daemon work in a tab behind another one', () => {
  it('has the tab drawn and focused first: else its picture hangs and a click in it never arrives', async () => {
    const calls: string[] = [];
    class FakeSocket extends EventTarget {
      onopen: (() => void) | null = null;
      constructor() {
        super();
        queueMicrotask(() => this.onopen?.());
      }
      send(text: string) {
        const { id, method } = JSON.parse(text) as { id: number; method: string };
        calls.push(method);
        const data = JSON.stringify({ id, result: {} });
        queueMicrotask(() => this.dispatchEvent(new MessageEvent('message', { data })));
      }
      close() {
        calls.push('close');
      }
    }
    const withCdpPage = new Function(
      'WebSocket',
      `async ${daemonSource('withCdpPage')}; return withCdpPage;`,
    )(FakeSocket) as (tab: object, work: (call: (m: string) => Promise<unknown>) => unknown) => Promise<void>;
    await withCdpPage({ webSocketDebuggerUrl: 'ws://tab' }, (call) => call('Page.captureScreenshot'));
    expect(calls).toEqual([
      'Page.enable',
      'Emulation.setFocusEmulationEnabled',
      'Page.startScreencast',
      'Page.captureScreenshot',
      'close',
    ]);
  });
});

describe('browser daemon localhost:7420 bridge across a daemon upgrade', () => {
  const loadListenWithRetry = () =>
    new Function(
      `let bridgeError = null;\n${daemonSource('listenWithRetry')}; return listenWithRetry;`,
    )() as (
      server: Server | EventEmitter,
      port: number,
      host: string,
      tries: number,
      delayMs: number,
      onGiveUp?: (err: { code?: string }) => void,
    ) => void;

  it('binds once the old daemon has let go of the port', async () => {
    const listenWithRetry = loadListenWithRetry();
    const old = net.createServer();
    await new Promise<void>((r) => old.listen(0, '127.0.0.1', r));
    const port = (old.address() as AddressInfo).port;
    const bridge = net.createServer();
    const bound = new Promise<void>((r) => bridge.once('listening', r));
    listenWithRetry(bridge, port, '127.0.0.1', 40, 25);
    // The old daemon exits a little later.
    await new Promise((r) => setTimeout(r, 120));
    expect(bridge.listening).toBe(false);
    await new Promise<void>((r) => old.close(() => r()));
    await bound;
    expect(bridge.listening).toBe(true);
    await new Promise<void>((r) => bridge.close(() => r()));
  });

  it('the bridge is bound through it, with a bounded wait', () => {
    expect(BROWSER_DAEMON_SCRIPT).toMatch(/listenWithRetry\(bridge, 7420, '127\.0\.0\.1', \d+, \d+[,)]/);
  });

  it('gives up on any other error at once, and on EADDRINUSE once the retries run out (B-33)', async () => {
    const listenWithRetry = loadListenWithRetry();
    const failing = (code: string) => {
      const server = new EventEmitter() as EventEmitter & { listen: () => void; listens: number };
      server.listens = 0;
      server.listen = () => {
        server.listens++;
        setImmediate(() => server.emit('error', Object.assign(new Error(code), { code })));
      };
      return server;
    };
    const denied = failing('EACCES');
    const gaveUp: string[] = [];
    listenWithRetry(denied, 7420, '127.0.0.1', 40, 1, (err) => gaveUp.push(String(err.code)));
    await new Promise((r) => setTimeout(r, 20));
    expect(gaveUp).toEqual(['EACCES']);
    expect(denied.listens).toBe(1);

    const taken = failing('EADDRINUSE');
    listenWithRetry(taken, 7420, '127.0.0.1', 2, 1, (err) => gaveUp.push(String(err.code)));
    await new Promise((r) => setTimeout(r, 60));
    expect(gaveUp).toEqual(['EACCES', 'EADDRINUSE']);
    expect(taken.listens).toBe(3);
  });

  it('/health reports the bridge error, and core logs it once per daemon start', () => {
    expect(BROWSER_DAEMON_SCRIPT).toContain(
      'JSON.stringify({ ok: true, version: DAEMON_VERSION, bridgeError })',
    );
    expect(BROWSER_DAEMON_SCRIPT).toMatch(
      /listenWithRetry\(bridge, 7420, '127\.0\.0\.1', \d+, \d+, \(err\) => \{\s+bridgeError = /,
    );
    const logged: string[] = [];
    resetBridgeErrorLog();
    logBridgeErrorOnce(null, (m) => logged.push(m));
    logBridgeErrorOnce('EACCES', (m) => logged.push(m));
    logBridgeErrorOnce('EACCES', (m) => logged.push(m));
    expect(logged).toHaveLength(1);
    expect(logged[0]).toContain('EACCES');
    resetBridgeErrorLog();
    logBridgeErrorOnce('EACCES', (m) => logged.push(m));
    expect(logged).toHaveLength(2);
  });
});

type ActionQuery = { projectId: string; tabId: string | null; follow: boolean; defaultUrl: string | null };
/** `handleAction` with its globals injected: CDP calls are recorded, `captureState` echoes its query. */
function loadHandleAction(over: {
  tabProjects: Map<string, string>;
  playtestTabId?: string | null;
  playtestProjectId?: string | null;
  playtestTimer?: unknown;
  resolveShown?: () => Promise<unknown>;
}) {
  const fetched: string[] = [];
  const captured: ActionQuery[] = [];
  const stopped: string[] = [];
  let saves = 0;
  const env: Record<string, unknown> = {
    ensureChromium: async () => true,
    fetch: async (url: string) => {
      fetched.push(url);
      return { ok: true, json: async () => ({ id: 'created' }) };
    },
    CDP_BASE: 'http://cdp',
    tabProjects: over.tabProjects,
    saveTabProjects: () => void saves++,
    captureState: async (q: ActionQuery) => {
      captured.push(q);
      return { message: 'Live Chromium CDP stream', q };
    },
    sharedPages: async () => [],
    resolveShown:
      over.resolveShown ?? (async () => ({ pages: [], tab: null, following: false, ephemeral: false })),
    stopPlaytestLoop: (reason: string) => void stopped.push(reason),
    startPlaytestLoop: async () => undefined,
    playtestHeldByOther: new Function(
      `${daemonSource('playtestHeldByOther')}; return playtestHeldByOther;`,
    )(),
    normalizeNavigateUrl: (u: string) => u,
    pushDaemonAction: () => undefined,
    withCdpPage: async () => undefined,
    playtestTabId: over.playtestTabId ?? null,
    playtestProjectId: over.playtestProjectId ?? null,
    playtestTimer: over.playtestTimer ?? null,
    playtestResults: new Map(),
    pendingOpens: 0,
    KEY_MAP: {},
    setTimeout: (fn: () => void) => fn(),
  };
  const handle = /async function handleAction\(body, q\) \{[\s\S]*?\n\}/.exec(BROWSER_DAEMON_SCRIPT)?.[0];
  if (!handle) throw new Error('handleAction not found in the daemon script');
  const handleAction = new Function(...Object.keys(env), `${handle}; return handleAction;`)(
    ...Object.values(env),
  ) as (
    body: Record<string, unknown>,
    q: ActionQuery,
  ) => Promise<{
    message?: string | null;
    playtestHeldByOther?: boolean;
    playtestNotStarted?: string;
    q: ActionQuery;
  }>;
  return { handleAction, fetched, captured, stopped, saves: () => saves };
}

describe('browser daemon actions keep to the project that asks (B-8, B-29)', () => {
  const qA: ActionQuery = { projectId: 'A', tabId: 'ta', follow: false, defaultUrl: null };
  const labels = () =>
    new Map([
      ['ta', 'A'],
      ['ta2', 'A'],
      ['tb', 'B'],
    ]);

  it("select_tab of B's tab from A activates nothing and shows A's view", async () => {
    const h = loadHandleAction({ tabProjects: labels() });
    await h.handleAction({ action: 'select_tab', tabId: 'tb' }, qA);
    expect(h.fetched.some((u) => u.includes('/json/activate'))).toBe(false);
    expect(h.captured).toEqual([qA]);
  });

  it("select_tab of A's own tab activates it", async () => {
    const h = loadHandleAction({ tabProjects: labels() });
    await h.handleAction({ action: 'select_tab', tabId: 'ta2' }, qA);
    expect(h.fetched).toEqual(['http://cdp/json/activate/ta2']);
    expect(h.captured).toEqual([{ ...qA, tabId: 'ta2', follow: false }]);
  });

  it("close_tab of B's tab from A closes nothing and keeps its label", async () => {
    const tabProjects = labels();
    const h = loadHandleAction({ tabProjects });
    await h.handleAction({ action: 'close_tab', tabId: 'tb' }, qA);
    expect(h.fetched.some((u) => u.includes('/json/close'))).toBe(false);
    expect(tabProjects.get('tb')).toBe('B');
  });

  it("close_tab of A's last own tab is refused", async () => {
    const tabProjects = new Map([
      ['ta', 'A'],
      ['tb', 'B'],
    ]);
    const h = loadHandleAction({ tabProjects });
    await h.handleAction({ action: 'close_tab', tabId: 'ta' }, qA);
    expect(h.fetched).toEqual([]);
    expect(tabProjects.get('ta')).toBe('A');
  });

  it("close_tab of A's second tab closes it, drops its label and saves once", async () => {
    const tabProjects = labels();
    const h = loadHandleAction({ tabProjects });
    await h.handleAction({ action: 'close_tab', tabId: 'ta2' }, qA);
    expect(h.fetched).toEqual(['http://cdp/json/close/ta2']);
    expect(tabProjects.has('ta2')).toBe(false);
    expect(h.saves()).toBe(1);
  });

  it("close_project_tabs closes only A's tabs and stops A's Auto-Interact", async () => {
    const tabProjects = labels();
    const h = loadHandleAction({
      tabProjects,
      playtestTabId: 'ta',
      playtestProjectId: 'A',
      playtestTimer: 1,
    });
    await h.handleAction({ action: 'close_project_tabs' }, qA);
    expect(h.fetched.sort()).toEqual(['http://cdp/json/close/ta', 'http://cdp/json/close/ta2']);
    expect([...tabProjects]).toEqual([['tb', 'B']]);
    expect(h.stopped).toContain('Project removed');
  });

  it("start or stop from B leaves A's Auto-Interact running, flags the refusal and says why", async () => {
    for (const action of ['stop_playtest', 'start_playtest']) {
      const h = loadHandleAction({
        tabProjects: labels(),
        playtestTabId: 'ta',
        playtestProjectId: 'A',
        playtestTimer: 1,
        resolveShown: async () => ({ pages: [], tab: { id: 'tb' }, following: false, ephemeral: false }),
      });
      const res = await h.handleAction({ action }, { ...qA, projectId: 'B', tabId: 'tb' });
      expect(res.playtestHeldByOther, action).toBe(true);
      expect(res.message, action).toBe(PLAYTEST_HELD_MESSAGE);
      expect(h.stopped, action).toEqual([]);
    }
  });

  it("a start that did not happen says why: no tab, or an agent's own browser (L-18)", async () => {
    const none = loadHandleAction({ tabProjects: labels() });
    expect((await none.handleAction({ action: 'start_playtest' }, qA)).playtestNotStarted).toBe('no_tab');

    const own = loadHandleAction({
      tabProjects: labels(),
      resolveShown: async () => ({ pages: [], tab: { id: 'agent' }, following: true, ephemeral: true }),
    });
    expect((await own.handleAction({ action: 'start_playtest' }, qA)).playtestNotStarted).toBe(
      'agent_browser',
    );

    const shared = loadHandleAction({
      tabProjects: labels(),
      resolveShown: async () => ({ pages: [], tab: { id: 'ta' }, following: false, ephemeral: false }),
    });
    const res = await shared.handleAction({ action: 'start_playtest' }, qA);
    expect(res.playtestNotStarted).toBeUndefined();
  });

  it('a snapshot says when Auto-Interact runs for another project (B-12)', () => {
    expect(daemonSource('captureState')).toMatch(/playtestElsewhere: playtestHeldByOther\(/);
  });
});

describe("the browser daemon's files", () => {
  it('its socket and state are in its own directory; the agents report to theirs', () => {
    expect(RUNNER_BROWSER_DIR).toBe('/run/emberline/browser');
    expect(BROWSER_DAEMON_SCRIPT).toContain("'/run/emberline/browser/browser.sock'");
    expect(AGENT_BROWSER_EVENTS_FILE).toBe('/run/emberline/agent-events/agent-browser-events.jsonl');
    expect(BROWSER_DAEMON_SCRIPT).toContain(JSON.stringify(AGENT_BROWSER_EVENTS_FILE));
    expect(PLAYWRIGHT_HOOK_SCRIPT).toContain(JSON.stringify(AGENT_BROWSER_EVENTS_FILE));
    // Chromium's profile is the daemon's (beside its socket), not a /tmp path an agent could take first.
    expect(BROWSER_DAEMON_SCRIPT).not.toMatch(/\/tmp\//);
    expect(BROWSER_DAEMON_SCRIPT).toContain("SOCKET_PATH.replace(/[^/]+$/, 'chrome-profile')");
  });

  it("the hook and the script are the runner image's", () => {
    expect(PLAYWRIGHT_HOOK_PATH).toBe('/opt/emberline/browser/playwright-hook.cjs');
  });

  it('the socket is for core and the agents; the usage scan and the shutdown endpoint are gone', () => {
    expect(BROWSER_DAEMON_SCRIPT).toMatch(/fs\.chmodSync\(SOCKET_PATH, 0o666\)/);
    expect(BROWSER_DAEMON_SCRIPT).not.toContain('/claude-usage');
    expect(BROWSER_DAEMON_SCRIPT).not.toContain('/shutdown');
    expect(BROWSER_DAEMON_SCRIPT).not.toContain('/home/node');
  });
});

/** The daemon's `readHookEvents` run against a file of the test's (the agents write the real one). */
function loadReadHookEvents(file: string): () => { toolName: string; summary: string; timestamp: string }[] {
  const m = /function readHookEvents\(\) \{[\s\S]*?\n\}/.exec(BROWSER_DAEMON_SCRIPT);
  if (!m) throw new Error('readHookEvents not found in the daemon script');
  return new Function('fs', 'Buffer', 'AGENT_EVENTS_FILE', `${m[0]}\nreturn readHookEvents;`)(
    fs,
    Buffer,
    file,
  );
}

describe("the agents' browser events (read as untrusted input)", () => {
  it('reads the newest lines only, with plain strings, and never follows a link', () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'agent-events-'));
    try {
      const file = path.join(dir, 'agent-browser-events.jsonl');
      const filler = `${JSON.stringify({ toolName: 'old', summary: 'x'.repeat(1000) })}\n`.repeat(2000);
      const odd = [
        JSON.stringify({ ts: 12, toolName: { a: 1 }, summary: 'y'.repeat(5000) }),
        'not json',
        'null',
        JSON.stringify({ ts: '2026-11-10T10:00:00.000Z', toolName: 'playwright_launch', summary: 'ok' }),
      ].join('\n');
      writeFileSync(file, filler + odd + '\n');
      const events = loadReadHookEvents(file)();
      expect(events.some((e) => e.toolName === 'old')).toBe(true);
      const [a, b] = events.slice(-2);
      expect(typeof a?.toolName).toBe('string');
      expect(typeof a?.timestamp).toBe('string');
      expect(a?.summary.length).toBeLessThanOrEqual(300);
      expect(b).toMatchObject({
        toolName: 'playwright_launch',
        summary: 'ok',
        timestamp: '2026-11-10T10:00:00.000Z',
      });
      expect(events.length).toBeLessThanOrEqual(15);

      const secret = path.join(dir, 'secret.jsonl');
      writeFileSync(secret, `${JSON.stringify({ toolName: 'leaked', summary: 'leaked' })}\n`);
      const link = path.join(dir, 'link.jsonl');
      symlinkSync(secret, link);
      expect(loadReadHookEvents(link)()).toEqual([]);
      expect(loadReadHookEvents(path.join(dir, 'missing.jsonl'))()).toEqual([]);
    } finally {
      rmTemp(dir);
    }
  });
});

describe('starting the browser daemon', () => {
  it("uses the image's files, except in the dev stack, whose are the checkout's", () => {
    expect(browserFilesFor({ requireSecuredRunner: true })).toBe(IMAGE_BROWSER_FILES);
    expect(IMAGE_BROWSER_FILES).toMatchObject({
      script: '/opt/emberline/browser/browser-daemon.mjs',
      hook: PLAYWRIGHT_HOOK_PATH,
      runAs: 'browser',
      dev: null,
    });
    // EMBERLINE_ALLOW_UNSECURED_RUNNER=1: compose.dev.yaml mounts the checkout at /workspace.
    expect(DEV_BROWSER_FILES_DIR).toBe('/workspace/apps/core/dist/browser');
    expect(browserFilesFor({ requireSecuredRunner: false })).toEqual({
      script: '/workspace/apps/core/dist/browser/browser-daemon.mjs',
      hook: '/workspace/apps/core/dist/browser/playwright-hook.cjs',
      runAs: null,
      dev: {
        dir: DEV_BROWSER_FILES_DIR,
        dirs: [RUNNER_BROWSER_DIR, path.dirname(AGENT_BROWSER_EVENTS_FILE)],
      },
    });
  });

  it("the dev stack's daemon runs as the dev ptyd's user from files core writes, the hook beside it", async () => {
    const root = mkdtempSync(path.join(tmpdir(), 'browser-dev-'));
    const dir = path.join(root, 'run', 'browser');
    const events = path.join(root, 'run', 'agent-events');
    const files = devBrowserFiles(path.join(root, 'checkout', 'dist', 'browser'), [dir, events]);
    const sock = path.join(dir, 'browser.sock');
    const seen: ExecRequest[] = [];
    let daemon: http.Server | undefined;
    setCommandExecutor(async (request) => {
      seen.push(request);
      daemon = http.createServer((_req, res) => res.end(JSON.stringify({ ok: true, bridgeError: null })));
      await new Promise<void>((resolve) => daemon?.listen(sock, resolve));
      return { exitCode: 0, signal: null, stdout: '', stderr: '', timedOut: false, truncated: false };
    });
    try {
      const ptyd = { status: 'connected' } as unknown as PtydBridge;
      // A stale file from an older build is replaced.
      fs.mkdirSync(path.dirname(files.hook), { recursive: true });
      writeFileSync(files.hook, 'stale');
      await expect(ensureRunnerBrowserDaemon(ptyd, dir, files)).resolves.toBe(sock);
      expect(fs.readFileSync(files.script, 'utf8')).toBe(BROWSER_DAEMON_SCRIPT);
      expect(fs.readFileSync(files.hook, 'utf8')).toBe(PLAYWRIGHT_HOOK_SCRIPT);
      expect(fs.statSync(events).isDirectory()).toBe(true);
      expect(seen).toHaveLength(1);
      expect(seen[0]?.runAs).toBeUndefined();
      expect(seen[0]?.args.join(' ')).toContain(JSON.stringify(files.script));
      // Removed under it (a clean build): written again before the next run needs the hook.
      fs.rmSync(files.hook);
      await expect(ensureRunnerBrowserDaemon(ptyd, dir, files)).resolves.toBe(sock);
      expect(fs.readFileSync(files.hook, 'utf8')).toBe(PLAYWRIGHT_HOOK_SCRIPT);
      expect(seen).toHaveLength(1);
    } finally {
      setCommandExecutor(localCommandExecutor);
      await new Promise((resolve) => (daemon ? daemon.close(resolve) : resolve(undefined)));
      rmTemp(root);
    }
  });

  it("the daemon is started as browser with the image's script", async () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'browser-dir-'));
    const sock = path.join(dir, 'browser.sock');
    const seen: ExecRequest[] = [];
    let daemon: http.Server | undefined;
    let version = BROWSER_DAEMON_VERSION;
    setCommandExecutor(async (request) => {
      seen.push(request);
      // The launcher started the daemon: it answers on its socket.
      daemon = http.createServer((_req, res) => {
        res.end(JSON.stringify({ ok: true, version, bridgeError: null }));
      });
      await new Promise<void>((resolve) => daemon?.listen(sock, resolve));
      return { exitCode: 0, signal: null, stdout: '', stderr: '', timedOut: false, truncated: false };
    });
    try {
      const ptyd = { status: 'connected' } as unknown as PtydBridge;
      await expect(ensureRunnerBrowserDaemon(ptyd, dir)).resolves.toBe(sock);
      expect(seen).toHaveLength(1);
      expect(seen[0]).toMatchObject({
        target: 'runner',
        runAs: 'browser',
        file: RUNNER_BIN.node,
        cwd: '/',
        inheritEnv: false,
      });
      const launcher = seen[0]?.args.join(' ') ?? '';
      expect(launcher).toContain(JSON.stringify('/opt/emberline/browser/browser-daemon.mjs'));
      expect(seen[0]?.env).toMatchObject({ EMBERLINE_BROWSER_SOCKET: sock });
      // Core writes nothing there: the script and the hook come from the runner image.
      expect(readdirSync(dir)).toEqual(['browser.sock']);
      // A daemon that answers is used as it is, whatever its version: it is the runner image's.
      version = '0.0.1';
      await expect(ensureRunnerBrowserDaemon(ptyd, dir)).resolves.toBe(sock);
      expect(seen).toHaveLength(1);
    } finally {
      setCommandExecutor(localCommandExecutor);
      await new Promise((resolve) => (daemon ? daemon.close(resolve) : resolve(undefined)));
      rmTemp(dir);
    }
  });
});
