/** API contracts: Claude usage telemetry (5h / 7d windows from the CLI's status line + token counts). */
import { z } from 'zod';

/** The key in `providerTokens` of models on the user's own servers, whichever agent used them. */
export const LOCAL_MODELS_USAGE = 'local';

export const ClaudeTokenBucket = z.object({
  inputTokens: z.number().int().nonnegative(),
  outputTokens: z.number().int().nonnegative(),
  cacheReadTokens: z.number().int().nonnegative(),
  cacheCreationTokens: z.number().int().nonnegative(),
  totalTokens: z.number().int().nonnegative(),
  turnCount: z.number().int().nonnegative(),
});
export type ClaudeTokenBucket = z.infer<typeof ClaudeTokenBucket>;

export const ClaudeUsageWindow = z.object({
  utilizationPercent: z.number().min(0).max(100),
  resetsAt: z.string().nullable(),
  severity: z.string().default('normal'),
});
export type ClaudeUsageWindow = z.infer<typeof ClaudeUsageWindow>;

export const CodexLimits = z.object({
  fiveHour: ClaudeUsageWindow.nullable(),
  sevenDay: ClaudeUsageWindow.nullable(),
  updatedAt: z.string(),
});
export type CodexLimits = z.infer<typeof CodexLimits>;

export const ProviderTokenTelemetry = z.object({
  hourlyTokens: ClaudeTokenBucket,
  dailyTokens: ClaudeTokenBucket,
  weeklyTokens: ClaudeTokenBucket,
  /** Tokens on each of the last 7 local days (core's time zone, YYYY-MM-DD), the oldest first. */
  days: z.array(z.object({ date: z.string(), totalTokens: z.number().int().nonnegative() })).optional(),
  /**
   * Tokens written per second of the model's own time in the last 24 hours, its wait for the first
   * word included; null when the agent's log does not say how long the model took.
   */
  tokensPerSecond: z.number().nonnegative().nullable().optional(),
});
export type ProviderTokenTelemetry = z.infer<typeof ProviderTokenTelemetry>;

/** Antigravity's limits: each group of models shares a 5-hour and a weekly one; null where agy names none. */
export const AntigravityQuota = z.object({
  groups: z.array(
    z.object({
      name: z.string(),
      fiveHour: ClaudeUsageWindow.nullable(),
      sevenDay: ClaudeUsageWindow.nullable(),
    }),
  ),
  updatedAt: z.string(),
});
export type AntigravityQuota = z.infer<typeof AntigravityQuota>;

export const ClaudeUsageTelemetry = z.object({
  available: z.boolean(),
  authenticated: z.boolean(),
  subscriptionType: z.string().nullable(),
  rateLimitTier: z.string().nullable(),
  tokenExpiresAt: z.string().nullable(),
  fiveHour: ClaudeUsageWindow.nullable(),
  sevenDay: ClaudeUsageWindow.nullable(),
  extraUsage: z
    .object({
      enabled: z.boolean(),
      usedUsd: z.number(),
      limitUsd: z.number(),
      utilizationPercent: z.number(),
      disabledReason: z.string().nullable(),
    })
    .nullable(),
  hourlyTokens: ClaudeTokenBucket,
  dailyTokens: ClaudeTokenBucket,
  weeklyTokens: ClaudeTokenBucket,
  providerTokens: z.record(z.string(), ProviderTokenTelemetry).optional(),
  /** Null while Antigravity is off, signed out, or its agy cannot say (before 1.5.22). */
  antigravityQuota: AntigravityQuota.nullable().optional(),
  /** As Codex's newest session of the last 7 days reported them; null when none did. */
  codexLimits: CodexLimits.nullable().optional(),
  /** When Claude Code last reported fiveHour/sevenDay/extraUsage to its status line; null before any report. */
  limitsUpdatedAt: z.string().nullable().optional(),
  updatedAt: z.string(),
});
export type ClaudeUsageTelemetry = z.infer<typeof ClaudeUsageTelemetry>;

/** Who a run's tokens are billed by: a plan the CLI is signed in to, a key or credits, or nobody. */
export const RunBilling = z.enum(['sign_in', 'api_key', 'credits', 'own_server']);
export type RunBilling = z.infer<typeof RunBilling>;

/** What a task's runs used together, those that were cleaned up included. */
export const TicketUsage = z.object({
  /** Runs the token counts are of. */
  runs: z.number().int().nonnegative(),
  /** Input, output, and what was read from and written to the cache. */
  totalTokens: z.number().int().nonnegative(),
  cacheReadTokens: z.number().int().nonnegative(),
  outputTokens: z.number().int().nonnegative(),
  /** Runs without counts, by agent. */
  uncounted: z.array(z.object({ agent: z.string(), runs: z.number().int().positive() })),
  billing: z.array(RunBilling),
  /** Estimated from list prices, for the runs on an API key whose models have one; null when none has. */
  costUsd: z.number().nonnegative().nullable(),
  /** Some run was billed per token at a price that is not known. */
  unpriced: z.boolean(),
  /** The project's token limit per task; null without one. */
  tokenLimit: z.number().int().positive().nullable(),
});
export type TicketUsage = z.infer<typeof TicketUsage>;
