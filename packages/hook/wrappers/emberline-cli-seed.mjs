#!/usr/bin/env node
/**
 * Usage: emberline-cli-seed.mjs <agent>
 *
 * Merges the config entries that pre-answer a CLI's first-run questions into the folder it keeps them in
 * before an Emberline run starts it: questions an unattended run can never answer (folder trust,
 * update offers, auth-method pickers). Only missing values are added; the user's own choices and
 * every other key are kept. Files that cannot be parsed are left alone. Writes are atomic.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const home = process.env.HOME || os.homedir();
const agent = process.argv[2];
const copilotHome = process.env.COPILOT_HOME?.trim() || path.join(home, '.copilot');

/** Reads a JSON (or JSONC with leading `//` comment lines) file: { head, data }, or null if unusable. */
function read(file) {
  if (!fs.existsSync(file)) return { head: '', data: {} };
  try {
    const lines = fs.readFileSync(file, 'utf8').split('\n');
    let i = 0;
    while (i < lines.length && /^\s*(\/\/.*)?$/.test(lines[i])) i++;
    const head = lines.slice(0, i).join('\n');
    const body = lines.slice(i).join('\n').trim();
    const data = body ? JSON.parse(body) : {};
    if (!data || typeof data !== 'object' || Array.isArray(data)) return null;
    return { head: head ? `${head}\n` : '', data };
  } catch {
    return null;
  }
}

function write(file, head, data) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.emberline-${process.pid}.tmp`;
  fs.writeFileSync(tmp, `${head}${JSON.stringify(data, null, 2)}\n`, { mode: 0o600 });
  fs.renameSync(tmp, file);
}

/** Sets `value` at `keys` unless something is already there. Returns whether it changed. */
function ensure(data, keys, value) {
  let node = data;
  for (const key of keys.slice(0, -1)) {
    if (!node[key] || typeof node[key] !== 'object' || Array.isArray(node[key])) {
      if (node[key] !== undefined) return false;
      node[key] = {};
    }
    node = node[key];
  }
  const last = keys[keys.length - 1];
  if (node[last] !== undefined) return false;
  node[last] = value;
  return true;
}

function seed(file, apply) {
  const current = read(file);
  if (!current) return;
  if (apply(current.data)) write(file, current.head, current.data);
}

if (agent === 'antigravity') {
  // agy has no flag for MCP servers, only this file for all its sessions. The servers find the run they
  // are started in and serve none of these tools outside one. Their names are Emberline's.
  const browser = process.env.EMBERLINE_BROWSER_TOOLS === '1';
  const tools = Boolean(process.env.EMBERLINE_MCP_SERVERS);
  if (browser || tools)
    seed(path.join(home, '.gemini', 'config', 'mcp_config.json'), (data) => {
      const servers = data.mcpServers ?? {};
      if (typeof servers !== 'object' || Array.isArray(servers)) return false;
      const wanted = {
        ...(browser
          ? {
              emberline_browser: { command: 'emberline-browser-mcp', args: [] },
              emberline: { command: 'emberline-mcp', args: ['--cli'] },
            }
          : {}),
        ...(tools ? { emberline_tools: { command: 'emberline-tools-mcp', args: [] } } : {}),
      };
      if (Object.entries(wanted).every(([k, v]) => JSON.stringify(servers[k]) === JSON.stringify(v)))
        return false;
      data.mcpServers = { ...servers, ...wanted };
      return true;
    });
  // agy asks "Do you trust the contents of this project?" for every new folder (an exact-path list;
  // /workspaces does not cover its subfolders) before an interactive session. Trust this run's
  // worktree, and drop entries of run worktrees that are gone so the list does not grow forever.
  const cwd = process.cwd();
  seed(path.join(home, '.gemini', 'antigravity-cli', 'settings.json'), (data) => {
    const current = Array.isArray(data.trustedWorkspaces) ? data.trustedWorkspaces : [];
    const kept = current.filter(
      (entry) =>
        typeof entry !== 'string' || !entry.startsWith('/workspaces/.worktrees/') || fs.existsSync(entry),
    );
    const next = kept.includes(cwd) ? kept : [...kept, cwd];
    const trustChanged = !(next.length === current.length && next.every((entry, i) => entry === current[i]));
    if (trustChanged) data.trustedWorkspaces = next;
    // AI credits (paid, after the subscription quota) are chosen per route; Emberline owns the key.
    let credits = false;
    const wanted = process.env.EMBERLINE_USE_CREDITS;
    if ((wanted === '1' || wanted === '0') && data.useG1Credits !== (wanted === '1')) {
      data.useG1Credits = wanted === '1';
      credits = true;
    }
    return trustChanged || credits;
  });
}

if (agent === 'copilot') {
  // Copilot asks to trust every new folder; all workspaces and run worktrees live under /workspaces.
  seed(path.join(copilotHome, 'config.json'), (data) => {
    const folders = Array.isArray(data.trustedFolders) ? data.trustedFolders : [];
    if (folders.includes('/workspaces')) return false;
    data.trustedFolders = [...folders, '/workspaces'];
    return true;
  });
  seed(path.join(copilotHome, 'settings.json'), (data) => {
    let changed = ensure(data, ['banner'], 'never');
    changed = ensure(data, ['showTipsOnStartup'], false) || changed;
    return ensure(data, ['autoUpdate'], false) || changed;
  });
}
