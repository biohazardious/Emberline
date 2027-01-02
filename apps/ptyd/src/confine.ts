/**
 * Keeping a session inside its project. All agents run as one user, so file permissions cannot keep
 * them apart; Landlock can. It is a sandbox of the Linux kernel that a process puts on itself without
 * any privilege, that everything it starts inherits, and that nothing can take off again. `setpriv`
 * puts it on right before the command starts.
 *
 * Landlock only knows what is allowed. So everything beside the workspaces folder is (the usual file
 * permissions still decide there) except the folders named as closed, the agents' sign-ins, and in it
 * only the folders of the session's own project, plus those it may read. In an install with a home for
 * every project, core closes the runner's own home and tools too (apps/core/src/project-home.ts). A session is also kept from the memory, environment and open files of processes
 * outside its sandbox.
 *
 * What it does not cover (SECURITY.md, "Kept inside the project"): the mode, dates and size of a
 * file, signals, and a Docker engine the project may use.
 */
import { spawnSync } from 'node:child_process';
import { readdirSync, realpathSync } from 'node:fs';
import path from 'node:path';
import type { Confine } from '@emberline/protocol';
import { SETPRIV, wrapForUser } from './drop.js';

const READ = 'execute,read-file,read-dir';
/** Every right of `--landlock-access fs`: one left out would be refused in the project's own folder too. */
const ALL = `${READ},write-file,remove-dir,remove-file,make-char,make-dir,make-reg,make-sock,make-fifo,make-block,make-sym,refer,truncate`;

const rule = (rights: string, folder: string) => ['--landlock-rule', `path-beneath:${rights}:${folder}`];

/**
 * The folders beside `root` and beside each folder above it. Links are left out: what they point at is
 * there itself. One that goes away before setpriv opens it would stop the session from starting; beside
 * the runner's /workspaces are only the system's own folders, which stay.
 */
function foldersBeside(root: string): string[] {
  const beside: string[] = [];
  for (let below = path.resolve(root); below !== '/'; below = path.dirname(below)) {
    const parent = path.dirname(below);
    for (const entry of readdirSync(parent, { withFileTypes: true })) {
      const folder = path.join(parent, entry.name);
      if (entry.isDirectory() && folder !== below) beside.push(folder);
    }
  }
  return beside;
}

/**
 * `folder` without what is closed in it. A right on a folder covers all below it, so one with a closed
 * folder somewhere inside is allowed by its other folders instead. Nothing new can then be made at its
 * own top, and a file that lies there can't be opened.
 */
function without(closed: readonly string[], folder: string): string[] {
  if (closed.includes(folder)) return [];
  if (!closed.some((c) => c.startsWith(`${folder}/`))) return [folder];
  return readdirSync(folder, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .flatMap((entry) => without(closed, path.join(folder, entry.name)));
}

/** setpriv's options that keep what it starts inside `confine`. */
export function confineOptions({ root, write, read, closed = [] }: Confine): string[] {
  return [
    '--no-new-privs',
    '--landlock-access',
    'fs',
    ...foldersBeside(root)
      .flatMap((folder) => without(closed, folder))
      .flatMap((folder) => rule(ALL, folder)),
    ...write.flatMap((folder) => rule(ALL, folder)),
    ...read.flatMap((folder) => rule(READ, folder)),
  ];
}

/** The dynamic loader of the images' two architectures: the kernel starts it for every program. */
const LOADERS = ['/lib64/ld-linux-x86-64.so.2', '/lib/ld-linux-aarch64.so.1'];

/** The command, able to run only `programs` (or what is in such a folder), as is all that it starts. */
export function onlyPrograms(
  file: string,
  args: readonly string[],
  programs: readonly string[],
): { file: string; args: string[] } {
  const there = [...LOADERS, ...programs].flatMap((program) => {
    try {
      return [realpathSync(program)];
    } catch {
      return [];
    }
  });
  return {
    file: SETPRIV,
    args: [
      '--no-new-privs',
      '--landlock-access',
      'fs:execute',
      ...[...new Set(there)].flatMap((program) => rule('execute', program)),
      '--',
      file,
      ...args,
    ],
  };
}

/** Whether {@link onlyPrograms} works here, tried for real as {@link probeConfine} does. */
export function probePrograms(): boolean {
  const exits = (program: string) => {
    const { file, args } = onlyPrograms(program, ['-c', 'exit 3'], ['/usr/bin/sh']);
    return spawnSync(file, args, { stdio: 'ignore', timeout: 10_000 }).status;
  };
  return exits('/usr/bin/sh') === 3 && exits('/usr/bin/bash') !== 3;
}

/**
 * Whether a session of `user` can be confined here, tried for real: a command that may read only
 * /usr must run, and must be refused another file every user can read. False without Landlock in the
 * kernel, or with one too old for what {@link confineOptions} asks.
 */
export function probeConfine(user: string): boolean {
  const { file, args, cwd, env } = wrapForUser(
    '/usr/bin/sh',
    ['-c', '/usr/bin/true && ! /usr/bin/cat /etc/passwd'],
    user,
    '/',
    {},
    ['--no-new-privs', '--landlock-access', 'fs', ...rule(ALL, '/usr')],
  );
  const run = spawnSync(file, args, { cwd, env, stdio: 'ignore', timeout: 10_000 });
  return run.status === 0;
}
