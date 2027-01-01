/**
 * The turns of one run, from the log its agent keeps in the runner's home. Claude Code and OpenCode
 * name their log to core; a session of Codex or Antigravity is found by the run's worktree and time.
 * Null when there is none: Copilot and Aider log no tokens, and an agent on a model server of the
 * user's own keeps its log where core can't read it, except Claude Code and OpenCode.
 */
import path from 'node:path';
import { isLocalModel } from '@emberline/protocol';
import type { runs } from '../db/schema.js';
import {
  antigravityReader,
  antigravityTranscript,
  claudeReader,
  codexReader,
  codexSessions,
  jsonlIn,
  type LineReader,
  openCodeReader,
  readSmallJson,
  readOnLog,
  realHomeOf,
  recentFiles,
  type Turn,
  type TurnLogs,
} from './claude-usage.js';
import { homeOf, sessionLog, signInFor } from '../sign-ins.js';

export type RunLogRow = Pick<
  typeof runs.$inferSelect,
  'agent' | 'model' | 'worktreePath' | 'transcriptPath' | 'createdAt' | 'endedAt'
>;

/** Clocks of the log and of core's rows are the same; their writes are not at the same moment. */
const SLACK_MS = 10_000;
const LAST_CONVERSATIONS = path.join('.gemini', 'antigravity-cli', 'cache', 'last_conversations.json');
const LAST_CONVERSATIONS_MAX = 4 * 1024 * 1024;
const CONVERSATION_ID = /^[0-9a-f-]{36}$/i;

async function turnsOf(
  logs: TurnLogs,
  realHome: string,
  rels: string[],
  reader: () => LineReader,
): Promise<Turn[]> {
  const byKey = new Map<string, Turn>();
  for (const file of await recentFiles(realHome, rels, 0)) {
    const read = await readOnLog(logs, `${realHome}\0${file.rel}`, realHome, file, reader);
    for (const turn of read?.log.all() ?? []) byKey.set(turn.key, turn);
  }
  return [...byKey.values()];
}

/** Codex's reader, for a session only that began in the run's worktree while it ran. */
export function ownCodexReader(cwd: string, within: (ts: number) => boolean): LineReader {
  const read = codexReader();
  let own = false;
  return (line, file, i) => {
    if (i === 0) {
      try {
        const { payload, timestamp } = JSON.parse(line) as {
          payload?: { cwd?: unknown; timestamp?: unknown };
          timestamp?: unknown;
        };
        own = payload?.cwd === cwd && within(Date.parse(String(payload.timestamp ?? timestamp)));
      } catch {
        own = false;
      }
    }
    return own ? read(line, file, i) : null;
  };
}

/** The time the run's own log lines carry. */
export function runClock(run: Pick<RunLogRow, 'createdAt' | 'endedAt'>, now: number) {
  const from = run.createdAt.getTime() - SLACK_MS;
  const to = (run.endedAt?.getTime() ?? now) + SLACK_MS;
  return { from, within: (ts: number) => ts >= from && ts <= to };
}

/** The home that holds the logs of the run's agent, and in it the log the run named. */
export async function logPlace(
  homeDir: string,
  run: Pick<RunLogRow, 'agent' | 'transcriptPath'>,
): Promise<{ realHome: string; rel: string | null } | null> {
  const { agent } = run;
  // Only Claude Code and OpenCode name their log.
  const transcriptPath = agent === 'claude' || agent === 'opencode' ? run.transcriptPath : null;
  const named = transcriptPath && sessionLog(transcriptPath, path.join(homeDir, '.claude/projects'));
  const keeper = transcriptPath ? undefined : signInFor(agent);
  const home = named ? path.resolve(named.root, '../..') : keeper ? homeOf(keeper, homeDir) : homeDir;
  const realHome = await realHomeOf(home);
  if (realHome === null) return null;
  const rel = transcriptPath ? path.relative(home, named ? named.file : transcriptPath) : null;
  return { realHome, rel: rel?.startsWith('..') ? null : rel };
}

/** `logs`: of the same run from an earlier call, to read only what they grew by. */
export async function runTurns(
  homeDir: string,
  run: RunLogRow,
  now = Date.now(),
  logs: TurnLogs = new Map(),
): Promise<Turn[] | null> {
  const place = await logPlace(homeDir, run);
  if (!place) return null;
  const { realHome, rel } = place;
  const { from, within } = runClock(run, now);

  let turns: Turn[] = [];
  if (run.agent === 'claude' || run.agent === 'opencode') {
    if (!rel) return null;
    const subagents = path.join(rel.replace(/\.jsonl$/, ''), 'subagents');
    turns =
      run.agent === 'opencode'
        ? await turnsOf(logs, realHome, [rel], openCodeReader)
        : await turnsOf(logs, realHome, [rel, ...(await jsonlIn(realHome, subagents))], claudeReader);
  } else if (isLocalModel(run.model)) {
    return null;
  } else if (run.agent === 'codex') {
    const files = await recentFiles(realHome, await codexSessions(realHome, from), from);
    turns = await turnsOf(
      logs,
      realHome,
      files.map((f) => f.rel),
      () => ownCodexReader(run.worktreePath, within),
    );
  } else if (run.agent === 'antigravity') {
    const last = await readSmallJson(realHome, LAST_CONVERSATIONS, LAST_CONVERSATIONS_MAX);
    const id =
      typeof last === 'object' && last !== null
        ? (last as Record<string, unknown>)[run.worktreePath]
        : undefined;
    if (typeof id !== 'string' || !CONVERSATION_ID.test(id)) return null;
    // Another run in the same worktree may have continued the conversation.
    turns = (await turnsOf(logs, realHome, [antigravityTranscript(id)], antigravityReader)).filter((turn) =>
      within(turn.ts),
    );
  }
  return turns.length > 0 ? turns : null;
}
