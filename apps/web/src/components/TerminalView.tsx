import type { TerminalClientMessage, TerminalServerMessage } from '@emberline/protocol';
import { FitAddon } from '@xterm/addon-fit';
import { WebLinksAddon } from '@xterm/addon-web-links';
import { Terminal } from '@xterm/xterm';
import '@xterm/xterm/css/xterm.css';
import { useEffect, useId, useRef, useState } from 'react';
import { afterSocketClose, signalSignedOut } from '../liveAuth';
import { sessionProtocols } from '../sessionKey';
import { terminalReader } from '../terminalReader';
import { TerminalKeys } from './TerminalKeys';
import { t } from '../i18n';

type ConnectionState = 'connecting' | 'live' | 'reconnecting' | 'exited';

const THEME = {
  background: '#0e0d0c',
  foreground: '#e5e9f0',
  cursor: '#f97316',
  cursorAccent: '#0e0d0c',
  selectionBackground: '#f9731638',
  black: '#1a1917',
  red: '#f87171',
  green: '#4ade80',
  yellow: '#facc15',
  blue: '#60a5fa',
  magenta: '#c084fc',
  cyan: '#22d3ee',
  white: '#d8dee9',
  brightBlack: '#4b5563',
  brightRed: '#fca5a5',
  brightGreen: '#86efac',
  brightYellow: '#fde047',
  brightBlue: '#93c5fd',
  brightMagenta: '#d8b4fe',
  brightCyan: '#67e8f9',
  brightWhite: '#f8fafc',
};

interface Props {
  terminalId: string;
  compact?: boolean;
  autoFocus?: boolean;
  /**
   * An agent's session, only looked at: it keeps its own size, whatever this window's is, because a new
   * size makes the agent draw its screen again. The text gets smaller to fit instead.
   */
  watch?: boolean;
}

const FONT_FAMILY = '"Geist Mono Variable", ui-monospace, monospace';
const FONT_SIZE = 13;
const MIN_FONT_SIZE = 9;

/** The text size at which `cols` columns fit where `fitting` do at `current`: never so small that it can't be read. */
export const watchFontSize = (current: number, fitting: number, cols: number): number =>
  Math.min(FONT_SIZE, Math.max(MIN_FONT_SIZE, Math.floor(((current * fitting) / cols) * 2) / 2));

/**
 * Live terminal bound to `/api/terminals/:id/ws`. Reconnects with backoff and restores the
 * screen from the server snapshot, so reloading the page or losing Wi-Fi never loses context.
 */
export function TerminalView({ terminalId, compact = false, autoFocus = true, watch = false }: Props) {
  const containerRef = useRef<HTMLDivElement>(null);
  const sendInputRef = useRef<(data: string) => void>(() => {});
  const pasteRef = useRef<(text: string) => void>(() => {});
  const wayOutRef = useRef<HTMLParagraphElement>(null);
  const wayOutId = useId();
  const fitWindowRef = useRef<() => void>(() => {});
  const [state, setState] = useState<ConnectionState>('connecting');
  const [size, setSize] = useState<{ cols: number; rows: number }>();

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    const term = new Terminal({
      fontFamily: FONT_FAMILY,
      fontSize: FONT_SIZE,
      cursorBlink: true,
      scrollback: 5000,
      theme: THEME,
      screenReaderMode: terminalReader(),
    });
    const fit = new FitAddon();
    term.loadAddon(fit);
    term.loadAddon(new WebLinksAddon());
    term.open(container);
    // Tab goes to the program, so the keyboard needs another way out.
    term.attachCustomKeyEventHandler((e) => {
      if (e.key !== 'Enter' || !e.ctrlKey || !e.shiftKey) return true;
      e.preventDefault();
      if (e.type === 'keydown') wayOutRef.current?.focus();
      return false;
    });

    let ws: WebSocket | undefined;
    let disposed = false;
    let exited = false;
    let attempt = 0;
    // A 1013 close means the browser was too slow; keep backing off instead of snapping back to a fast retry.
    let overflowAt = 0;
    /** Whether the session's screen came, and what was typed before that. */
    let shown = false;
    let early = '';
    let retryTimer: ReturnType<typeof setTimeout> | undefined;

    const send = (message: TerminalClientMessage) => {
      if (ws?.readyState === WebSocket.OPEN) ws.send(JSON.stringify(message));
    };
    // While a size from the session is taken over, it is not sent back.
    let taking = false;
    const takeSize = (cols: number, rows: number) => {
      taking = true;
      term.resize(cols, rows);
      taking = false;
      setSize({ cols, rows });
    };
    const safeFit = () => {
      try {
        if (watch) {
          const fitting = fit.proposeDimensions();
          if (fitting)
            term.options.fontSize = watchFontSize(
              term.options.fontSize ?? FONT_SIZE,
              fitting.cols,
              term.cols,
            );
        } else fit.fit();
      } catch {
        // Container not laid out yet.
      }
    };

    const connect = () => {
      const proto = location.protocol === 'https:' ? 'wss' : 'ws';
      ws = new WebSocket(
        `${proto}://${location.host}/api/terminals/${encodeURIComponent(terminalId)}/ws`,
        sessionProtocols(),
      );
      let opened = false;
      ws.onopen = () => {
        opened = true;
      };
      ws.onmessage = (event) => {
        const message = JSON.parse(String(event.data)) as TerminalServerMessage;
        switch (message.type) {
          case 'snapshot':
            if (Date.now() - overflowAt > 10_000) attempt = 0;
            term.reset();
            // Replay at the session's size; a shell is then fitted to this window (a resize upstream).
            takeSize(message.cols, message.rows);
            term.write(message.data, () => {
              safeFit();
              if (!watch) send({ type: 'resize', cols: term.cols, rows: term.rows });
            });
            if (message.status === 'exited') {
              exited = true;
              setState('exited');
            } else {
              setState('live');
              if (early) send({ type: 'input', data: early });
            }
            shown = true;
            early = '';
            break;
          case 'resized':
            takeSize(message.cols, message.rows);
            if (watch) safeFit();
            break;
          case 'output':
            term.write(message.data);
            break;
          case 'exit':
            exited = true;
            term.write(
              message.exitCode !== null
                ? t('\r\n\u001b[2m[process exited with code {exitCode}]\u001b[0m\r\n', {
                    exitCode: message.exitCode,
                  })
                : t('\r\n\u001b[2m[process exited]\u001b[0m\r\n'),
            );
            setState('exited');
            break;
          case 'error':
            exited = true;
            if (/no such session/i.test(message.message)) {
              term.write(t('\r\n\u001b[2m[this terminal is closed]\u001b[0m\r\n'));
            } else {
              term.write(`\r\n\x1b[31m${message.message}\x1b[0m\r\n`);
            }
            setState('exited');
            break;
        }
      };
      ws.onclose = (close) => {
        if (close.code === 1013) overflowAt = Date.now();
        if (disposed || exited) return;
        setState('reconnecting');
        void afterSocketClose(opened).then((next) => {
          if (disposed) return;
          // Signed out: the sign-in form replaces the app; no reconnect storm.
          if (next === 'signed_out') return signalSignedOut();
          retryTimer = setTimeout(connect, Math.min(500 * 2 ** attempt++, 5_000));
        });
      };
    };

    const type = (data: string) => {
      // Before the first connection it waits for that; later it could come long after, to another screen.
      if (!shown && !exited) early += data;
      else send({ type: 'input', data });
    };
    const dataSub = term.onData(type);
    const resizeSub = term.onResize(({ cols, rows }) => {
      if (!taking) send({ type: 'resize', cols, rows });
    });
    const observer = new ResizeObserver(() => safeFit());
    observer.observe(container);
    sendInputRef.current = (data) => {
      type(data);
      term.focus();
    };

    // As a paste, so a program that tells the two apart does not take a line break in it for Enter.
    pasteRef.current = (text) => {
      term.paste(text);
      term.focus();
    };

    // Only when a person asks for it.
    fitWindowRef.current = () => {
      term.options.fontSize = FONT_SIZE;
      fit.fit();
      setSize({ cols: term.cols, rows: term.rows });
    };

    // xterm measures its letters when it opens, which can be before the font is there, and keeps that size:
    // the next fit then gives it more lines than there is room for. A changed option measures again.
    void document.fonts?.load(`${FONT_SIZE}px ${FONT_FAMILY}`).then(() => {
      if (disposed) return;
      term.options.fontFamily = 'monospace';
      term.options.fontFamily = FONT_FAMILY;
      safeFit();
    });

    safeFit();
    connect();
    if (autoFocus) term.focus();

    return () => {
      disposed = true;
      clearTimeout(retryTimer);
      observer.disconnect();
      dataSub.dispose();
      resizeSub.dispose();
      ws?.close();
      // xterm measures itself once in a timer it sets while it opens and never clears: leaving the page
      // before that timer ran would make it read a renderer that is gone.
      setTimeout(() => term.dispose());
    };
  }, [terminalId, compact, autoFocus, watch]);

  return (
    <div
      className={`term-shell${compact ? ' term-shell-compact' : ''}${watch ? ' term-shell-watch' : ''}`}
      data-state={state}
    >
      {state === 'reconnecting' && (
        <p className="term-lost" role="status">
          {t('Connection lost. Trying again… What you type now is not sent.')}
        </p>
      )}
      {state === 'connecting' && (
        <p className="term-lost term-connecting" role="status">
          {t('Connecting…')}
        </p>
      )}
      <div
        className="term-container"
        ref={containerRef}
        role="group"
        aria-label={t('Terminal')}
        aria-describedby={wayOutId}
      />
      <p
        id={wayOutId}
        ref={wayOutRef}
        tabIndex={-1}
        className={compact ? 'sr-only' : 'term-way-out wide-only'}
      >
        {t('Tab goes to the program. Ctrl+Shift+Enter leaves the terminal.')}
      </p>
      {watch && !compact && state === 'live' && size && (
        <div className="term-size">
          <span>{t('{cols} columns, {rows} lines', { cols: size.cols, rows: size.rows })}</span>
          <button type="button" className="btn btn-sm" onClick={() => fitWindowRef.current()}>
            {t('Fit to this window')}
          </button>
        </div>
      )}
      <TerminalKeys onKey={(seq) => sendInputRef.current(seq)} onPaste={(text) => pasteRef.current(text)} />
    </div>
  );
}
