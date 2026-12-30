/**
 * When each agent was last signed in, told from its sign-in itself: a CLI keeps its files when a
 * sign-in expires, so their being there says nothing. Kept per way to pay (login or API key), so work
 * that stopped on one never goes on because the other works. Only a digest is stored.
 */
import { createHash } from 'node:crypto';
import { readdirSync } from 'node:fs';
import path from 'node:path';
import { AgentId, type Credential } from '@emberline/protocol';
import { type Db, getSetting, setSetting } from '../db/index.js';
import { fileMemo } from '../file-memo.js';
import { homeOf } from '../sign-ins.js';
import {
  getProviderEnvFromSettings,
  hasClaudeTokens,
  hasCodexLogin,
  hasCopilotLogin,
  hasNonEmptyAntigravitySecrets,
} from './settings.js';

const SIGN_INS_KEY = 'agents.signIns';

/** `changedAt`: ms; 0 for the sign-in found first, which nobody made just now. */
type Stored = Record<string, { digest: string; changedAt: number }>;

/** The sign-in a route uses: agy's credits belong to its login. */
export const signInOf = (agent: string, credential: string): string =>
  `${agent}:${credential === 'api_key' ? 'api_key' : 'login'}`;

/** The files that hold each agent's login; null while it has none. */
function loginFiles(agent: AgentId, runnerHome: string): string[] | null {
  const under = (home: string, ...names: string[]) => names.map((name) => path.join(home, name));
  if (agent === 'claude') {
    const home = homeOf('claude', runnerHome);
    return hasClaudeTokens(home) ? under(home, '.claude/.credentials.json') : null;
  }
  if (agent === 'codex') {
    const home = homeOf('codex', runnerHome);
    return hasCodexLogin(home) ? under(home, '.codex/auth.json') : null;
  }
  if (agent === 'copilot') {
    const home = homeOf('copilot', runnerHome);
    return hasCopilotLogin(home, runnerHome)
      ? [...under(home, '.copilot/config.json'), ...under(runnerHome, '.config/gh/hosts.yml')]
      : null;
  }
  if (agent === 'antigravity') {
    const home = homeOf('antigravity', runnerHome);
    if (!hasNonEmptyAntigravitySecrets(home)) return null;
    const dir = path.join(home, '.gemini/antigravity-cli');
    let names: string[] = [];
    try {
      names = readdirSync(dir).filter(
        (n) => /^antigravity-oauth-token[^.]*$/.test(n) && !n.endsWith('-session'),
      );
    } catch {
      // an older agy keeps it elsewhere
    }
    return [...under(dir, ...names.sort()), ...under(home, '.config/antigravity/plugin-secrets.json')];
  }
  return null;
}

/** What of a file is the sign-in: a CLI also writes counters and settings into some of them. */
function secretPart(raw: string, file: string): string {
  try {
    const json = JSON.parse(
      raw
        .split('\n')
        .filter((line) => !line.trimStart().startsWith('//'))
        .join('\n'),
    ) as Record<string, unknown>;
    if (file.endsWith('.credentials.json')) {
      const { accessToken, refreshToken } = (json.claudeAiOauth ?? {}) as Record<string, unknown>;
      return JSON.stringify([accessToken, refreshToken]);
    }
    if (file.endsWith('.copilot/config.json'))
      return JSON.stringify(
        [
          'loggedInUsers',
          'lastLoggedInUser',
          'authTokens',
          'logged_in_users',
          'last_logged_in_user',
          'copilot_tokens',
        ].map((key) => json[key]),
      );
  } catch {
    // not JSON
  }
  return raw;
}

/** Read again only when the file changed: this is asked every few seconds. */
const secretOf = fileMemo(secretPart, '');

const digest = (text: string) => createHash('sha256').update(text).digest('hex').slice(0, 32);

function currentSignIns(db: Db): Record<string, string> {
  const runnerHome = process.env.EMBERLINE_RUNNER_HOME ?? '/home/node';
  const found: Record<string, string> = {};
  for (const agent of AgentId.options) {
    const files = loginFiles(agent, runnerHome);
    if (files) {
      const parts = files.map(secretOf);
      if (parts.some(Boolean)) found[signInOf(agent, 'login')] = digest(parts.join('\n'));
    }
    const env = Object.values(getProviderEnvFromSettings(db, agent, 'api_key' satisfies Credential));
    if (env.some(Boolean)) found[signInOf(agent, 'api_key')] = digest(env.join('\n'));
  }
  return found;
}

/** Looks at every sign-in and notes the ones that are new; returns when each that works now changed. */
export function watchSignIns(db: Db, now = Date.now()): Map<string, number> {
  const before = getSetting<Stored>(db, SIGN_INS_KEY);
  const stored: Stored = { ...before };
  const current = currentSignIns(db);
  let changed = !before;
  for (const [key, value] of Object.entries(current)) {
    if (stored[key]?.digest === value) continue;
    stored[key] = { digest: value, changedAt: before ? now : 0 };
    changed = true;
  }
  if (changed) setSetting(db, SIGN_INS_KEY, stored);
  return new Map(Object.keys(current).map((key) => [key, stored[key]!.changedAt]));
}
