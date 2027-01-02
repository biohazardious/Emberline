/**
 * A home of its own for every project, so that what one project's agent leaves for the next program
 * that starts (a shell profile, npm's settings, a tool in a cache) reaches no other project. It lies in
 * the workspaces folder, `.homes/<project id>`, which core may write, and goes with the project.
 *
 * The runner's home and its tools are then closed: the tools can be read and run, not changed. Global
 * installs of npm and pipx go to the project's home instead, which its PATH names too, and
 * `emberline-sdk` asks core for an SDK (toolchain/sdk-requests.ts).
 *
 * Only with a sign-in folder for each agent (sign-ins.ts): before that they lie in the runner's home.
 */
import {
  closeSync,
  constants,
  existsSync,
  fstatSync,
  lstatSync,
  mkdirSync,
  openSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  utimesSync,
  writeFileSync,
} from 'node:fs';
import path from 'node:path';
import type { Confine } from '@emberline/protocol';
import { signInsDir } from './sign-ins.js';

export const homesDir = (root: string): string => path.join(root, '.homes');
export const projectHome = (root: string, projectId: string): string => path.join(homesDir(root), projectId);

const runnerHome = (): string => process.env.EMBERLINE_RUNNER_HOME ?? '/home/node';

/** What a person set in the runner's home that the tools of every project go on reading. */
const SETTINGS = [
  '.bashrc',
  '.profile',
  '.gitconfig',
  '.npmrc',
  '.yarnrc.yml',
  '.netrc',
  '.pypirc',
  '.config/pip/pip.conf',
  '.cargo/config.toml',
  '.cargo/credentials.toml',
  '.docker/config.json',
  '.gradle/gradle.properties',
  '.m2/settings.xml',
  '.nuget/NuGet/NuGet.Config',
];
const MAX_SETTINGS_BYTES = 256 * 1024;

const inside = (dir: string, parent: string) => dir === parent || dir.startsWith(`${parent}/`);

/** A regular file of `home` itself, never what a link in it leads to: agents could write there. */
function ownFile(home: string, name: string): { text: Buffer; at: Date } | null {
  let fd: number | undefined;
  try {
    const file = path.join(home, name);
    if (!inside(realpathSync(path.dirname(file)), realpathSync(home))) return null;
    fd = openSync(file, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    const about = fstatSync(fd);
    if (!about.isFile() || about.size > MAX_SETTINGS_BYTES) return null;
    return { text: readFileSync(fd), at: about.mtime };
  } catch {
    return null;
  } finally {
    if (fd !== undefined) closeSync(fd);
  }
}

/** Takes over a setting that is newer in the runner's home than in the project's. */
function takeSettings(home: string): void {
  for (const name of SETTINGS) {
    const given = ownFile(runnerHome(), name);
    if (!given) continue;
    const to = path.join(home, name);
    try {
      const there = lstatSync(to, { throwIfNoEntry: false });
      if (there && there.mtimeMs >= Math.floor(given.at.getTime())) continue;
      mkdirSync(path.dirname(to), { recursive: true });
      // An agent may have put a link to another project in the folder's place.
      if (!inside(realpathSync(path.dirname(to)), realpathSync(home))) continue;
      rmSync(to, { force: true });
      writeFileSync(to, given.text, { mode: 0o600, flag: 'wx' });
      utimesSync(to, given.at, given.at);
    } catch {
      // The project's tools then work without it.
    }
  }
}

/** agy finds its sign-in below the home alone. The link opens only for a process that may open what it leads to. */
function linkAntigravity(home: string): void {
  const own = path.join(signInsDir(), 'antigravity');
  if (!existsSync(own)) return;
  for (const name of ['.gemini', '.config/antigravity']) {
    const link = path.join(home, name);
    try {
      if (lstatSync(link, { throwIfNoEntry: false })) continue;
      mkdirSync(path.dirname(link), { recursive: true });
      symlinkSync(path.join(own, name), link);
    } catch {
      // agy then asks to sign in, which a person sees.
    }
  }
}

const has = (folder: string, names: readonly string[]) =>
  names.some((name) => existsSync(path.join(folder, name)));

/** Folders without an app of the project itself. */
const SKIPPED = new Set(['node_modules', 'bin', 'obj', 'build', 'dist', 'target', 'out', 'venv']);
const MAX_DEPTH = 3;
const MAX_DIRS = 400;

/** `folder` and the folders in it, the nearest first. Links are not followed. */
function foldersIn(folder: string): string[] {
  const found = [folder];
  let level = [folder];
  for (let depth = 0; depth < MAX_DEPTH && found.length < MAX_DIRS; depth += 1) {
    level = level.flatMap((dir) => {
      try {
        return readdirSync(dir, { withFileTypes: true })
          .filter((e) => e.isDirectory() && !e.name.startsWith('.') && !SKIPPED.has(e.name))
          .map((e) => path.join(dir, e.name));
      } catch {
        return [];
      }
    });
    found.push(...level.slice(0, MAX_DIRS - found.length));
  }
  return found;
}

const ANDROID = ['android', 'app.json', 'gradlew', 'settings.gradle', 'settings.gradle.kts'];

/**
 * The SDKs that change their own folder while they build, for a project that uses them: Flutter keeps
 * its cache there, and Android's tools install the platforms a project names. A project without an app
 * yet uses the one it asked for: `emberline-sdk` leaves `<id>.used` in its home.
 */
function changingSdks(home: string, folders: readonly string[]): string[] {
  const used = (id: string) => existsSync(path.join(home, '.emberline-sdk', `${id}.used`));
  const all = [...new Set(folders)].flatMap(foldersIn);
  const flutter = used('flutter') || all.some((folder) => existsSync(path.join(folder, 'pubspec.yaml')));
  const android = flutter || used('android') || all.some((folder) => has(folder, ANDROID));
  return [...(flutter ? ['flutter'] : []), ...(android ? ['android'] : [])];
}

/** What {@link ./project-confine.js} opens and closes for a process of a project with a home of its own. */
export function homeAccess(
  root: string,
  projectId: string,
  folders: readonly string[],
): Required<Pick<Confine, 'write' | 'read' | 'closed'>> | null {
  const home = projectHome(root, projectId);
  const signIns = signInsDir();
  const tools = path.dirname(signIns);
  try {
    if (!existsSync(signIns)) return null;
    mkdirSync(home, { recursive: true });
    takeSettings(home);
    linkAntigravity(home);
    const read = readdirSync(tools, { withFileTypes: true })
      .filter((entry) => entry.isDirectory())
      .map((entry) => path.join(tools, entry.name))
      .filter((folder) => folder !== signIns);
    const sdks = path.join(tools, 'sdk');
    // Where an agent suggests an SDK; core reads what lies there as what an agent wrote.
    const write = [
      path.join(sdks, 'custom/.suggested'),
      ...changingSdks(home, folders).map((id) => path.join(sdks, id)),
    ];
    return {
      write: [home, ...write.filter((folder) => existsSync(folder))],
      read,
      closed: [runnerHome(), tools],
    };
  } catch {
    // A full disk: the project goes on in the runner's home.
    return null;
  }
}

/** The project's home among what a process may write, if it has one. */
export const homeIn = ({ root, write }: Confine): string | undefined =>
  write.find((folder) => path.dirname(folder) === homesDir(root));

/** The variables that lead a process to its project's home. `runnerPath`: the PATH it would inherit. */
export function projectHomeEnv(confine: Confine, runnerPath: string | undefined): Record<string, string> {
  const home = homeIn(confine);
  if (!home) return {};
  const npm = path.join(home, '.npm-global');
  const bin = path.join(home, '.local/bin');
  return {
    HOME: home,
    EMBERLINE_PROJECT_HOME: home,
    NPM_CONFIG_PREFIX: npm,
    PIPX_HOME: path.join(home, '.local/share/pipx'),
    PIPX_BIN_DIR: bin,
    // Java takes the home from the system's list of users, whatever HOME says.
    ...(/\s/.test(home) ? {} : { JAVA_TOOL_OPTIONS: `-Duser.home=${home}` }),
    // After the runner's own programs: an agent's CLI is never one that a project installed.
    ...(runnerPath ? { PATH: `${runnerPath}:${path.join(npm, 'bin')}:${bin}` } : {}),
  };
}
