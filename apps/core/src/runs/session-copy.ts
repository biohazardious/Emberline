/**
 * A copy of Claude Code's saved conversation up to one of its answers, for a branch of a run. The CLI
 * cannot do this itself in a terminal: `--resume-session-at` is ignored without `-p`. The copy is a
 * session of its own that `claude --resume` opens; the original is only read.
 */
import path from 'node:path';
import { conflict } from '../errors.js';
import { execCommand, lastWords, RUNNER_BIN, runnerSystemCommand } from '../command-exec.js';
import { sessionLog, type SignIn } from '../sign-ins.js';

const COPY_TIMEOUT_MS = 30_000;

/**
 * Runs beside the agents, which own the logs (core mounts them read-only). Every line before the answer
 * stays, since parallel tool calls make the conversation more than one chain. `forkedFrom` is the CLI's
 * own mark for a copied line. The agent finds its new folder wherever the old one was named, but for
 * thinking: that is signed, and the model's provider refuses it when it was changed.
 */
const COPY_SCRIPT = `
const fs = require('node:fs');
const path = require('node:path');
const [from, to, session, until, oldFolder, newFolder] = process.argv.slice(1);
const file = fs.openSync(from, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK);
const about = fs.fstatSync(file);
if (!about.isFile() || about.size > 64 * 1024 * 1024) throw new Error('the log is too large');
const entries = [];
for (const line of fs.readFileSync(file, 'utf8').split('\\n')) {
  try {
    const entry = JSON.parse(line);
    if (typeof entry.uuid === 'string' && entry.isSidechain !== true) entries.push(entry);
  } catch {
    // Not a whole line.
  }
}
const isAnswer = (entry) =>
  entry.type === 'assistant' &&
  entry.isApiErrorMessage !== true &&
  Date.parse(entry.timestamp) <= Number(until) &&
  Array.isArray(entry.message?.content) &&
  !entry.message.content.some((part) => part?.type === 'tool_use');
const end = entries.findLastIndex(isAnswer);
if (end < 0) throw new Error('the answer is not in the log');
const moved = (value) => {
  if (typeof value === 'string') return value.replaceAll(oldFolder, newFolder);
  if (Array.isArray(value)) return value.map(moved);
  if (!value || typeof value !== 'object') return value;
  if (value.type === 'thinking' || value.type === 'redacted_thinking') return value;
  return Object.fromEntries(Object.entries(value).map(([key, inner]) => [key, moved(inner)]));
};
const copy = entries.slice(0, end + 1).map((entry) => ({
  ...moved(entry),
  sessionId: session,
  forkedFrom: { sessionId: entry.sessionId, messageUuid: entry.uuid },
}));
fs.mkdirSync(path.dirname(to), { recursive: true });
fs.writeFileSync(to, copy.map((entry) => JSON.stringify(entry) + '\\n').join(''), { flag: 'wx', mode: 0o600 });
`;

/** The folder Claude Code keeps a working directory's sessions in, below its projects folder. */
const sessionsFolder = (cwd: string) => cwd.replace(/[^a-zA-Z0-9]/g, '-');

export interface SessionCopy {
  /** The log of the conversation, as its run has it stored. */
  log: string;
  transcriptsDir: string;
  /** The answer it ends with is the last one before this time. */
  until: Date;
  /** The new conversation's id. */
  session: string;
  worktree: { from: string; to: string };
  /** An existing folder of the project to run in. */
  cwd: string;
  signIn: SignIn | undefined;
}

/** Makes the copy and returns its path; 409 when the conversation cannot be read up to there. */
export async function copySession(copy: SessionCopy): Promise<string> {
  const found = sessionLog(copy.log, copy.transcriptsDir);
  const failed = (why: string) =>
    conflict(`The conversation could not be copied up to this point: ${why}`, 'branch_failed');
  if (!found) throw failed('its log is not there');
  const folder = path.dirname(found.file);
  // Beside the source when the CLI names its folders another way: it finds a session there too, as long
  // as that worktree exists.
  const own =
    path.basename(folder) === sessionsFolder(copy.worktree.from)
      ? path.join(path.dirname(folder), sessionsFolder(copy.worktree.to))
      : folder;
  const to = path.join(own, `${copy.session}.jsonl`);
  const made = await execCommand({
    ...runnerSystemCommand({
      file: RUNNER_BIN.node,
      args: [
        '-e',
        COPY_SCRIPT,
        '--',
        found.file,
        to,
        copy.session,
        String(copy.until.getTime()),
        copy.worktree.from,
        copy.worktree.to,
      ],
      cwd: copy.cwd,
      timeoutMs: COPY_TIMEOUT_MS,
    }),
    ...(copy.signIn ? { signIn: copy.signIn } : {}),
  });
  if (made.timedOut || made.exitCode !== 0) throw failed(lastWords(made) || 'no reason given');
  return to;
}
