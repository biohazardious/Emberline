/**
 * Emberline's own git through the gateway (a forge account over http(s), or an SSH key over ssh),
 * run by the ops container's hardened git (no credentials) against a capability URL of the gateway.
 * The capability URL is only the explicit URL argument of
 * that one command (for the import clone, a command-scope `insteadOf` for the real URL); nothing is
 * written to `.git/config`; submodules are never recursed into; only the gateway's scheme is
 * allowed; no redirect, proxy, credential helper or address of the repository's config applies (a
 * repository whose config sets an `http.*` key that could, such as `http.<gateway>.curloptResolve`,
 * is refused).
 */
import { isRunnerUnavailable } from '../command-exec.js';
import { withMainWorkspaceLock } from '../factory/merge.js';
import {
  execGitFile,
  type ExecGitOptions,
  HARDENED_GIT_ARGS,
  NO_SUBMODULES,
  REMOTE_HTTP_ARGS,
} from '../git-exec.js';
import type { GitHttpCredential } from '../git-credentials.js';
import {
  CAPABILITY_ROUTE_PREFIX,
  type GatewayCredential,
  type GatewayOutcome,
  type GitGateway,
} from './gateway.js';
import { oldValueRefusal, type PushPlan } from './receive-pack.js';
import { GitGatewayError } from './upstream.js';
import { type PushTeller, sentText, withoutProgress } from '../repository/push-log.js';

const MINUTE = 60_000;
/**
 * How long a push may take. One a person watches goes on as long as it moves: a server that stops
 * answering ends it much earlier (the gateway's idle limit, or git's own without the gateway).
 */
export const pushMs = (tell: PushTeller | undefined) => (tell ? 60 : 10) * MINUTE;
const FULL_OID = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/;

/** A remote core's git reaches through the gateway: with a forge account (http) or an SSH key (ssh). */
export interface GatewayRemote {
  gateway: GitGateway;
  projectId: string;
  /** projects.repoUrl, the URL being connected or imported: never a URL from .git/config. */
  url: string;
  credential: GatewayCredential;
}

/** The forge account's credential, for masking it in what git prints; null for an SSH key (git never sees it). */
export const gatewayHttpCredential = (r: GatewayRemote | null | undefined): GitHttpCredential | null =>
  r?.credential.kind === 'http' ? r.credential.http : null;

export function gatewayGitArgs(gateway: GitGateway): string[] {
  const scheme = new URL(gateway.baseUrl).protocol.replace(':', '');
  return [
    '-c',
    'protocol.allow=never',
    '-c',
    'protocol.file.allow=never',
    '-c',
    'protocol.ext.allow=never',
    '-c',
    `protocol.${scheme}.allow=always`,
    '-c',
    'http.followRedirects=false',
    // TLS as git's defaults have it, no proxy, extra header or host address from any config.
    ...REMOTE_HTTP_ARGS,
    '-c',
    'credential.helper=',
    ...NO_SUBMODULES,
  ];
}

const grant = (r: GatewayRemote, extra: Partial<Parameters<GitGateway['issue']>[0]> = {}) => ({
  projectId: r.projectId,
  upstreamUrl: r.url,
  credential: r.credential,
  service: 'git-upload-pack' as const,
  ...extra,
});

/** The remote's branches with their commits (`ls-remote --heads`). */
async function remoteHeads(
  r: GatewayRemote,
  cwd: string,
  branch?: string,
): Promise<{ name: string; oid: string }[]> {
  // ls-remote never recurses into submodules (it has no such option).
  const out = await r.gateway.run(
    grant(r),
    async (url) =>
      (
        await execGitFile(
          [
            ...gatewayGitArgs(r.gateway),
            'ls-remote',
            '--heads',
            '--',
            url,
            ...(branch ? [`refs/heads/${branch}`] : []),
          ],
          { cwd, timeout: MINUTE, remote: 'gateway' },
        )
      ).stdout,
  );
  return out
    .split('\n')
    .map((line) => line.split('\t'))
    .filter(([oid, ref]) => oid && ref?.trim().startsWith('refs/heads/'))
    .map(([oid, ref]) => ({ name: ref!.trim().slice('refs/heads/'.length), oid: oid!.trim() }));
}

export async function gatewayRemoteBranches(
  r: GatewayRemote,
  cwd: string,
  branch?: string,
): Promise<string[]> {
  return (await remoteHeads(r, cwd, branch)).map((head) => head.name);
}

/** The commit the remote's branch names now, or null when the remote has no such branch. */
export async function gatewayRemoteHead(
  r: GatewayRemote,
  cwd: string,
  branch: string,
): Promise<string | null> {
  return gatewayRemoteRef(r, cwd, `refs/heads/${branch}`);
}

/**
 * Whether `ref` is a branch (`refs/heads/<name>`) or a tag (`refs/tags/<name>`) with a name git would
 * accept (`git check-ref-format`'s rules) and that no git argument could misread: no `:` (a refspec's
 * separator), no leading `-`, no `..`. Null for anything else; Emberline pushes and reads no other ref.
 */
export function refKind(ref: string): 'branch' | 'tag' | null {
  const m = /^refs\/(heads|tags)\/(.+)$/.exec(ref);
  const name = m?.[2];
  if (!m || !name || ref.length > 1024) return null;
  if (
    name === '@' ||
    /^[-/]/.test(name) ||
    /[./]$/.test(name) ||
    /\.\.|\/\/|@\{/.test(name) ||
    // eslint-disable-next-line no-control-regex
    /[\u0000-\u0020\u007f~^:?*[\\]/.test(name) ||
    name.split('/').some((part) => part.startsWith('.') || part.endsWith('.lock'))
  )
    return null;
  return m[1] === 'heads' ? 'branch' : 'tag';
}

const refRefused = (ref: string) =>
  new GitGatewayError(
    'ref_refused',
    `Emberline pushes and reads only a branch or a tag on the forge, not ${JSON.stringify(ref.slice(0, 100))}.`,
  );

/**
 * What exactly `ref` (a branch or a tag) names on the remote now: a commit, or an annotated tag's own
 * object (never the commit it peels to); null when the remote has no such ref.
 */
export async function gatewayRemoteRef(
  r: GatewayRemote,
  repoPath: string,
  ref: string,
): Promise<string | null> {
  if (!refKind(ref)) throw refRefused(ref);
  const out = await r.gateway.run(
    grant(r),
    async (url) =>
      (
        await execGitFile([...gatewayGitArgs(r.gateway), 'ls-remote', '--', url, ref], {
          cwd: repoPath,
          timeout: MINUTE,
          remote: 'gateway',
        })
      ).stdout,
  );
  // ls-remote matches a pattern by its tail (`refs/tags/v1` also matches `refs/tags/x/refs/tags/v1`)
  // and adds an annotated tag's peeled `^{}` line: only the exact ref counts.
  for (const line of out.split('\n')) {
    const [oid, name] = line.split('\t');
    if (name?.trim() === ref && FULL_OID.test(oid?.trim() ?? '')) return oid!.trim();
  }
  return null;
}

/** A ref `ls-remote` named: what it names, and for an annotated tag the commit it peels to. */
export interface RemoteRef {
  ref: string;
  oid: string;
  /** An annotated tag's commit (its `^{}` line); absent for a branch or a lightweight tag. */
  peeled?: string;
}

/**
 * `ls-remote` output as a list of the branches and tags it names, each with exactly what it names
 * (an annotated tag's own object, with the commit from its `^{}` line as `peeled`). A ref whose name
 * git would refuse or a git argument could misread ({@link refKind}), or one named `HEAD`, is
 * dropped: Emberline never writes one. A line splits at its first tab only, so a tab in a name is
 * part of the name (and refused).
 */
export function parseRemoteRefs(out: string): RemoteRef[] {
  const refs: RemoteRef[] = [];
  const peeled = new Map<string, string>();
  for (const line of out.split('\n')) {
    const tab = line.indexOf('\t');
    if (tab < 0) continue;
    const oid = line.slice(0, tab).trim();
    const name = line.slice(tab + 1).replace(/[\r\n]+$/, '');
    if (!FULL_OID.test(oid)) continue;
    if (name.endsWith('^{}')) {
      const tag = name.slice(0, -'^{}'.length);
      if (refKind(tag) === 'tag') peeled.set(tag, oid);
      continue;
    }
    // `HEAD` as a branch or tag name would make git's own `HEAD` ambiguous: never read as one.
    if (name === 'refs/heads/HEAD' || name === 'refs/tags/HEAD' || !refKind(name)) continue;
    refs.push({ ref: name, oid });
  }
  return refs.map((r) => (peeled.has(r.ref) ? { ...r, peeled: peeled.get(r.ref)! } : r));
}

/** Every branch and tag of the remote, in one `ls-remote --heads --tags`. */
export async function gatewayRemoteRefs(r: GatewayRemote, cwd: string): Promise<RemoteRef[]> {
  const out = await r.gateway.run(
    grant(r),
    async (url) =>
      (
        await execGitFile([...gatewayGitArgs(r.gateway), 'ls-remote', '--heads', '--tags', '--', url], {
          cwd,
          timeout: MINUTE,
          remote: 'gateway',
        })
      ).stdout,
  );
  return parseRemoteRefs(out);
}

/**
 * Git for the push plan reads only the real objects: no replace refs, no `info/grafts`, no
 * commit-graph. Agents can write all three in the shared repository to fake ancestry.
 */
const PLAN_ENV = { GIT_NO_REPLACE_OBJECTS: '1', GIT_GRAFT_FILE: '/dev/null' };
const planGit = (args: string[], cwd: string) =>
  execGitFile(['-c', 'core.commitGraph=false', '-c', 'core.useReplaceRefs=false', ...args], {
    cwd,
    env: PLAN_ENV,
  });

/** Whether `cwd`'s object store has the commit (the runner's git, no network). */
async function hasCommit(cwd: string, oid: string): Promise<boolean> {
  return planGit(['cat-file', '-e', `${oid}^{commit}`], cwd).then(
    () => true,
    (error: unknown) => {
      if (isRunnerUnavailable(error)) throw error; // not "missing": the runner could not look
      return false;
    },
  );
}

/**
 * Fetches a remote branch's objects without updating any ref (no destination, `--refmap=`, no
 * FETCH_HEAD, no commit-graph, no auto maintenance).
 */
export async function gatewayFetchBranchObjects(
  r: GatewayRemote,
  repoPath: string,
  branch: string,
): Promise<void> {
  await gatewayFetchRefObjects(r, repoPath, [`refs/heads/${branch}`]);
}

/**
 * The objects of several branches and tags (`refs/heads/<b>`, `refs/tags/<t>`) in one fetch, without
 * updating any ref, as {@link gatewayFetchBranchObjects} does for one branch.
 */
export async function gatewayFetchRefObjects(
  r: GatewayRemote,
  repoPath: string,
  refs: readonly string[],
): Promise<void> {
  for (const ref of refs) if (!refKind(ref)) throw refRefused(ref);
  if (refs.length === 0) return;
  await r.gateway.run(grant(r), (url) =>
    execGitFile(
      [
        ...gatewayGitArgs(r.gateway),
        '-c',
        'fetch.writeCommitGraph=false',
        '-c',
        'maintenance.auto=false',
        'fetch',
        '--no-tags',
        '--no-write-fetch-head',
        '--no-recurse-submodules',
        '--refmap=',
        '--',
        url,
        ...refs,
      ],
      { cwd: repoPath, timeout: 10 * MINUTE, env: PLAN_ENV, remote: 'gateway' },
    ),
  );
}

/** Exit code 1 of `merge-base --is-ancestor` is "no"; anything else is a failure. */
async function isAncestor(cwd: string, ancestor: string, commit: string): Promise<boolean> {
  try {
    await planGit(['merge-base', '--is-ancestor', ancestor, commit], cwd);
    return true;
  } catch (error) {
    if ((error as { code?: unknown }).code === 1) return false;
    throw error;
  }
}

/** The forge's own reason for refusing (a hook, a protected branch): its first `remote:` line, else git's. */
function forgeRefusal(out: string): string | null {
  const porcelain = /^!\t\S+\t\[remote (?:rejected|failure)\] \((.*)\)$/m.exec(out);
  if (!porcelain) return null;
  const remote = out
    .split('\n')
    .map((line) => /^remote: (?:error: )?(.*)$/.exec(line.trim())?.[1]?.trim() ?? '')
    .find(Boolean);
  return remote || porcelain[1]!;
}

/**
 * Pushes `oid` (default: the commit refs/heads/<branch> names now) to that ref, only as a
 * fast-forward, never with tags:
 * - the remote branch's commit is read first (ls-remote through the gateway), fetched if missing;
 * - a branch that is not a descendant of it is `'rejected'` before any push;
 * - the push capability is bound to that old commit and the new one, so the forge updates the ref
 *   only if it still holds what was checked (no force, whatever the runner's git sends).
 */
export async function gatewayPushBranch(
  r: GatewayRemote,
  repoPath: string,
  branch: string,
  oid?: string,
  tell?: PushTeller,
): Promise<'pushed' | 'rejected'> {
  const ref = `refs/heads/${branch}`;
  // A shallow repository's history is cut off (`.git/shallow`): it cannot show a fast-forward.
  if ((await planGit(['rev-parse', '--is-shallow-repository'], repoPath)).stdout.trim() !== 'false') {
    throw new GitGatewayError(
      'git_failed',
      'Emberline pushes through its git gateway only from a complete clone; this repository is shallow.',
    );
  }
  const newOid = (
    await planGit(['rev-parse', '--verify', '--quiet', `${oid ?? ref}^{commit}`], repoPath)
  ).stdout.trim();
  tell?.line(`$ git ls-remote origin ${branch}`);
  const remoteOid = await gatewayRemoteHead(r, repoPath, branch);
  tell?.line(originHas(branch, remoteOid));
  if (remoteOid === newOid) {
    tell?.line(`origin's ${branch} has everything already.`);
    return 'pushed';
  }
  if (remoteOid) {
    if (!(await hasCommit(repoPath, remoteOid))) await gatewayFetchBranchObjects(r, repoPath, branch);
    // Still missing: the remote moved on since; not a fast-forward of what was checked.
    if (!(await hasCommit(repoPath, remoteOid)) || !(await isAncestor(repoPath, remoteOid, newOid)))
      return 'rejected';
  }
  tell?.line(`$ git push origin ${branch}`);
  const size = tell ? await pushSize(repoPath, newOid, remoteOid) : null;
  return gatewayPushRef(
    r,
    repoPath,
    { ref, newOid, oldOid: remoteOid ?? '0'.repeat(newOid.length) },
    tell,
    size,
  );
}

/** What origin's branch names before a push, in the push's own lines. */
export const originHas = (branch: string, oid: string | null): string =>
  oid ? `origin's ${branch} is at ${oid.slice(0, 7)}.` : `origin has no ${branch} yet.`;

/**
 * About how many bytes a push of `oid` sends to an origin that has `known`: what its objects take on
 * disk here. Null when git cannot tell, or not soon.
 */
export const pushSize = (repoPath: string, oid: string, known: string | null): Promise<number | null> =>
  planGit(['rev-list', '--disk-usage', '--objects', oid, ...(known ? [`^${known}`] : [])], repoPath).then(
    (out) => Number(out.stdout.trim()) || null,
    () => null,
  );

/** Runs a push and tells what git printed. Its progress is told only, never read as the reason of a failure. */
export async function tellingPush(
  args: string[],
  options: ExecGitOptions,
  tell: PushTeller | undefined,
): Promise<void> {
  if (!tell) return void (await execGitFile(args, options));
  const at = args.indexOf('push') + 1;
  try {
    tell.git(await execGitFile([...args.slice(0, at), '--progress', ...args.slice(at)], options));
  } catch (error) {
    const said = error as { stdout?: unknown; stderr?: unknown };
    tell.git(said);
    if (typeof said.stderr === 'string') said.stderr = withoutProgress(said.stderr);
    throw error;
  }
}

/**
 * Pushes one planned ref change, never with tags it was not asked for: a branch update the caller
 * checked is a fast-forward ({@link gatewayPushBranch}), a new tag (old value the zero id), or a
 * branch delete the person asked for (`allowDelete`, new value the zero id). The push capability is
 * bound to the plan, so the forge applies it only if the ref still holds `plan.oldOid`; a remote that
 * moved since is `'rejected'`, as is a non-fast-forward or a tag the forge already has.
 */
export async function gatewayPushRef(
  r: GatewayRemote,
  repoPath: string,
  plan: PushPlan,
  tell?: PushTeller,
  size: number | null = null,
): Promise<'pushed' | 'rejected'> {
  if (!refKind(plan.ref)) throw refRefused(plan.ref);
  const started = Date.now();
  const refspec = /^0+$/.test(plan.newOid) ? `:${plan.ref}` : `${plan.newOid}:${plan.ref}`;
  try {
    return await r.gateway.run(
      grant(r, {
        service: 'git-receive-pack',
        push: plan,
        operationMs: pushMs(tell),
        ...(tell && { onSent: (bytes: number) => tell.live(sentText(bytes, size, Date.now() - started)) }),
      }),
      async (url) => {
        try {
          await tellingPush(
            [
              ...gatewayGitArgs(r.gateway),
              'push',
              '--porcelain',
              '--no-recurse-submodules',
              '--no-follow-tags',
              '--',
              url,
              refspec,
            ],
            { cwd: repoPath, timeout: pushMs(tell), remote: 'gateway' },
            tell,
          );
          return 'pushed' as const;
        } catch (error) {
          const out = `${String((error as { stdout?: unknown }).stdout ?? '')}\n${String((error as { stderr?: unknown }).stderr ?? '')}`;
          const refusal = forgeRefusal(out);
          if (refusal) throw new GitGatewayError('git_failed', `The forge refused the push: ${refusal}`);
          if (/\[rejected\]|non-fast-forward|fetch first/.test(out)) return 'rejected' as const;
          // An older git refuses itself to delete a branch origin no longer has; a newer one sends the
          // delete from the zero id, which the plan refuses as a moved remote (below). Both: gone since.
          if (refspec.startsWith(':') && /remote ref does not exist/.test(out)) return 'rejected' as const;
          throw error;
        }
      },
    );
  } catch (error) {
    // The remote moved between the check and the push: the same answer as a remote that is ahead.
    if (
      error instanceof GitGatewayError &&
      error.code === 'ref_refused' &&
      error.message === oldValueRefusal(plan)
    )
      return 'rejected';
    throw error;
  }
}

/**
 * The import clone's PTY command: a capability for 60 minutes (first use within 2), tracked until
 * import-status sees the clone end. git clones the real URL, which a command-scope `insteadOf`
 * points at the capability URL: `.git/config` gets the real URL as origin, never the capability.
 * `branch`: the one to check out; the remote's default branch without it.
 */
export function gatewayCloneArgs(r: GatewayRemote, target: string, branch: string | null = null): string[] {
  const { capability, url } = r.gateway.issue(grant(r, { firstUseMs: 2 * MINUTE, operationMs: 60 * MINUTE }));
  r.gateway.trackClone(r.projectId, capability);
  return [
    // The clone runs in a ptyd terminal, not through execGitFile, so it carries the hardening args
    // itself (hooks, askpass, ssh, fsmonitor), and {@link cloneGitEnv} carries the hardened env.
    ...HARDENED_GIT_ARGS,
    ...gatewayGitArgs(r.gateway),
    '-c',
    `url.${url}.insteadOf=${r.url}`,
    'clone',
    '--progress',
    '--no-recurse-submodules',
    ...(branch ? ['--branch', branch] : []),
    '--',
    r.url,
    target,
  ];
}

/**
 * The clone ended: release its capability (if this core still tracks it) and, whenever origin still
 * names a gateway URL (an older clone, a restart), point it at the real URL; a failed repair throws
 * and the next poll tries again. Returns why the gateway refused or the forge failed, if it did.
 */
export async function finishGatewayClone(
  gateway: GitGateway,
  project: { id: string; path: string; repoUrl: string | null },
  cloned: boolean,
): Promise<GatewayOutcome | null> {
  const ended = gateway.endClone(project.id);
  const repoUrl = project.repoUrl;
  if (cloned && repoUrl) {
    await withMainWorkspaceLock(project.path, async () => {
      const origin = await execGitFile(['-C', project.path, 'remote', 'get-url', 'origin']).then(
        (res) => res.stdout.trim(),
        () => '',
      );
      if (origin.includes(CAPABILITY_ROUTE_PREFIX)) {
        await execGitFile(['-C', project.path, 'remote', 'set-url', '--', 'origin', repoUrl]);
      }
    });
  }
  return ended?.outcome ?? null;
}
