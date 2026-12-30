/**
 * The cost of answers without a run: Emberline asks an agent for an analysis, a review or a chat
 * answer. Told where such an answer comes in, and counted by {@link CostService} (costs.ts).
 */
import type { AgentId, RunBilling } from '@emberline/protocol';
import type { Tokens } from './claude-usage.js';
import { listCost } from './prices.js';

type Listener = (agent: AgentId, billing: RunBilling, usd: number | null) => void;

let tell: Listener | null = null;

/** Hears of each answer from now on; the function it returns ends that. */
export function onAnswerCost(listener: Listener): () => void {
  tell = listener;
  return () => {
    if (tell === listener) tell = null;
  };
}

/**
 * Counts an answer an agent just gave, whether or not it was of use. `env`: what the agent was given;
 * a key is in it only when that key pays. `usd`: what the agent itself says it cost at list prices.
 */
export function noteAnswerCost(
  agent: AgentId,
  env: Readonly<Record<string, string>>,
  used: { tokens: Tokens | null; model?: string | null; usd?: number | null },
): void {
  const billing: RunBilling = Object.keys(env).some((name) => name.endsWith('_API_KEY'))
    ? 'api_key'
    : 'sign_in';
  const usd = used.usd ?? (used.tokens && used.model ? listCost(used.model, used.tokens, Date.now()) : null);
  tell?.(agent, billing, usd);
}
