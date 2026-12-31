/** A folder of its own for an agent CLI that answers one question. */
import { randomUUID } from 'node:crypto';
import { execCommand, lastWords, RUNNER_BIN, runnerSystemCommand } from '../command-exec.js';

const MAX_FILES = 300;
const PREPARE_TIMEOUT_MS = 30_000;
/** Beside the copies: the path of each, for a CLI that cannot list a folder. */
export const LIST_NAME = 'files-in-this-folder.txt';

/**
 * Runs in the project's folder, as the agents' user. Copies plain files only, under the names they
 * have there: no links, nothing reached through one, nothing the agents take settings or rules from.
 */

const COPY_SCRIPT = `
const fs = require('node:fs');
const path = require('node:path');
const [folder, extra, ...names] = process.argv.slice(1);
const root = fs.realpathSync('.');
const RULES = /^(agents|claude|gemini|copilot-instructions)(\\..+)?\\.md$/i;
let room = 20 * 1024 * 1024;
const copied = [];
fs.mkdirSync(folder, { mode: 0o700 });
for (const name of names) {
  try {
    const parts = name.split('/');
    if (name !== extra && parts.some((part) => part.startsWith('.') || RULES.test(part))) continue;
    const from = path.join(root, name);
    if (!from.startsWith(root + path.sep) || fs.realpathSync(from) !== from) continue;
    const to = path.join(folder, name);
    const file = fs.openSync(from, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK);
    try {
      const about = fs.fstatSync(file);
      if (!about.isFile() || about.size > room || (name !== extra && about.size > 1024 * 1024)) continue;
      fs.mkdirSync(path.dirname(to), { recursive: true });
      fs.writeFileSync(to, fs.readFileSync(file), { flag: 'wx', mode: 0o600 });
      room -= about.size;
      copied.push(name);
    } finally {
      fs.closeSync(file);
    }
  } catch {
    // A deleted file, or one that cannot be read: the diff has its changes.
  }
}
try {
  fs.writeFileSync(path.join(folder, '${LIST_NAME}'), copied.join('\\n') + '\\n', { flag: 'wx', mode: 0o600 });
} catch {
  // The project has a file of this name.
}
`;

export interface Copies {
  /** Files of the project, by their paths in it. */
  files: readonly string[];
  /** One of Emberline's own beside them, which is copied whatever its name. */
  extra?: string;
  /** How many of them at most. */
  max?: number;
}

/** Runs `use` in a new folder of the runner that holds these copies, and deletes it afterwards. */
export async function inOwnFolder<T>(
  cwd: string,
  { files, extra, max = MAX_FILES }: Copies,
  use: (folder: string) => Promise<T>,
): Promise<T> {
  const folder = `/tmp/emberline-${randomUUID()}`;
  const names = [...(extra ? [extra] : []), ...files.slice(0, max)];
  try {
    const made = await execCommand(
      runnerSystemCommand({
        file: RUNNER_BIN.node,
        args: ['-e', COPY_SCRIPT, '--', folder, extra ?? '', ...names],
        cwd,
        timeoutMs: PREPARE_TIMEOUT_MS,
      }),
    );
    if (made.timedOut || made.exitCode !== 0)
      throw new Error(`its folder could not be made: ${lastWords(made) || 'no reason given'}`);
    return await use(folder);
  } finally {
    // From here, not by the command itself: one that takes too long is killed with all it started.
    await execCommand(
      runnerSystemCommand({ file: RUNNER_BIN.rm, args: ['-rf', '--', folder], cwd: '/' }),
    ).catch(() => undefined);
  }
}
