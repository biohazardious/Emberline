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
  type TurnLog,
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

/** Where the turns of a run are logged. */
interface Source {
  realHome: string;
  rels: string[];
  reader: () => LineReader;
  /** Absent: every turn in the logs is the run's. */
  counts?: (turn: Turn) => boolean;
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

/** A figure that is kept up to date with the turns of a run, instead of counted anew from all of them. */
export interface TurnFigure {
  add(turn: Turn): void;
  /** Takes back what {@link add} counted: a later line of the log replaced the turn. */
  take(turn: Turn): void;
}

/**
 * The turns of one run, read on with each look. Figures asked for more than once grow by the new turns
 * only, however long the run is.
 */
export class RunTurns {
  private readonly logs: TurnLogs = new Map();
  /** The logs the turns come from: with another one in their place, everything is counted again. */
  private from = new Map<string, TurnLog>();
  private endedAt: number | null = null;
  private readonly turns = new Map<string, Turn>();
  private readonly figures = new Map<string, TurnFigure>();

  constructor(private readonly homeDir: string) {}

  /** False when there is no log, or no turn in it. */
  async read(run: RunLogRow, now = Date.now()): Promise<boolean> {
    const source = await this.source(run, now);
    if (!source) return false;
    const { realHome, rels, reader, counts = () => true } = source;
    const from = new Map<string, TurnLog>();
    const fresh: Turn[] = [];
    for (const file of await recentFiles(realHome, rels, 0)) {
      const id = `${realHome}\0${file.rel}`;
      const read = await readOnLog(this.logs, id, realHome, file, reader);
      if (!read) continue;
      from.set(id, read.log);
      fresh.push(...read.log.fresh());
    }
    const endedAt = run.endedAt?.getTime() ?? null;
    const same = endedAt === this.endedAt && [...this.from].every(([id, log]) => from.get(id) === log);
    this.from = from;
    this.endedAt = endedAt;
    if (!same) {
      this.turns.clear();
      this.figures.clear();
    }
    for (const turn of same ? fresh : [...from.values()].flatMap((log) => [...log.all()]))
      if (counts(turn)) this.put(turn);
    return this.turns.size > 0;
  }

  private put(turn: Turn): void {
    const before = this.turns.get(turn.key);
    this.turns.set(turn.key, turn);
    for (const figure of this.figures.values()) {
      if (before) figure.take(before);
      figure.add(turn);
    }
  }

  /** The figure known as `name`, of all turns read so far. */
  figure<T extends TurnFigure>(name: string, make: () => T): T {
    const known = this.figures.get(name) as T | undefined;
    if (known) return known;
    const figure = make();
    for (const turn of this.turns.values()) figure.add(turn);
    this.figures.set(name, figure);
    return figure;
  }

  private async source(run: RunLogRow, now: number): Promise<Source | null> {
    const place = await logPlace(this.homeDir, run);
    if (!place) return null;
    const { realHome, rel } = place;
    const { from, within } = runClock(run, now);

    if (run.agent === 'claude' || run.agent === 'opencode') {
      if (!rel) return null;
      if (run.agent === 'opencode') return { realHome, rels: [rel], reader: openCodeReader };
      const subagents = path.join(rel.replace(/\.jsonl$/, ''), 'subagents');
      return { realHome, rels: [rel, ...(await jsonlIn(realHome, subagents))], reader: claudeReader };
    }
    if (isLocalModel(run.model)) return null;
    if (run.agent === 'codex') {
      const files = await recentFiles(realHome, await codexSessions(realHome, from), from);
      return {
        realHome,
        rels: files.map((f) => f.rel),
        reader: () => ownCodexReader(run.worktreePath, within),
      };
    }
    if (run.agent !== 'antigravity') return null;
    const last = await readSmallJson(realHome, LAST_CONVERSATIONS, LAST_CONVERSATIONS_MAX);
    const id =
      typeof last === 'object' && last !== null
        ? (last as Record<string, unknown>)[run.worktreePath]
        : undefined;
    if (typeof id !== 'string' || !CONVERSATION_ID.test(id)) return null;
    return {
      realHome,
      rels: [antigravityTranscript(id)],
      reader: antigravityReader,
      // Another run in the same worktree may have continued the conversation.
      counts: (turn) => within(turn.ts),
    };
  }
}
