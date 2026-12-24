#!/usr/bin/env node
/**
 * Usage: emberline-signins.mjs <runner home> <tools folder>
 *
 * Gives each agent a folder of its own, `<tools folder>/signins/<agent>`, laid out like a home, and
 * moves its sign-in, settings and saved conversations out of the runner's home into it. Core starts
 * each agent with only its own folder open (apps/core/src/sign-ins.ts). Run by the runner's entrypoint
 * as the agents' user, before anything else starts.
 *
 * - An agent's folder appears whole or not at all: it is copied beside its place and then renamed. When
 *   that fails (a full disk), its files stay where they were and core goes on using them there.
 * - Only an agent without a folder is moved. What lies in the home later is never taken: another agent
 *   could have put it there.
 * - The old copy is deleted, since a sign-in is renewed in one place only, and a link is left for an
 *   older Emberline that reads the runner's home.
 */
import { spawnSync } from 'node:child_process';
import {
  chmodSync,
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readlinkSync,
  renameSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import path from 'node:path';

const [home, tools] = process.argv.slice(2);
if (!home || !tools) {
  console.error('usage: emberline-signins.mjs <runner home> <tools folder>');
  process.exit(2);
}
const root = path.join(tools, 'signins');

/** Claude Code's copies of ~/.claude.json, which name the account and can hold its key. */
const claudeCopies = readdirSync(home).filter((name) => /^\.claude\.json\.(backup|corrupted)/.test(name));

/**
 * What each agent keeps, as [in the runner's home, in its own folder]. `local` is what runs on the
 * user's own model servers log; it comes first, because it lies inside Claude's.
 */
const KEPT = {
  local: ['emberline-local', 'emberline-opencode'].map((name) => {
    const logs = path.join('.claude', 'projects', name);
    return [logs, logs];
  }),
  claude: [
    ['.claude', '.claude'],
    // Beside the credentials file in a settings folder of its own (CLAUDE_CONFIG_DIR).
    ...['.claude.json', ...claudeCopies].map((name) => [name, path.join('.claude', name)]),
  ],
  codex: [['.codex', '.codex']],
  copilot: [['.copilot', '.copilot']],
  antigravity: [
    ['.gemini', '.gemini'],
    [path.join('.config', 'antigravity'), path.join('.config', 'antigravity')],
  ],
};

const lstat = (file) => lstatSync(file, { throwIfNoEntry: false });

/** Dates, modes and links as they are; what the old place itself links to is copied. */
function copy(from, to) {
  mkdirSync(path.dirname(to), { recursive: true });
  const run = spawnSync('/usr/bin/cp', ['-aH', '--', from, to], { encoding: 'utf8' });
  if (run.status !== 0) throw new Error(run.stderr?.trim().split('\n')[0] || `could not copy ${from}`);
}

/** Leaves links in place of what was copied. Repeated on the next start when it is cut short. */
function link(agent, own) {
  for (const [from, to] of KEPT[agent]) {
    const old = path.join(home, from);
    const target = path.join(own, to);
    if (lstat(old)) rmSync(old, { recursive: true, force: true });
    mkdirSync(path.dirname(old), { recursive: true });
    symlinkSync(target, old);
  }
}

function move(agent) {
  const own = path.join(root, agent);
  // There from before the folder is, until its links are: only then is the old copy still to be deleted.
  const unfinished = path.join(root, `.${agent}.unfinished`);
  const partial = path.join(root, `.${agent}.partial`);
  rmSync(partial, { recursive: true, force: true });
  if (!lstat(own)) {
    mkdirSync(partial, { mode: 0o700 });
    for (const [from, to] of KEPT[agent]) {
      const old = path.join(home, from);
      if (existsSync(old)) {
        console.log(`runner: moving ${old} to ${path.join(own, to)}`);
        copy(old, path.join(partial, to));
      } else mkdirSync(path.dirname(path.join(partial, to)), { recursive: true });
    }
    // The folders themselves are there from the start: a CLI told of one that is missing can refuse.
    for (const name of { claude: ['.claude'], codex: ['.codex'], copilot: ['.copilot'] }[agent] ?? [])
      mkdirSync(path.join(partial, name), { recursive: true });
    chmodSync(partial, 0o700);
    writeFileSync(unfinished, '');
    renameSync(partial, own);
  }
  if (lstat(unfinished)) {
    link(agent, own);
    rmSync(unfinished);
  }
}

mkdirSync(root, { recursive: true });
// Links of ours to folders that are gone, deleted with the tools volume: the agent starts afresh.
for (const [agent, kept] of Object.entries(KEPT))
  for (const [from] of lstat(path.join(root, agent)) ? [] : kept) {
    const old = path.join(home, from);
    if (lstat(old)?.isSymbolicLink() && !existsSync(old) && readlinkSync(old).startsWith(`${root}/`))
      rmSync(old);
  }
let failed = false;
for (const agent of Object.keys(KEPT)) {
  try {
    move(agent);
  } catch (error) {
    failed = true;
    rmSync(path.join(root, `.${agent}.partial`), { recursive: true, force: true });
    console.error(`runner: could not give ${agent} a sign-in folder of its own: ${error.message}`);
  }
}
process.exit(failed ? 1 : 0);
