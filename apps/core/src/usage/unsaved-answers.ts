/**
 * The tokens of answers no agent keeps a log of: Emberline asks Claude and Codex for an analysis, a
 * review or a chat answer without saving a session, so the counts by {@link claudeUsageTelemetry}
 * would miss them. Antigravity and OpenCode keep their own logs of these.
 */
import { gte, lt } from 'drizzle-orm';
import type { Db } from '../db/index.js';
import { unsavedAnswers } from '../db/schema.js';
import type { Tokens, Turn } from './claude-usage.js';

/** The agents that leave no log of such an answer. */
export type UnloggedAgent = 'claude' | 'codex';

const KEPT_MS = 8 * 24 * 60 * 60_000;

let keep: ((agent: UnloggedAgent, tokens: Tokens) => void) | null = null;

/** Keeps the counts in `db` from now on; the function it returns ends that. */
export function keepAnswerTokens(db: Db): () => void {
  const mine = (agent: UnloggedAgent, tokens: Tokens): void => {
    const at = new Date();
    try {
      db.delete(unsavedAnswers)
        .where(lt(unsavedAnswers.at, new Date(at.getTime() - KEPT_MS)))
        .run();
      db.insert(unsavedAnswers)
        .values({ agent, at, ...tokens })
        .run();
    } catch {
      // A count is never worth losing the answer for.
    }
  };
  keep = mine;
  return () => {
    if (keep === mine) keep = null;
  };
}

/** Counts an answer an agent just gave, whether or not it was of use. */
export function noteAnswerTokens(agent: UnloggedAgent, tokens: Tokens): void {
  if (tokens.input + tokens.output + tokens.cacheRead + tokens.cacheCreation > 0) keep?.(agent, tokens);
}

/** The answers since `since` as turns; how long the model itself took is not known. */
export function unsavedTurns(db: Db, since: number): Record<UnloggedAgent, Turn[]> {
  const turns: Record<UnloggedAgent, Turn[]> = { claude: [], codex: [] };
  const rows = db
    .select()
    .from(unsavedAnswers)
    .where(gte(unsavedAnswers.at, new Date(since)))
    .all();
  for (const { id, agent, at, input, output, cacheRead, cacheCreation } of rows)
    turns[agent].push({
      key: `unsaved:${id}`,
      ts: at.getTime(),
      tokens: { input, output, cacheRead, cacheCreation },
      ms: null,
      model: null,
    });
  return turns;
}
