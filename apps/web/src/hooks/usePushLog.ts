import type { PushLog } from '@emberline/protocol';
import { useEffect, useRef, useState } from 'react';
import { api, UnreachableError } from '../api';
import { tServer } from '../i18n';
import { useApi } from './useApi';

/** How long a push that ended is still shown, for a page that was loaded again meanwhile. */
const SHOWN_MS = { running: Infinity, done: 2 * 60_000, failed: 10 * 60_000 };

/** The output closed last, which stays closed on the next page too. */
let closedLast: string | null = null;

const STARTING: PushLog = {
  id: '',
  state: 'running',
  branch: null,
  commit: null,
  reason: null,
  startedAt: '',
  endedAt: null,
  lines: [],
};

/** What to show of the last push: nothing of one that ended long ago, was closed, or came before the one just asked for. */
export function shownPushLog(
  log: PushLog | null,
  {
    asked,
    before,
    closed,
    now,
  }: { asked: boolean; before: string | null; closed: string | null; now: number },
): PushLog | null {
  if (asked && (log === null || log.id === before)) return STARTING;
  if (!log || log.id === closed) return null;
  return log.endedAt !== null && now - Date.parse(log.endedAt) > SHOWN_MS[log.state] ? null : log;
}

/** Whether the output already tells this error, which can name the push as well. */
export const saysWhy = (log: PushLog | null, error: string | undefined): boolean =>
  log?.state === 'failed' &&
  log.reason !== null &&
  [log.reason, `Push failed: ${log.reason}`].some((text) => tServer(text) === error);

/** A proxy gave up on the request of a long push: how the push itself ends, or `error` when none began. */
async function endOf(projectId: string, before: string | null, error: unknown): Promise<void> {
  for (;;) {
    const { log } = await api<{ log: PushLog | null }>(`/api/projects/${projectId}/repository/push-log`);
    if (!log || log.id === before) throw error;
    if (log.state === 'done') return;
    if (log.state === 'failed') throw new Error(tServer(log.reason ?? ''));
    await new Promise((resolve) => setTimeout(resolve, 2_000));
  }
}

/** A project's push as it runs, whoever started it: it is still told after the page was loaded again. */
export function usePushLog(projectId: string, onEnd: () => void) {
  const [before, setBefore] = useState<string | null>(null);
  const [asked, setAsked] = useState(false);
  const [closed, setClosed] = useState(closedLast);
  const { data, refresh } = useApi<{ log: PushLog | null }>(
    `/api/projects/${projectId}/repository/push-log`,
    (now) => (asked || now?.log?.state === 'running' ? 600 : false),
  );
  const last = data?.log ?? null;
  const log = shownPushLog(last, { asked, before, closed, now: Date.now() });

  const running = last?.state === 'running';
  const wasRunning = useRef(false);
  const ended = useRef(onEnd);
  ended.current = onEnd;
  useEffect(() => {
    if (wasRunning.current && !running) ended.current();
    wasRunning.current = running;
  }, [running]);

  return {
    log,
    running: asked || running,
    close: () => {
      closedLast = last?.id ?? null;
      setClosed(closedLast);
    },
    /** Sends the push and shows it from its first moment. */
    watch: async <T>(send: () => Promise<T>): Promise<T | void> => {
      setBefore(last?.id ?? null);
      setAsked(true);
      try {
        return await send().catch((error: unknown) => {
          if (error instanceof UnreachableError) return endOf(projectId, last?.id ?? null, error);
          throw error;
        });
      } finally {
        await refresh();
        setAsked(false);
      }
    },
  };
}
