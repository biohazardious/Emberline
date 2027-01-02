/**
 * Azure DevOps: the server a company runs itself (Team Foundation Server until 2018) and the cloud
 * service. A repository's address is `<server>/<collection>/<project>/_git/<repository>`, the project
 * left out when it has the repository's name; its API lies under `_apis` beside `_git`.
 */
import type { ForgeCiStatus, ForgePullRequest } from '@emberline/protocol';
import { HttpError } from '../errors.js';
import { redactGitText } from '../git-gateway/gateway.js';
import { type FetchLike, type ForgeTarget, authHeaders, forgeFetch, readJson } from './issues.js';

/**
 * The API versions asked for, in turn: the first one drafts exist in, then one that Team Foundation
 * Server 2017 and 2018 know too. Newer servers keep answering older versions.
 */
export const API_VERSIONS = ['5.0', '3.0'] as const;
/** The longest description a pull request takes. */
const DESCRIPTION_MAX = 4000;

type Json = Record<string, unknown>;
const text = (value: unknown): string | null => (typeof value === 'string' && value ? value : null);
const record = (value: unknown): Json => (value && typeof value === 'object' ? (value as Json) : {});

/** Whether a remote's path is one of Azure DevOps (`…/_git/<repository>`). */
export const isAzurePath = (path: string): boolean => /(?:^|\/)_git\/[^/]+$/i.test(path);

/** Whether a server refused a request because it does not know the version asked for. */
export async function tooOldFor(res: Response): Promise<boolean> {
  if (res.status !== 400) return false;
  const body = await res
    .clone()
    .text()
    .catch(() => '');
  return /VssVersionOutOfRange|out of range for this server/i.test(body);
}

/** One request under `_apis`, asked again with an older version when the server is too old for the first. */
export async function azureFetch(
  fetch: FetchLike,
  url: string,
  token: string,
  init: { method?: string; body?: Json | Json[]; contentType?: string } = {},
): Promise<Response> {
  for (const [i, version] of API_VERSIONS.entries()) {
    const res = await forgeFetch(fetch, `${url}${url.includes('?') ? '&' : '?'}api-version=${version}`, {
      method: init.method ?? 'GET',
      headers: {
        ...authHeaders('azure', token),
        ...(init.body ? { 'Content-Type': init.contentType ?? 'application/json' } : {}),
      },
      ...(init.body ? { body: JSON.stringify(init.body) } : {}),
    });
    if (i === API_VERSIONS.length - 1 || !(await tooOldFor(res))) return res;
  }
  throw new Error('unreachable');
}

/**
 * The signed-in user of `_apis/connectionData`; `anonymous` when the server let the call through
 * without taking the token, null when the answer is not one of Azure DevOps.
 */
export function azureUser(data: unknown): string | 'anonymous' | null {
  const user = record(record(data).authenticatedUser);
  const account = text(record(record(user.properties).Account).$value);
  const name = text(user.providerDisplayName) ?? text(user.customDisplayName) ?? account;
  if (!name) return null;
  return name === 'Anonymous' || account === 'Anonymous' ? 'anonymous' : (account ?? name);
}

/** A server's error answer as a person may read it. */
export async function azureRefusal(res: Response, { remote, token }: ForgeTarget): Promise<HttpError> {
  const raw = await res.text().catch(() => '');
  let message = raw;
  try {
    message = text(record(JSON.parse(raw)).message) ?? raw;
  } catch {
    // A proxy's or the web server's own page.
    if (/^\s*</.test(raw)) message = '';
  }
  const credential = { serverUrl: remote.apiBaseUrl, username: '', token };
  const detail = redactGitText(message, { credential }).slice(0, 300);
  return new HttpError(
    res.status === 401 || res.status === 403 ? 502 : res.status,
    'forge_error',
    detail
      ? `Azure DevOps refused the request (${res.status}): ${detail}`
      : `Azure DevOps refused the request (${res.status})`,
  );
}

/** The repository's address in the API: with its project, or with the project of the same name. */
export async function repositoryApi(
  fetch: FetchLike,
  target: ForgeTarget,
): Promise<{ project: string; api: string }> {
  const { remote, token } = target;
  const [, base = '', name = ''] = /^(.*)\/_git\/([^/]+)$/i.exec(remote.repoWebUrl) ?? [];
  let failed: Response | null = null;
  // Without a project in the address, `base` is the collection: asked there first, it knows no such name.
  for (const project of [base, `${base}/${name}`]) {
    const api = `${project}/_apis/git/repositories/${name}`;
    const res = await azureFetch(fetch, api, token);
    if (res.ok && text(record(await readJson(res).catch(() => null)).id)) return { project, api };
    if (!res.ok && ![400, 404].includes(res.status)) throw await azureRefusal(res, target);
    failed ??= res;
  }
  throw await azureRefusal(failed!, target);
}

const stateOf = (status: unknown): ForgePullRequest['state'] =>
  status === 'completed' ? 'merged' : status === 'abandoned' ? 'closed' : 'open';

export async function createAzurePullRequest(
  fetch: FetchLike,
  target: ForgeTarget,
  input: { title: string; body: string; headBranch: string; baseBranch: string; draft: boolean },
): Promise<ForgePullRequest> {
  const { api } = await repositoryApi(fetch, target);
  const res = await azureFetch(fetch, `${api}/pullrequests`, target.token, {
    method: 'POST',
    body: {
      sourceRefName: `refs/heads/${input.headBranch}`,
      targetRefName: `refs/heads/${input.baseBranch}`,
      title: input.title,
      description: input.body.slice(0, DESCRIPTION_MAX),
      ...(input.draft ? { isDraft: true } : {}),
    },
  });
  if (!res.ok) throw await azureRefusal(res, target);
  const data = await readJson<Json>(res);
  if (typeof data.pullRequestId !== 'number')
    throw new HttpError(502, 'forge_error', 'Azure DevOps answered without a pull request number');
  return {
    provider: 'azure',
    number: data.pullRequestId,
    title: text(data.title) ?? input.title,
    // Built from the account's server: the API's own address names the API.
    url: `${target.remote.repoWebUrl}/pullrequest/${data.pullRequestId}`,
    state: stateOf(data.status),
    draft: data.isDraft === true,
    headBranch: input.headBranch,
    baseBranch: input.baseBranch,
    ciStatus: 'unknown',
  };
}

export async function refreshAzurePullRequest(
  fetch: FetchLike,
  target: ForgeTarget,
  pr: ForgePullRequest,
): Promise<ForgePullRequest> {
  const { project, api } = await repositoryApi(fetch, target);
  const res = await azureFetch(fetch, `${api}/pullrequests/${pr.number}`, target.token);
  if (!res.ok) return pr;
  const data = await readJson<Json>(res);
  return {
    ...pr,
    title: text(data.title) ?? pr.title,
    state: stateOf(data.status),
    draft: data.isDraft === true,
    ciStatus: await buildStatus(fetch, project, target.token, pr.number).catch(() => pr.ciStatus),
  };
}

/** The newest build of the pull request's merge; `unknown` when there is none or the token can't read builds. */
async function buildStatus(
  fetch: FetchLike,
  project: string,
  token: string,
  number: number,
): Promise<ForgeCiStatus> {
  const branch = encodeURIComponent(`refs/pull/${number}/merge`);
  const res = await azureFetch(fetch, `${project}/_apis/build/builds?branchName=${branch}&$top=1`, token);
  if (!res.ok) return 'unknown';
  const { value } = await readJson<{ value?: unknown }>(res);
  const build = record(Array.isArray(value) ? value[0] : null);
  if (!text(build.status)) return 'unknown';
  if (build.status !== 'completed') return 'pending';
  return build.result === 'succeeded' ? 'success' : 'failure';
}

/** The projects of the collection the account's address names. */
export async function azureProjects(fetch: FetchLike, serverUrl: string, token: string): Promise<Response> {
  return azureFetch(fetch, `${serverUrl}/_apis/projects?$top=500`, token);
}
