/**
 * API contracts: the token limit per task (`/api/projects/:id/token-limit`). A task whose agent passes
 * it is paused, and a person decides whether it goes on.
 */
import { z } from 'zod';

export const TOKEN_LIMIT_MIN = 100_000;
export const TOKEN_LIMIT_MAX = 10_000_000_000;

export const TokenLimitSettings = z
  .object({
    /** All tokens of a task's runs, the ones read from the cache included; null for no limit. */
    tokens: z.number().int().min(TOKEN_LIMIT_MIN).max(TOKEN_LIMIT_MAX).nullable(),
  })
  .strict();
export type TokenLimitSettings = z.infer<typeof TokenLimitSettings>;

/** What a pause at the limit tells: carried as the `detail` of the run's attention and status. */
export interface TokenLimitPause {
  usedTokens: number;
  limitTokens: number;
}

export const tokenLimitDetail = ({ usedTokens, limitTokens }: TokenLimitPause): string =>
  `${usedTokens}/${limitTokens}`;

export function parseTokenLimitDetail(detail: string | null): TokenLimitPause | null {
  const match = /^(\d+)\/(\d+)$/.exec(detail ?? '');
  return match ? { usedTokens: Number(match[1]), limitTokens: Number(match[2]) } : null;
}
