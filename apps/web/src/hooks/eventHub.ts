import { type ClientPresenceMessage, ServerEvent } from '@emberline/protocol';
import { clearSlotIfOwner, presentRunId, type PresenceSource } from '../presenceSlots';
import { afterSocketClose, signalSignedOut } from '../liveAuth';
import { sessionProtocols } from '../sessionKey';

type Listener = { onEvent: (event: ServerEvent) => void; onOpen: () => void };

/**
 * One `/api/events` WebSocket shared by every subscriber in the tab. Opens with the first
 * subscriber, closes with the last, and reconnects with backoff in between.
 */
const listeners = new Set<Listener>();
let socket: WebSocket | undefined;
let timer: ReturnType<typeof setTimeout> | undefined;
let delay = 500;
/** When the server last cut us off for being too slow (close 1013); reconnecting right after must keep backing off. */
let overflowAt = 0;

const HEARTBEAT_MS = 60_000;
/** Which run each part of the UI has open; the first non-null by priority is what we report. */
const presenceRuns = new Map<PresenceSource, string>();
let heartbeat: ReturnType<typeof setInterval> | undefined;
/** Whether a person opened this page or did something on it since core last heard so. */
let acted = true;
let actedSentAt = 0;

function presenceMessage(): ClientPresenceMessage {
  return {
    type: 'presence',
    visible: document.visibilityState === 'visible',
    runId: presentRunId(presenceRuns),
    active: acted,
  };
}

function sendPresence(): void {
  if (socket?.readyState !== WebSocket.OPEN) return;
  const message = presenceMessage();
  socket.send(JSON.stringify(message));
  if (!message.visible || !message.active) return;
  acted = false;
  actedSentAt = Date.now();
}

/** A page left open says nothing about its reader, so only what they do counts. */
function onAct(): void {
  acted = true;
  // After a pause core hears it at once, as it may end an absence; while someone works, the heartbeat tells.
  if (Date.now() - actedSentAt > HEARTBEAT_MS) sendPresence();
}

/** Tells core which run this tab is showing (null clears it). Each UI part owns one source slot. */
export function setPresenceRun(runId: string | null, source: PresenceSource): void {
  if (runId) presenceRuns.set(source, runId);
  else presenceRuns.delete(source);
  sendPresence();
}

/** Clears a slot on unmount/blur, but only if it still holds this run (another card may have taken it). */
export function clearPresenceRun(runId: string, source: PresenceSource): void {
  if (clearSlotIfOwner(presenceRuns, runId, source)) sendPresence();
}

if (typeof document !== 'undefined') {
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') acted = true;
    sendPresence();
  });
  for (const type of ['pointerdown', 'keydown', 'wheel'])
    document.addEventListener(type, onAct, { capture: true, passive: true });
}

function connect(): void {
  timer = undefined;
  const url = `${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/api/events`;
  const ws = new WebSocket(url, sessionProtocols());
  socket = ws;
  let opened = false;
  ws.onopen = () => {
    opened = true;
    if (Date.now() - overflowAt > 10_000) delay = 500;
    for (const listener of listeners) listener.onOpen();
    sendPresence();
    clearInterval(heartbeat);
    heartbeat = setInterval(() => {
      if (document.visibilityState === 'visible') sendPresence();
    }, HEARTBEAT_MS);
  };
  ws.onmessage = (message) => {
    const parsed = ServerEvent.safeParse(JSON.parse(String(message.data)));
    if (!parsed.success) return;
    for (const listener of listeners) listener.onEvent(parsed.data);
  };
  ws.onclose = (close) => {
    if (close.code === 1013) overflowAt = Date.now();
    if (socket !== ws) return; // closed on purpose
    clearInterval(heartbeat);
    socket = undefined;
    if (listeners.size === 0) return;
    void afterSocketClose(opened).then((next) => {
      // Meanwhile the last subscriber left, or a new one connected.
      if (listeners.size === 0 || socket || timer) return;
      // Signed out: the sign-in form replaces the app (its subscribers leave); no reconnect storm.
      if (next === 'signed_out') return signalSignedOut();
      timer = setTimeout(connect, delay);
      delay = Math.min(delay * 2, 10_000);
    });
  };
}

export function subscribeEvents(listener: Listener): () => void {
  listeners.add(listener);
  if (socket?.readyState === WebSocket.OPEN) listener.onOpen();
  else if (!socket && !timer) connect();
  return () => {
    listeners.delete(listener);
    if (listeners.size > 0) return;
    clearTimeout(timer);
    clearInterval(heartbeat);
    timer = undefined;
    const ws = socket;
    socket = undefined;
    ws?.close();
  };
}
