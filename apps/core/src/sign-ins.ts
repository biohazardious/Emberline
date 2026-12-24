/**
 * Where the agents keep their sign-ins, settings and saved conversations: each agent has a folder of
 * its own in the runner-tools volume, laid out like a home, which the runner's `emberline-signins.mjs`
 * makes and moves the old ones into. A process may open only the folder of the agent it runs
 * ({@link signInAccess}, applied by the runner's bridge); the runner's home stays for everything else.
 *
 * A folder that is not there (the dev stack, a runner image from before 0.19.0, a move that failed)
 * leaves that agent in the runner's home, as before.
 */
import { existsSync } from 'node:fs';
import path from 'node:path';
import { isLocalModel } from '@emberline/protocol';

/** `local`: the logs and settings of runs on the user's own model servers, which hold no sign-in. */
const KEEPERS = ['claude', 'codex', 'copilot', 'antigravity', 'local'] as const;
export type SignIn = (typeof KEEPERS)[number];

/** What a process may open of them: one, or `all` for a terminal of the person's own. */
export type SignInAccess = SignIn | 'all';

const CLAUDE_PROJECTS = path.join('.claude', 'projects');
/** What runs on the user's own model servers log, below the projects folder. */
const LOCAL_LOGS = ['emberline-local', 'emberline-opencode'];

export const signInsDir = (): string =>
  path.join(process.env.EMBERLINE_TOOLS_DIR ?? '/opt/ai-tools', 'signins');

function ownFolder(keeper: SignIn): string | null {
  const own = path.join(signInsDir(), keeper);
  return existsSync(own) ? own : null;
}

/** The home that holds this agent's files: its own folder, or `runnerHome`. */
export const homeOf = (keeper: SignIn, runnerHome: string): string => ownFolder(keeper) ?? runnerHome;

/** The folder a run or question of this agent needs. Aider signs in with keys alone, so it needs none. */
export function signInFor(agent: string, model?: string | null): SignIn | undefined {
  if (agent === 'opencode' || isLocalModel(model)) return 'local';
  return KEEPERS.find((keeper) => keeper === agent);
}

/** What a process gets with a sign-in: the variables that lead its CLI there, and the folders it may open. */
export function signInAccess(access: SignInAccess | undefined): {
  env: Record<string, string>;
  /** The folder with every agent's, closed to the process but for `open`; null: there is none. */
  closed: string | null;
  open: string[];
} {
  const root = signInsDir();
  const env: Record<string, string> = {};
  const open: string[] = [];
  for (const keeper of KEEPERS) {
    const own = access === keeper || access === 'all' ? ownFolder(keeper) : null;
    if (!own) continue;
    open.push(own);
    if (keeper === 'claude') env.CLAUDE_CONFIG_DIR = path.join(own, '.claude');
    if (keeper === 'codex') env.CODEX_HOME = path.join(own, '.codex');
    if (keeper === 'copilot') env.COPILOT_HOME = path.join(own, '.copilot');
    if (keeper === 'local') env.EMBERLINE_LOCAL_HOME = own;
    // agy has no variable for its folder. In a terminal for everything its wrapper sets the home.
    if (keeper === 'antigravity' && access === keeper) env.HOME = own;
  }
  return { env, closed: access !== 'all' && existsSync(root) ? root : null, open };
}

/**
 * Where a session log is now, and the projects folder it must stay in. `logged`: its path as the agent
 * reported it, which for a run from before the move names the runner's home. Null for anything but a
 * `.jsonl` file in one of the projects folders (S9: the path arrives in a hook payload the agent
 * writes, so no `/dev/zero` and no files elsewhere). `root`: the projects folder in the runner's home.
 */
export function sessionLog(logged: string, root: string): { file: string; root: string } | null {
  if (!path.isAbsolute(logged) || !logged.endsWith('.jsonl') || path.normalize(logged) !== logged)
    return null;
  for (const keeper of ['claude', 'local'] as const) {
    const own = ownFolder(keeper);
    const projects = own && path.join(own, CLAUDE_PROJECTS);
    if (projects && logged.startsWith(`${projects}/`)) return { file: logged, root: projects };
  }
  if (!logged.startsWith(`${root}/`)) return null;
  const rel = path.relative(root, logged);
  const own = ownFolder(LOCAL_LOGS.includes(rel.split('/')[0]!) ? 'local' : 'claude');
  if (!own) return { file: logged, root };
  const projects = path.join(own, CLAUDE_PROJECTS);
  return { file: path.join(projects, rel), root: projects };
}
