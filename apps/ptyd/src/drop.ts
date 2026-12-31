/**
 * Starting a process as another user. In the runner ptyd runs as a user of its own and starts every
 * session and command as the agents' user (`node`), or as a service user (`browser`), so no agent ever
 * runs as ptyd. `setpriv` changes the user and groups, then execs the command in place (same pid, same
 * process group): the command gets that user's own groups (node keeps dialout for USB) and no
 * capabilities at all. ptyd's capabilities are ambient, and a change between two users that are not
 * root keeps ambient capabilities, so they are cleared explicitly, with the inheritable and bounding
 * sets.
 *
 * ptyd's own capabilities (the runner's entrypoint) are exactly these: setuid and setgid to change
 * user, setpcap to empty the bounding set, kill to signal what it started (timeouts, cancel, kill),
 * chown to give a session its terminal.
 */

import { readFileSync, statSync } from 'node:fs';

export const SETPRIV = '/usr/bin/setpriv';
const ENV = '/usr/bin/env';

/** The argv that runs what follows it as `user`, with that user's groups and no capabilities. */
export function dropArgs(user: string): string[] {
  return [
    SETPRIV,
    `--reuid=${user}`,
    `--regid=${user}`,
    '--init-groups',
    '--inh-caps=-all',
    '--ambient-caps=-all',
    '--bounding-set=-all',
    '--',
  ];
}

/**
 * Variables the dynamic loader and glibc read at a program's start (glibc's own list of those it drops
 * for a setuid program, but TMPDIR, which neither setpriv nor env uses), plus every `LD_*` and
 * `MALLOC_*`. setpriv runs with ptyd's capabilities, and as a program that is not setuid it gets no
 * secure mode from the kernel: it must not see them. (After the drop env gets them as arguments, so
 * for the moment until it starts the command they show in its command line.)
 */
const LOADER_VARIABLES = new Set([
  'GCONV_PATH',
  'GETCONF_DIR',
  'GLIBC_TUNABLES',
  'HOSTALIASES',
  'LOCALDOMAIN',
  'LOCPATH',
  'MALLOC_TRACE',
  'NIS_PATH',
  'NLSPATH',
  'RESOLV_HOST_CONF',
  'RES_OPTIONS',
  'TZDIR',
]);

function isLoaderVariable(name: string): boolean {
  return name.startsWith('LD_') || name.startsWith('MALLOC_') || LOADER_VARIABLES.has(name);
}

/**
 * `file args` started in `cwd` as `user`, with `env`; unchanged without a user (the dev stack, an ops
 * ptyd). With a user the directory is entered after the drop (`env --chdir`, started from `/`): an
 * agent's directory may be one only the agents' user can enter. The loader's variables
 * ({@link isLoaderVariable}) are kept from setpriv and env and set by env after the drop, so the
 * command still gets them. `file` must not contain `=` then (env would take it for a variable):
 * {@link droppableFile}. `lock`: options for a second setpriv, run as the user already, so that the
 * folders its rules name are opened as that user and not as ptyd, which may not enter them.
 */
export function wrapForUser(
  file: string,
  args: string[],
  user: string | undefined,
  cwd: string,
  env: Record<string, string> = {},
  lock: string[] = [],
): { file: string; args: string[]; cwd: string; env: Record<string, string> } {
  if (user === undefined) return { file, args, cwd, env };
  const [setpriv = SETPRIV, ...options] = dropArgs(user);
  const kept: Record<string, string> = {};
  const afterDrop: string[] = [];
  for (const [name, value] of Object.entries(env)) {
    if (isLoaderVariable(name)) afterDrop.push(`${name}=${value}`);
    else kept[name] = value;
  }
  return {
    file: setpriv,
    args: [
      ...options,
      ...(lock.length > 0 ? [SETPRIV, ...lock, '--'] : []),
      ENV,
      `--chdir=${cwd}`,
      '--',
      ...afterDrop,
      file,
      ...args,
    ],
    cwd: '/',
    env: kept,
  };
}

/** Whether `file` can be started through `env` as itself (a name with `=` would be a variable). */
export function droppableFile(file: string): boolean {
  return !file.includes('=');
}

/** The uid of `user` in a passwd file, or undefined when it has none. */
export function lookupUid(user: string, file = '/etc/passwd'): number | undefined {
  try {
    for (const line of readFileSync(file, 'utf8').split('\n')) {
      const [name, , uid] = line.split(':');
      if (name === user && uid !== undefined && /^\d+$/.test(uid)) return Number(uid);
    }
  } catch {
    // No passwd file: no such user.
  }
  return undefined;
}

/**
 * Why a command cannot start in `cwd`, or null. Only a directory that is missing (or not one) is
 * refused here: ptyd may not be allowed to enter an agent's directory (EACCES) while the user the
 * command runs as is, and that is found out after the drop.
 */
export function cwdProblem(cwd: string): string | null {
  try {
    return statSync(cwd).isDirectory() ? null : `cwd does not exist: ${cwd}`;
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    return code === 'ENOENT' || code === 'ENOTDIR' ? `cwd does not exist: ${cwd}` : null;
  }
}
