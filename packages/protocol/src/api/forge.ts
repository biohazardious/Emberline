/** API contracts: forge integration (GitHub / GitLab / Gitea / Azure DevOps PR & MR). */
import { z } from 'zod';
import { GitBranchName } from './common.js';

/** `azure`: Azure DevOps, on a server of one's own (Team Foundation Server) or in the cloud. */
export const ForgeProvider = z.enum(['github', 'gitlab', 'gitea', 'azure']);
export type ForgeProvider = z.infer<typeof ForgeProvider>;

export const ForgeProviderPreference = z.enum(['auto', 'github', 'gitlab', 'gitea', 'azure']);
export type ForgeProviderPreference = z.infer<typeof ForgeProviderPreference>;

export const ForgeCiStatus = z.enum(['pending', 'success', 'failure', 'unknown']);
export type ForgeCiStatus = z.infer<typeof ForgeCiStatus>;

export const ForgePullRequest = z.object({
  provider: ForgeProvider,
  number: z.number().int(),
  title: z.string(),
  url: z.string(),
  state: z.enum(['open', 'closed', 'merged']),
  draft: z.boolean(),
  headBranch: z.string(),
  baseBranch: z.string(),
  ciStatus: ForgeCiStatus,
});
export type ForgePullRequest = z.infer<typeof ForgePullRequest>;

export const RunForgeStatus = z.object({
  provider: ForgeProvider.nullable(),
  repoPath: z.string().nullable(),
  repoWebUrl: z.string().nullable(),
  branch: z.string().nullable(),
  baseBranch: z.string(),
  compareUrl: z.string().nullable(),
  tokenConfigured: z.boolean(),
  pullRequest: ForgePullRequest.nullable(),
});
export type RunForgeStatus = z.infer<typeof RunForgeStatus>;

export const CreatePullRequestBody = z.object({
  title: z.string().trim().min(1).max(300).optional(),
  body: z.string().max(30_000).optional(),
  baseBranch: GitBranchName.optional(),
  draft: z.boolean().default(false),
  /** Push the run branch to `origin` before creating the PR/MR. */
  pushFirst: z.boolean().default(true),
});
export type CreatePullRequestBody = z.infer<typeof CreatePullRequestBody>;
