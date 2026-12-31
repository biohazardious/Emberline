/** Finds the Emberline run an MCP server works for, when the CLI that started it passes on no environment. */
import { readFileSync } from 'node:fs';

export type RunEnv = Record<string, string | undefined>;

const KEYS = [
  'EMBERLINE_RUN_ID',
  'EMBERLINE_HOOK_TOKEN',
  'EMBERLINE_CORE_URL',
  'EMBERLINE_BROWSER_TOOLS',
  'EMBERLINE_MCP_SERVERS',
] as const;
/** The run's shell is only a few processes up. */
const MAX_PARENTS = 12;

export interface ProcReader {
  environ(pid: number): string;
  stat(pid: number): string;
}

const linuxProc: ProcReader = {
  environ: (pid) => readFileSync(`/proc/${pid}/environ`, 'utf8'),
  stat: (pid) => readFileSync(`/proc/${pid}/stat`, 'utf8'),
};

/** The parent in `/proc/<pid>/stat`: the second field after the name, which may hold spaces and brackets. */
const parentOf = (stat: string): number => Number(stat.slice(stat.lastIndexOf(')') + 2).split(' ')[1]);

/**
 * Codex and others start MCP servers with a cleaned environment. The run's own variables are then read
 * from the nearest parent process that shows them: the CLI, or the shell Emberline started it in (a CLI
 * may keep its own environment unreadable). With none, the server works as outside a run.
 */
export function findRunEnv(
  env: RunEnv = process.env,
  parent: number = process.ppid,
  proc: ProcReader = linuxProc,
): RunEnv {
  if (env.EMBERLINE_RUN_ID && env.EMBERLINE_HOOK_TOKEN && env.EMBERLINE_BROWSER_TOOLS) return env;
  const variables = (pid: number): Map<string, string> => {
    try {
      return new Map(
        proc
          .environ(pid)
          .split('\0')
          .map((line): [string, string] => {
            const at = line.indexOf('=');
            return [line.slice(0, at), line.slice(at + 1)];
          }),
      );
    } catch {
      return new Map();
    }
  };
  let pid = parent;
  try {
    for (let i = 0; i < MAX_PARENTS && pid > 1; i++) {
      const vars = variables(pid);
      if (vars.get('EMBERLINE_RUN_ID') && vars.get('EMBERLINE_HOOK_TOKEN'))
        return { ...env, ...Object.fromEntries(KEYS.map((key) => [key, vars.get(key)])) };
      pid = parentOf(proc.stat(pid));
    }
  } catch {
    // Not Linux.
  }
  return env;
}
