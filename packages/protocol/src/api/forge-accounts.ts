import { z } from 'zod';
import { ForgeProvider } from './forge.js';

/** What each provider's token needs, in one sentence (Settings form hint and the account list). */
export const FORGE_SCOPE_HINTS: Record<ForgeProvider, string> = {
  github:
    'Classic token: repo. Fine-grained token: Contents, Pull requests and Issues read/write, and Administration write to create repositories. Actions and Commit statuses read to see failed checks.',
  gitlab: 'Scope: api.',
  gitea: 'Scopes: write:repository, write:issue, and write:user to create repositories under your user.',
  azure:
    'Personal access token with Code: read, write & manage, and Build: read to see the state of builds. Enter the address up to the collection, such as https://tfs.example.com/tfs/DefaultCollection.',
};
/** The server field's starting value per provider (a server of one's own has no default). */
export const FORGE_DEFAULT_SERVER_URL: Record<ForgeProvider, string> = {
  github: 'https://github.com',
  gitlab: 'https://gitlab.com',
  gitea: '',
  azure: '',
};

export const ForgeAccount = z.object({
  id: z.string(),
  provider: ForgeProvider,
  /** Web origin, optionally with a sub-path: `https://github.com`, `https://example.com/gitea`. */
  serverUrl: z.string(),
  apiUrl: z.string(),
  /** Filled by a successful create or check; null until then (a migrated account). */
  username: z.string().nullable(),
  tokenConfigured: z.boolean(),
  scopesHint: z.string(),
  /** `environment`: from EMBERLINE_FORGE_TOKEN, read-only here. */
  source: z.enum(['settings', 'environment']),
});
export type ForgeAccount = z.infer<typeof ForgeAccount>;

export const ForgeAccountsResponse = z.object({
  accounts: z.array(ForgeAccount),
  /** An earlier global token could not be matched to one server; add it again as an account. */
  legacyTokenUnmatched: z.boolean(),
});
export type ForgeAccountsResponse = z.infer<typeof ForgeAccountsResponse>;

export const CreateForgeAccountBody = z.object({
  provider: ForgeProvider,
  serverUrl: z.string().trim().min(1).max(500),
  token: z.string().trim().min(1).max(500),
  /** The person confirmed sending the token over plain http:// to this server. */
  allowHttp: z.boolean().default(false),
});
export type CreateForgeAccountBody = z.input<typeof CreateForgeAccountBody>;

/** Only the token can change (blank keeps it); a new server or provider is a new account. */
export const UpdateForgeAccountBody = z.object({ token: z.string().trim().max(500).optional() });
export type UpdateForgeAccountBody = z.input<typeof UpdateForgeAccountBody>;

export const ForgeOwner = z.object({
  /** GitHub/Gitea login or organisation name; GitLab user name or group full path; Azure DevOps project. */
  id: z.string(),
  name: z.string(),
  kind: z.enum(['user', 'organization']),
});
export type ForgeOwner = z.infer<typeof ForgeOwner>;
export const ForgeOwnersResponse = z.object({ owners: z.array(ForgeOwner) });
export type ForgeOwnersResponse = z.infer<typeof ForgeOwnersResponse>;
