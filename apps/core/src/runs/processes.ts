/**
 * The processes of a run's agent in the runner: which of them work, and which are programs the agent
 * left open. Read from `/proc` beside the agents, as their own user.
 */
import type { SessionInfo } from '@emberline/protocol';
import { execFileChecked, RUNNER_BIN, runnerSystemCommand } from '../command-exec.js';

export interface RunProcess {
  pid: number;
  ppid: number;
  /** When it started, in clock ticks since boot: with the pid, it names one process for good. */
  start: number;
  /** Seconds on a processor, with those of its children that ended. */
  cpu: number;
  /** Bytes read and written. */
  io: number;
  /** Waits for connections on a port. */
  listens: boolean;
  args: string[];
}

/**
 * Prints the processes under the session `argv[1]`, and those of run `argv[2]` that outlived the one
 * that started them: they still have the run's variables.
 */
const LIST_SCRIPT = `
const fs = require('node:fs');
const [root, run] = [Number(process.argv[1]), process.argv[2]];
const read = (pid, name) => { try { return fs.readFileSync('/proc/' + pid + '/' + name, 'latin1'); } catch { return ''; } };
const listening = new Set();
for (const file of ['tcp', 'tcp6'])
  for (const line of read('self', 'net/' + file).split('\\n').slice(1)) {
    const f = line.trim().split(/\\s+/);
    if (f[3] === '0A') listening.add('socket:[' + f[9] + ']');
  }
const all = new Map();
for (const name of fs.readdirSync('/proc')) {
  if (!/^\\d+$/.test(name) || Number(name) === process.pid) continue;
  const stat = read(name, 'stat');
  const f = stat.slice(stat.lastIndexOf(')') + 2).split(' ');
  if (f.length < 20 || f[0] === 'Z') continue;
  all.set(Number(name), { pid: Number(name), ppid: Number(f[1]), start: Number(f[19]), cpu: (Number(f[11]) + Number(f[12]) + Number(f[13]) + Number(f[14])) / 100 });
}
const mine = new Set();
const under = (pid) => { for (let p = pid, i = 0; p > 1 && i < 100; p = all.get(p)?.ppid ?? 0, i++) if (p === root) return true; return false; };
for (const pid of all.keys()) {
  if (under(pid)) mine.add(pid);
  else {
    const env = read(pid, 'environ').split('\\0');
    if (env.includes('EMBERLINE_RUN_ID=' + run) && env.some((v) => v.startsWith('EMBERLINE_HOOK_TOKEN='))) mine.add(pid);
  }
}
const out = [];
for (const pid of mine) {
  const io = /rchar: (\\d+)\\nwchar: (\\d+)/.exec(read(pid, 'io'));
  let listens = false;
  try {
    for (const fd of fs.readdirSync('/proc/' + pid + '/fd')) {
      try { if (listening.has(fs.readlinkSync('/proc/' + pid + '/fd/' + fd))) { listens = true; break; } } catch {}
    }
  } catch {}
  const args = read(pid, 'cmdline').split('\\0').filter(Boolean).slice(0, 40).map((a) => a.slice(0, 200));
  out.push({ ...all.get(pid), io: io ? Number(io[1]) + Number(io[2]) : 0, listens, args });
}
process.stdout.write(JSON.stringify(out));
`;

/**
 * Ends the processes named `pid:start` with all under them, and by force what is still there after a
 * moment. Exits with 1 when one of them is there even then.
 */
const END_SCRIPT = `
const fs = require('node:fs');
const all = () => {
  const found = new Map();
  for (const name of fs.readdirSync('/proc')) {
    if (!/^\\d+$/.test(name)) continue;
    try {
      const stat = fs.readFileSync('/proc/' + name + '/stat', 'latin1');
      const f = stat.slice(stat.lastIndexOf(')') + 2).split(' ');
      if (f[0] !== 'Z') found.set(Number(name), { ppid: Number(f[1]), start: f[19] });
    } catch {}
  }
  return found;
};
const now = all();
const ending = new Map();
for (const arg of process.argv.slice(1)) {
  const [pid, start] = arg.split(':');
  if (now.get(Number(pid))?.start === start) ending.set(Number(pid), start);
}
for (let grew = true; grew; ) {
  grew = false;
  for (const [pid, p] of now)
    if (ending.has(p.ppid) && !ending.has(pid) && pid !== process.pid) { ending.set(pid, p.start); grew = true; }
}
const send = (signal) => {
  const there = all();
  let left = 0;
  for (const [pid, start] of ending)
    if (there.get(pid)?.start === start) { left++; try { process.kill(pid, signal); } catch {} }
  return left;
};
send('SIGTERM');
const until = Date.now() + 4000;
const wait = () => {
  const there = all();
  const left = [...ending].some(([pid, start]) => there.get(pid)?.start === start);
  if (!left) return;
  if (Date.now() > until + 1000) return void (process.exitCode = 1);
  if (Date.now() > until) send('SIGKILL');
  setTimeout(wait, 100);
};
wait();
`;

const nodeScript = (script: string, args: string[]) =>
  execFileChecked(
    runnerSystemCommand({
      file: RUNNER_BIN.node,
      args: ['-e', script, ...args],
      cwd: '/',
      timeoutMs: 15_000,
    }),
  );

export async function listRunProcesses(session: SessionInfo, runId: string): Promise<RunProcess[]> {
  const { stdout } = await nodeScript(LIST_SCRIPT, [String(session.pid), runId]);
  return JSON.parse(stdout) as RunProcess[];
}

export async function endProcesses(processes: readonly RunProcess[]): Promise<void> {
  if (processes.length === 0) return;
  await nodeScript(
    END_SCRIPT,
    processes.map((p) => `${p.pid}:${p.start}`),
  );
}

const base = (path: string) => path.slice(path.lastIndexOf('/') + 1);

/** The agents' command lines, what Emberline starts around them, and their MCP servers. */
const AGENT =
  /^(?:opencode(?:\.exe|-pty)?|opencode2|claude|codex|copilot|agy|aider|tee|emberline[\w.-]*|agy-stream\.mjs)$/;
/** Build tools that stay for the next build. They hold nobody up. */
const BUILD_DAEMON =
  /GradleDaemon|KotlinCompileDaemon|VBCSCompiler|MSBuild\.dll|nodemode:|\badb\b.*\bfork-server\b/;

function isAgent(p: RunProcess, root: RunProcess | undefined): boolean {
  if (root && (p.pid === root.pid || (p.ppid === root.pid && p.args.join('\0') === root.args.join('\0'))))
    return true;
  // The program, or the script an interpreter runs; `npx some-mcp` names it a word later.
  const words = p.args.slice(0, 4).filter((arg) => !arg.startsWith('-') && !/\s/.test(arg));
  return (
    words.slice(0, 2).some((arg) => AGENT.test(base(arg))) || words.some((arg) => /\bmcp\b/i.test(base(arg)))
  );
}

/** The words of a Docker command after `docker` (or `docker-compose`), or null for any other program. */
function dockerWords(p: RunProcess): string[] | null {
  const name = base(p.args[0] ?? '');
  if (name === 'docker-compose') return ['compose', ...p.args.slice(1)];
  return name === 'docker' ? p.args.slice(1) : null;
}

/** A command that shows containers or a log for as long as nobody stops it. */
function staysOpen(p: RunProcess): boolean {
  const docker = dockerWords(p);
  const has = (...options: string[]) => p.args.some((arg) => options.includes(arg.split('=')[0]!));
  if (docker) {
    if (docker.includes('logs')) return has('-f', '--follow');
    // One that ends with its containers runs a job in them.
    if (docker.includes('compose') && docker.includes('up'))
      return !has('-d', '--detach', '--wait', '--abort-on-container-exit', '--exit-code-from');
    return docker[0] === 'run' && has('-p', '--publish', '-P') && !has('-d', '--detach');
  }
  return base(p.args[0] ?? '') === 'tail' && has('-f', '-F', '--follow');
}

/** Whether a Docker command works: what it does happens in the engine, where it cannot be seen. */
export const waitsForDocker = (processes: readonly RunProcess[]): boolean =>
  processes.some((p) => dockerWords(p) !== null);

/**
 * The programs the agent left open, such as a web server, each from the command that started it. Those
 * the agent still waits for come alone when there are any; else those that outlived their command.
 */
export function programsLeftOpen(processes: readonly RunProcess[], sessionPid: number): RunProcess[] {
  const byPid = new Map(processes.map((p) => [p.pid, p]));
  const root = byPid.get(sessionPid);
  const found = new Map<number, { program: RunProcess; held: boolean }>();
  for (const p of processes) {
    if (isAgent(p, root) || BUILD_DAEMON.test(p.args.join(' ')) || !(p.listens || staysOpen(p))) continue;
    let top = p;
    let parent = byPid.get(top.ppid);
    // A number given out anew while the list was read can make two of them each other's parent.
    const seen = new Set([top.pid]);
    while (parent && !seen.has(parent.pid) && !isAgent(parent, root)) {
      seen.add(parent.pid);
      top = parent;
      parent = byPid.get(top.ppid);
    }
    found.set(top.pid, { program: top, held: parent !== undefined });
  }
  const all = [...found.values()];
  return (all.some((f) => f.held) ? all.filter((f) => f.held) : all).map((f) => f.program);
}

/** A program that only waits uses less than this share of a processor. */
const BUSY_SHARE = 0.05;
const BUSY_BYTES_PER_SECOND = 16 * 1024;

/** Whether the processes did real work between the two looks, `seconds` apart. */
export function workedBetween(
  before: readonly RunProcess[],
  after: readonly RunProcess[],
  seconds: number,
  sessionPid: number,
): boolean {
  const known = new Map(before.map((p) => [`${p.pid}:${p.start}`, p]));
  const root = after.find((p) => p.pid === sessionPid);
  let cpu = 0;
  let io = 0;
  for (const p of after) {
    // The wrapper's own look at the changed files, every two seconds, is no work.
    if (root && (p === root || (p.ppid === root.pid && p.args.join('\0') === root.args.join('\0')))) continue;
    const was = known.get(`${p.pid}:${p.start}`);
    cpu += Math.max(0, p.cpu - (was?.cpu ?? 0));
    io += Math.max(0, p.io - (was?.io ?? 0));
  }
  return cpu > seconds * BUSY_SHARE || io > seconds * BUSY_BYTES_PER_SECOND;
}

/** The program in few words, as a person would name it. */
export function programName(p: RunProcess): string {
  const shell = /^(?:ba|da|z)?sh$/.test(base(p.args[0] ?? ''));
  const script = shell ? p.args.findIndex((arg) => /^-\w*c$/.test(arg)) : -1;
  const words =
    script > 0 ? (p.args[script + 1] ?? '') : [base(p.args[0] ?? ''), ...p.args.slice(1)].join(' ');
  const line = words.replace(/\s+/g, ' ').trim();
  return line.length > 80 ? `${line.slice(0, 79)}…` : line;
}
