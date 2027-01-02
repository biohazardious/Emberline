import { readFile } from 'node:fs/promises';
import path from 'node:path';
import {
  execCommand,
  execFileChecked,
  isRunnerUnavailable,
  RUNNER_BIN,
  SYSTEM_PATH,
  systemCommand,
} from './command-exec.js';
import { conflict } from './errors.js';

/**
 * Core runs git inside repositories that agents control: worktrees share the main repo's
 * `.git/config`, and the runner can write it. Several config keys make git execute arbitrary
 * commands, so every git call from core neutralizes them on the command line (highest precedence)
 * and refuses repos whose config sets the ones that cannot be neutralized generically.
 *
 * Since 0.7.0 every git process of core's runs in the ops container (command-exec.ts), on the same
 * workspaces the agents write, so these settings keep a planted repository's config from running
 * anything there. It is the runner image's own git (`/usr/bin/git`), with ssh at `/usr/bin/ssh`
 * (see SYSTEM_PATH).
 */
/**
 * ssh never asks: the import clone runs in a PTY, where an unknown host key ("Are you sure you want
 * to continue connecting (yes/no)?") or a key's passphrase would wait for an answer no one can give.
 * An unknown or changed host key fails instead (known_hosts of the runner's user, plus the runner
 * image's /etc/ssh/ssh_known_hosts with GitHub's, GitLab's and Bitbucket's published keys).
 */
const SSH_COMMAND = `${RUNNER_BIN.ssh} -F /dev/null -o BatchMode=yes -o StrictHostKeyChecking=yes -o ConnectTimeout=15`;
/** The runner image's git-core (`git --exec-path`): root-owned, where git's own helpers live. */
const GIT_CORE_DIR = '/usr/lib/git-core';

const OVERRIDES: Record<string, string> = {
  'core.fsmonitor': 'false',
  'core.hooksPath': '/dev/null',
  // A repository's own hooks never run: this neutralizes the key when git reads this repository's
  // config (core.hooksPath on another repository git enters is handled by refusing those targets).
  'core.alternateRefsCommand': '',
  // Ignore ~/.ssh/config (runner-writable): a ProxyCommand there would run in core on push. The
  // system ssh by its path: a planted `ssh` earlier on PATH never runs.
  'core.sshCommand': SSH_COMMAND,
  // git asks this program for a password on a 401, even with GIT_TERMINAL_PROMPT=0; its prompt
  // holds the URL, so a token in it would be handed to the program. The env also empties GIT_ASKPASS.
  'core.askPass': '',
  'core.pager': 'cat',
  'core.editor': 'true',
  'sequence.editor': 'true',
  // Names with letters such as ş or ü come as they are, not as "\\305\\237".
  'core.quotePath': 'false',
  // An empty value resets the helper list.
  'credential.helper': '',
  'commit.gpgSign': 'false',
  'tag.gpgSign': 'false',
  'protocol.ext.allow': 'never',
  // git's own default, pinned: a repository's config never widens it (`always` would let a
  // submodule be fetched or pushed over the file transport). Remote commands pin it to `never`.
  'protocol.file.allow': 'user',
};

export const HARDENED_GIT_ARGS: readonly string[] = Object.entries(OVERRIDES).flatMap(([key, value]) => [
  '-c',
  `${key}=${value}`,
]);

/**
 * For every git command that reaches a remote over http(s): TLS as git's defaults have it, no proxy,
 * no extra header and no address of its own for a host name (`http.curloptResolve`) from any
 * config. `-c` wins over a config file's unscoped key, and an empty `http.extraHeader` or
 * `http.curloptResolve` resets the list. A URL-scoped key (`http.<url>.sslVerify`) would win over
 * it, so on remote commands a repository may set only the `http.*` keys that change nothing about
 * where the traffic goes or how it is secured (see {@link assertSafeGitConfig}).
 */
export const REMOTE_HTTP_ARGS: readonly string[] = [
  '-c',
  'http.sslVerify=true',
  '-c',
  'http.proxy=',
  '-c',
  'http.extraHeader=',
  '-c',
  'http.curloptResolve=',
];

/**
 * The transports a git command that reaches a remote may use: https, http and ssh, and nothing
 * else. `protocol.allow=never` makes every scheme default to `never`, and the explicit allows name
 * the three. So `file` (a local path), `ext` (a command), `git` (unauthenticated) and the rest are
 * refused by git itself, whatever any config says, which closes the hole where git runs another
 * repository's hooks or helpers when it reaches a local path. The product refuses such targets with
 * a clear message first (see assertSupportedRemote); this is the backstop.
 */
export const REMOTE_PROTOCOL_ARGS: readonly string[] = [
  '-c',
  'protocol.allow=never',
  '-c',
  'protocol.file.allow=never',
  '-c',
  'protocol.ext.allow=never',
  '-c',
  'protocol.https.allow=always',
  '-c',
  'protocol.http.allow=always',
  '-c',
  'protocol.ssh.allow=always',
  ...REMOTE_HTTP_ARGS,
];

/**
 * For every git command that reaches a remote with a credential (the account's capability URL, a
 * token in origin's address): it never recurses into a submodule, whatever the repository's config
 * says, so no command a submodule's own config sets runs and no other remote is reached. `-c` wins
 * over every config file, and reaches a child git too.
 */
export const NO_SUBMODULES: readonly string[] = [
  '-c',
  'submodule.recurse=false',
  '-c',
  'push.recurseSubmodules=no',
  '-c',
  'fetch.recurseSubmodules=false',
];

/**
 * Repo config keys that run commands, route traffic or pick a target and have no safe generic
 * override. A URL-scoped `http.<url>.proxy` wins over the `-c http.proxy=` core passes, whatever the
 * order, so it could route the capability URL through a proxy of the agent's choosing; it is refused
 * (the unscoped `http.proxy` is overridden by `-c`). `remote.*.proxy` likewise.
 */
const BLOCKED_CONFIG_KEY =
  /^(diff\.external|diff\..+\.(textconv|command)|filter\..+\.(clean|smudge|process)|merge\..+\.driver|include\.path|includeif\..+\.path|remote\..+\.(uploadpack|receivepack|vcs|proxy)|url\..+\.(insteadof|pushinsteadof)|http\..+\.proxy|core\.(gitproxy|alternaterefscommand)|gpg\.program|gpg\..+\.program)$/i;

/**
 * On commands that reach a remote ({@link REMOTE_HTTP_ARGS}), the only `http.*` keys a repository's
 * config may set, plain or for one address: buffer sizes, timeouts, keep-alive, the HTTP version and
 * the user agent, the number of parallel requests, and `emptyAuth`. Every other `http.*` key is
 * refused there: TLS keys (`http.sslCAInfo`, `http.<url>.sslVerify`, a client certificate, the TLS
 * backend, a pinned key), a proxy, a header, a cookie file, redirects, or an address for a host name
 * (`http.curloptResolve`, which sends the command, and the capability URL of the account path, to
 * another listener). Local commands are not refused for them.
 */
const REMOTE_ALLOWED_HTTP_KEY =
  /^http\.(.+\.)?(postbuffer|lowspeedlimit|lowspeedtime|keepaliveidle|keepaliveinterval|keepalivecount|version|useragent|maxrequests|minsessions|noepsv|emptyauth)$/i;
/** The plain keys {@link REMOTE_HTTP_ARGS} pins on every remote command: ignored there, not refused. */
const PINNED_REMOTE_KEY = /^http\.(sslverify|proxy|extraheader|curloptresolve)$/i;
const remoteBlocked = (key: string) =>
  /^http\./i.test(key) && !REMOTE_ALLOWED_HTTP_KEY.test(key) && !PINNED_REMOTE_KEY.test(key);

/**
 * The whole environment of every git process core runs: nothing from core's environment or the
 * runner's is forwarded (`inheritEnv: false`), so no `GIT_*`, proxy, TLS, `LD_*` or `HOME` variable
 * an agent could set reaches it.
 * - `PATH` is the system one and `GIT_EXEC_PATH` the image's git-core, so git's helpers
 *   (`git-remote-https`) and ssh are the image's own; `GIT_SSH_COMMAND` is core's ssh command.
 * - System and global config live in images/volumes the runner can influence, so both are disabled.
 *   This also stops git reading `$XDG_CONFIG_HOME/git/config` (git looks there only when
 *   GIT_CONFIG_GLOBAL is unset). `HOME` names no directory, so no `~/.config/git/attributes` or
 *   `ignore` applies either; ssh finds its keys from the passwd entry, not `HOME`, and its own config
 *   is pinned with `core.sshCommand`.
 * - `TZ` is core's own (the runner had the same), so commits core makes keep their time zone.
 * - No password prompt: `GIT_TERMINAL_PROMPT=0`, and an empty `GIT_ASKPASS`/`SSH_ASKPASS` (git and
 *   ssh treat an empty value as unset) with `core.askPass=` in the args, so neither a config key nor
 *   an inherited env var can run an askpass program (R7-I2).
 */
export function hardenedGitEnv(): Record<string, string> {
  return {
    PATH: SYSTEM_PATH,
    HOME: '/nonexistent',
    ...(process.env.TZ ? { TZ: process.env.TZ } : {}),
    GIT_EXEC_PATH: GIT_CORE_DIR,
    GIT_SSH_COMMAND: SSH_COMMAND,
    GIT_CONFIG_NOSYSTEM: '1',
    GIT_CONFIG_GLOBAL: '/dev/null',
    GIT_TERMINAL_PROMPT: '0',
    // `git status` would take the index lock to note file times, and an agent's commit would fail on it.
    GIT_OPTIONAL_LOCKS: '0',
    GIT_ASKPASS: '',
    SSH_ASKPASS: '',
    SSH_ASKPASS_REQUIRE: 'never',
  };
}

/**
 * What git may run when core started it: itself, its own helpers, and the editor of {@link OVERRIDES}.
 * An agent can still change a repository's config between {@link assertSafeGitConfig} and git's own
 * read of it. A program named there then does not start: git runs one through a shell, which is not
 * among these. That holds for every remote too: git starts ssh through a shell, and never has to, as
 * core itself opens the connection to an ssh address (git-gateway).
 */
const GIT_PROGRAMS: readonly string[] = [RUNNER_BIN.git, GIT_CORE_DIR, '/usr/bin/true'];

/** The `http.*` keys by which a repository's config could send a request elsewhere or add to it. */
const PINNED_HTTP: Record<string, string> = {
  proxy: '',
  curloptResolve: '',
  extraHeader: '',
  cookieFile: '',
  sslVerify: 'true',
  followRedirects: 'initial',
};

/**
 * For a command with an http(s) address: the settings that name this very address, which win over any
 * other for it. So a config that changes right after {@link assertSafeGitConfig} read it can't give the
 * address another meaning (`url.<base>.insteadOf` counts by the longest match, `http.<url>.*` by the
 * closest). In the environment, as `-c` ends a key at its first `=`. One for a gateway address is
 * secret until git has it, so no config can name it first.
 */
export function addressPins(args: readonly string[]): Record<string, string> {
  const urls = [...new Set(args.filter((arg) => /^https?:\/\//i.test(arg)))];
  const pins = urls.flatMap((url) => [
    [`url.${url}.insteadOf`, url],
    [`url.${url}.pushInsteadOf`, url],
    ...Object.entries(PINNED_HTTP).map(([key, value]) => [`http.${url}.${key}`, value]),
  ]);
  if (pins.length === 0) return {};
  return Object.fromEntries([
    ['GIT_CONFIG_COUNT', String(pins.length)],
    ...pins.flatMap(([key, value], i) => [
      [`GIT_CONFIG_KEY_${i}`, key],
      [`GIT_CONFIG_VALUE_${i}`, value],
    ]),
  ]) as Record<string, string>;
}

/** git's options before its command that take the next argument as their value. */
const TAKES_VALUE = new Set(['-C', '-c']);

/**
 * `diff`, `show` and `log` without the programs a repository's config can name for them: those get a
 * file of the agent's as an argument, so the program itself could be one of {@link GIT_PROGRAMS}.
 */
export function withoutDiffPrograms(args: readonly string[]): string[] {
  let at = 0;
  while (args[at]?.startsWith('-')) at += TAKES_VALUE.has(args[at]!) ? 2 : 1;
  if (!['diff', 'show', 'log'].includes(args[at] ?? '')) return [...args];
  return [...args.slice(0, at + 1), '--no-ext-diff', '--no-textconv', ...args.slice(at + 1)];
}

export class UnsafeGitConfigError extends Error {
  constructor(readonly keys: string[]) {
    super(`refusing to run git: repository config sets keys Emberline does not allow (${keys.join(', ')})`);
    this.name = 'UnsafeGitConfigError';
  }
}

/** Older Git names the repository it misses; newer Git only names the folder's `.git` file. */
async function belongsToGoneRepository(cwd: string, stderr: string): Promise<boolean> {
  if (/not a git repository: .*\/worktrees\//.test(stderr)) return true;
  if (!stderr.includes('gitfile does not point to a valid repository')) return false;
  const pointer = await readFile(path.join(cwd, '.git'), 'utf8').catch(() => '');
  return /^gitdir: .*\/worktrees\//.test(pointer);
}

/**
 * Throws when the repository config (including files it includes) sets a blocked key; `remote`: also
 * an `http.*` key a command that reaches a remote does not allow.
 */
export async function assertSafeGitConfig(cwd: string, { remote = false } = {}): Promise<void> {
  const res = await execCommand(
    systemCommand({
      file: RUNNER_BIN.git,
      args: ['-C', cwd, 'config', '--list', '--name-only'],
      cwd: '/',
      env: hardenedGitEnv(),
      timeoutMs: 10_000,
    }),
  );
  if (res.exitCode !== 0) {
    // Outside a repository this still succeeds (system/global config are disabled), so a failure
    // means config git cannot parse, e.g. an include pointing at a non-config file. Fail closed.
    // Or the folder is a task's, and the repository it was made from is gone or was cloned again.
    if (await belongsToGoneRepository(cwd, res.stderr))
      throw conflict(
        `The repository this task's folder belongs to is gone, so Git cannot read it. Its files are still in ${cwd}. To go on, start the task again.`,
        'worktree_orphaned',
      );
    throw new UnsafeGitConfigError([res.stderr.trim().split('\n')[0] || 'unreadable config']);
  }
  const blocked = res.stdout
    .split('\n')
    .map((key) => key.trim())
    .filter((key) => key && (BLOCKED_CONFIG_KEY.test(key) || (remote && remoteBlocked(key))));
  if (blocked.length > 0) throw new UnsafeGitConfigError([...new Set(blocked)]);
}

/**
 * The environment for a git clone run in a ptyd terminal (import): the same hardening as {@link
 * execGitFile} (no global or system config, no prompt, no askpass), plus `LC_ALL=C` when a branch
 * was given so import-status can read git's English "Remote branch … not found". ptyd takes string
 * values only.
 */
export function cloneGitEnv(branchGiven: boolean): Record<string, string> {
  return { ...hardenedGitEnv(), ...(branchGiven ? { LC_ALL: 'C' } : {}) };
}

export interface RunGitOptions {
  timeout?: number;
  maxBuffer?: number;
}

/** Runs `git -C cwd <args>` with the hardened config and environment; returns raw stdout. */
export async function runGit(cwd: string, args: string[], options: RunGitOptions = {}): Promise<string> {
  return (await execGitFile(['-C', cwd, ...args], options)).stdout;
}

export interface ExecGitOptions {
  /** Repository directory; defaults to the path after a leading `-C` in `args`. */
  cwd?: string;
  timeout?: number;
  maxBuffer?: number;
  /** Extra `GIT_*` variables (other keys are dropped); hardening variables always win. */
  env?: Record<string, string | undefined>;
  /**
   * The command reaches a remote: restrict the transports to https/http/ssh and pin TLS, proxy, extra
   * headers and host addresses ({@link REMOTE_PROTOCOL_ARGS}), and refuse config that changes them.
   * The caller has already refused a local-path or file target with a clear message
   * (assertSupportedRemote); this makes git refuse it too. `'gateway'`: the command reaches core's
   * git gateway, whose own arguments pin the transport (gatewayGitArgs); only the config is refused.
   */
  remote?: boolean | 'gateway';
}

function repoDirOf(args: string[], options: ExecGitOptions): string {
  if (options.cwd) return options.cwd;
  if (args[0] === '-C' && args[1]) return args[1];
  throw new Error('execGitFile needs a repository: pass options.cwd or start args with -C <dir>');
}

function gitVariables(env: ExecGitOptions['env']): Record<string, string> {
  const picked: Record<string, string> = {};
  for (const [key, value] of Object.entries(env ?? {})) {
    if (key.startsWith('GIT_') && value !== undefined) picked[key] = value;
  }
  return picked;
}

/**
 * Hardened replacement for `execFileAsync('git', args, options)`: runs in the ops container (see
 * command-exec.ts), resolves on exit code 0 and rejects with stdout/stderr/code otherwise.
 */
export async function execGitFile(
  args: string[],
  options: ExecGitOptions & { encoding: 'buffer' },
): Promise<{ stdout: Buffer; stderr: string }>;
export async function execGitFile(
  args: string[],
  options?: ExecGitOptions,
): Promise<{ stdout: string; stderr: string }>;
export async function execGitFile(
  args: string[],
  options: ExecGitOptions & { encoding?: 'buffer' } = {},
): Promise<{ stdout: string | Buffer; stderr: string }> {
  const repo = repoDirOf(args, options);
  await assertSafeGitConfig(repo, { remote: Boolean(options.remote) });
  const { stdout, stderr } = await execFileChecked(
    systemCommand({
      file: RUNNER_BIN.git,
      args: [
        ...HARDENED_GIT_ARGS,
        ...(options.remote === true ? REMOTE_PROTOCOL_ARGS : []),
        ...withoutDiffPrograms(args),
      ],
      programs: GIT_PROGRAMS,
      cwd: options.cwd ?? '/',
      env: {
        ...gitVariables(options.env),
        ...(options.remote ? addressPins(args) : {}),
        ...hardenedGitEnv(),
      },
      timeoutMs: options.timeout ?? 30_000,
      maxOutputBytes: options.maxBuffer,
      encoding: options.encoding === 'buffer' ? 'base64' : 'utf8',
    }),
  );
  return { stdout: options.encoding === 'buffer' ? Buffer.from(stdout, 'base64') : stdout, stderr };
}

/**
 * The branch `cwd` has checked out, from the full ref HEAD names (`refs/heads/` stripped); null when
 * HEAD is detached or git cannot tell. Never `--short` or `--abbrev-ref`: beside a tag of the same
 * name they answer `heads/main`, and a ref `refs/tags/HEAD` makes them fail as ambiguous. A runner
 * that could not run git is thrown, never read as "not on a branch".
 */
export async function checkedOutBranch(cwd: string): Promise<string | null> {
  const out = await execGitFile(['symbolic-ref', '--quiet', 'HEAD'], { cwd }).then(
    (r) => r.stdout.trim(),
    (error: unknown) => {
      if (isRunnerUnavailable(error)) throw error;
      return '';
    },
  );
  return out.startsWith('refs/heads/') && out.length > 'refs/heads/'.length
    ? out.slice('refs/heads/'.length)
    : null;
}
