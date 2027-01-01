/** Factory settings, provider keys and auth detection, persona to agent/model/MCP routing. */
import { existsSync, readdirSync, statSync } from 'node:fs';
import path from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { fileMemo } from '../file-memo.js';
import { readPrFeedbackSettings } from '../forge/pr-settings.js';
import { homeOf } from '../sign-ins.js';
import {
  AgentId,
  AgentModelId,
  type AgentPersona,
  type BuiltinPersona,
  coerceModelForProvider,
  pickModelForProvider,
  CommitIdentity,
  DEFAULT_COMMIT_IDENTITY,
  type Credential,
  DEFAULT_MCP_SERVERS,
  FORMER_MCP_SERVERS,
  DEFAULT_SKILL_PLUGINS,
  FactorySettings,
  getModelsForProvider,
  isLocalModel,
  isModelValidForProvider,
  keyIsDefault,
  MAX_ROUTES,
  type McpServerEntry,
  type Persona,
  PersonaRouteMap,
  PROJECT_GATE_KEYS,
  ProjectRoutesBody,
  PROVIDER_REGISTRY,
  PROVIDER_RUNTIME,
  type ProjectGateOverrides,
  type QuotaPolicy,
  type Route,
  sameRoute,
  selectProviderModelByRank,
  type SkillPluginEntry,
  UpdateFactorySettingsBody,
} from '@emberline/protocol';
import type { McpServerSpec } from '@emberline/adapter-sdk';
import { type Db, getSetting, setSetting } from '../db/index.js';
import { withLocalModel } from '../endpoints/local-only.js';
import { localRoute } from '../endpoints/store.js';
import { HttpError } from '../errors.js';
import { readProjectSettings, writeProjectSettings } from '../db/project-settings.js';
import { readPersonas } from './personas.js';
import { TYPESCRIPT_SKILL } from './typescript.js';

// --- F7 & F10: Unified Factory Settings & Multi-Provider Routing ------------

const FACTORY_SETTINGS_KEY = 'factory.settings';
const FACTORY_KEYS_KEY = 'factory.providerKeys';

interface StoredProviderKeys {
  anthropicApiKey?: string | null;
  openaiApiKey?: string | null;
  geminiApiKey?: string | null;
}

type StoredRoute = { agent?: string; model?: string; credential?: string };

/** What `factory.settings` holds: the 0.2 chains, plus the 0.1.x per-persona fields until they are rewritten. */
type StoredFactorySettings = Partial<Omit<FactorySettings, 'personaRoutes' | 'quotaPolicy'>> & {
  personaRoutes?: Partial<Record<AgentPersona, StoredRoute[]>>;
  quotaPolicy?: Partial<QuotaPolicy>;
  quotaAutoDowngrade?: boolean;
  personaAgents?: Partial<Record<AgentPersona, AgentId>>;
  personaModels?: Partial<Record<AgentPersona, AgentModelId>>;
};

/** The stored provider keys, opened in memory (sealed at rest). */
function readProviderKeys(db: Db): StoredProviderKeys {
  return getSetting<StoredProviderKeys>(db, FACTORY_KEYS_KEY) ?? {};
}

/** The API keys Emberline holds or was started with: text shown to a person must not repeat them. */
export function providerKeySecrets(db: Db): string[] {
  const keys = readProviderKeys(db);
  return [
    keys.anthropicApiKey,
    keys.openaiApiKey,
    keys.geminiApiKey,
    process.env.ANTHROPIC_API_KEY,
    process.env.OPENAI_API_KEY,
    process.env.GEMINI_API_KEY,
    process.env.GOOGLE_API_KEY,
  ].filter((key): key is string => Boolean(key));
}

/** Which stored API keys each agent may see; aider talks to any vendor, copilot uses none of them. */
const PROVIDER_KEY_ACCESS: Record<AgentId, readonly ('anthropic' | 'openai' | 'gemini')[]> = {
  claude: ['anthropic'],
  codex: ['openai'],
  antigravity: ['gemini'],
  aider: ['anthropic', 'openai', 'gemini'],
  copilot: [],
  opencode: [],
};

export const DEFAULT_PERSONA_MODELS: Record<BuiltinPersona, AgentModelId> = {
  product_owner: 'fable',
  architect: 'fable',
  ui_ux: 'opus',
  coder: 'opus',
  dba: 'opus',
  qa: 'sonnet',
  security: 'opus',
};

/** The Claude model a persona starts on when nobody chose one. */
const defaultModelOf = (persona: Pick<Persona, 'id' | 'strength'>): AgentModelId =>
  DEFAULT_PERSONA_MODELS[persona.id as BuiltinPersona] ??
  selectProviderModelByRank('claude', persona.strength);

/** Keeps a chain usable: enabled providers only, valid model and credential, no duplicates, at most MAX_ROUTES. */
function normalizeChain(
  chain: readonly StoredRoute[],
  persona: AgentPersona,
  enabled: ReadonlySet<string>,
  fallback: Route,
): Route[] {
  const out: Route[] = [];
  for (const step of chain) {
    const agent = AgentId.safeParse(step.agent);
    if (!agent.success || !enabled.has(agent.data)) continue;
    const model = coerceModelForProvider(
      agent.data,
      AgentModelId.safeParse(step.model).data ?? 'auto',
      persona,
    );
    const allowed = PROVIDER_RUNTIME[agent.data].credentials;
    const credential = allowed.includes(step.credential as Credential)
      ? (step.credential as Credential)
      : allowed[0]!;
    const route: Route = { agent: agent.data, model, credential };
    if (!out.some((r) => sameRoute(r, route))) out.push(route);
    if (out.length === MAX_ROUTES) break;
  }
  return out.length > 0 ? out : [fallback];
}

/** Whether today's runs of `agent` get a stored key (then a migrated route keeps using it). */
function keyStoredFor(agent: AgentId, keys: StoredProviderKeys): boolean {
  // An old run's agent may be one this core no longer knows (Gemini CLI).
  const access = PROVIDER_KEY_ACCESS[agent] ?? [];
  return (
    (access.includes('anthropic') && Boolean(keys.anthropicApiKey)) ||
    (access.includes('openai') && Boolean(keys.openaiApiKey)) ||
    (access.includes('gemini') && Boolean(keys.geminiApiKey))
  );
}

/** The credential today's runs of `agent` use: the stored key when it has one, else the CLI login ({@link keyIsDefault}). */
function defaultCredential(agent: AgentId, keys: StoredProviderKeys): Credential {
  const allowed = PROVIDER_RUNTIME[agent]?.credentials ?? ['login'];
  return keyIsDefault(agent) && keyStoredFor(agent, keys) ? 'api_key' : allowed[0]!;
}

/** 0.1.x stored one agent + model per persona (and a Claude auto-downgrade switch). */
function legacyChain(
  persona: Persona,
  raw: StoredFactorySettings,
  keys: StoredProviderKeys,
  defaultAgent: AgentId,
): StoredRoute[] {
  const agent = raw.personaAgents?.[persona.id] ?? defaultAgent;
  const model =
    raw.personaModels?.[persona.id] ?? pickModelForProvider(agent, defaultModelOf(persona), persona.id);
  const credential: Credential = PROVIDER_RUNTIME[agent] ? defaultCredential(agent, keys) : 'login';
  const chain: StoredRoute[] = [{ agent, model, credential }];
  if ((raw.quotaAutoDowngrade ?? true) && agent === 'claude' && (model === 'fable' || model === 'opus')) {
    chain.push({ agent, model: selectProviderModelByRank('claude', 3), credential });
  }
  return chain;
}

/** The persona's chain as it is stored, also with the steps of agents that are turned off now. */
const storedChain = (
  persona: Persona,
  raw: StoredFactorySettings,
  keys: StoredProviderKeys,
  defaultAgent: AgentId,
): StoredRoute[] => raw.personaRoutes?.[persona.id] ?? legacyChain(persona, raw, keys, defaultAgent);

/**
 * Antigravity is signed in when one of agy's sign-in files is there and not empty: exactly what
 * the agy wrapper (packages/hook/wrappers/agy) checks before it runs agy. Anything more lenient
 * would show a signed-in card for runs that exit 41 "not signed in". The token file's name has
 * changed between agy versions (`antigravity-oauth-token`, then `…-unified`), so any suffix counts,
 * except the `-session` marker beside it and temporary or lock files (`.tmp`).
 */
export function hasNonEmptyAntigravitySecrets(home: string): boolean {
  const nonEmpty = (file: string) => {
    try {
      return statSync(file).size > 0;
    } catch {
      return false;
    }
  };
  const cliDir = path.join(home, '.gemini', 'antigravity-cli');
  let names: string[] = [];
  try {
    names = readdirSync(cliDir);
  } catch {
    // no agy home yet
  }
  return (
    names.some(
      (name) =>
        /^antigravity-oauth-token[^.]*$/.test(name) &&
        !name.endsWith('-session') &&
        nonEmpty(path.join(cliDir, name)),
    ) || nonEmpty(path.join(home, '.config', 'antigravity', 'plugin-secrets.json'))
  );
}

/**
 * A Claude login is an OAuth token in ~/.claude/.credentials.json (a Claude account), or the API key
 * an Anthropic Console login keeps as `primaryApiKey` in ~/.claude.json. The credentials file and
 * ~/.claude.json's `oauthAccount` both stay behind after a logout or a failed refresh, with the
 * tokens emptied, so neither counts on its own.
 */
export function hasClaudeTokens(home: string): boolean {
  if (hasOauthTokens(path.join(home, '.claude', '.credentials.json'))) return true;
  // With a settings folder of its own (sign-ins.ts), Claude Code keeps that file in it.
  return [path.join(home, '.claude.json'), path.join(home, '.claude', '.claude.json')].some(hasPrimaryApiKey);
}

const filled = (v: unknown) => typeof v === 'string' && v.trim().length > 0;
const parseObject = (text: string): Record<string, unknown> | null => {
  const parsed: unknown = JSON.parse(text);
  return parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : null;
};
// Every start check and every settings read asks for these, and they rarely change.
const hasOauthTokens = fileMemo((text) => {
  const oauth = parseObject(text)?.claudeAiOauth as
    { accessToken?: unknown; refreshToken?: unknown } | null | undefined;
  return Boolean(oauth) && (filled(oauth?.accessToken) || filled(oauth?.refreshToken));
}, false);
const hasPrimaryApiKey = fileMemo((text) => filled(parseObject(text)?.primaryApiKey), false);

/** Copilot CLI creates ~/.copilot on its first start, signed in or not. A login is a user recorded in
 * its config (the token itself sits in the credential store or that config), or a gh CLI token, which
 * stays in the runner's home. */
export function hasCopilotLogin(home: string, runnerHome = home): boolean {
  return (
    hasCopilotUser(path.join(home, '.copilot', 'config.json')) ||
    hasGhToken(path.join(runnerHome, '.config', 'gh', 'hosts.yml'))
  );
}

const hasCopilotUser = fileMemo((raw) => {
  // The file starts with `//` comment lines.
  const json = raw
    .split('\n')
    .filter((line) => !line.trimStart().startsWith('//'))
    .join('\n');
  const config = JSON.parse(json) as Record<string, unknown>;
  // Copilot CLI 1.0 writes `loggedInUsers`, `lastLoggedInUser` and (without a credential store)
  // `authTokens`; older versions wrote the snake_case names.
  const nonEmpty = (v: unknown) =>
    Array.isArray(v) ? v.length > 0 : Boolean(v && typeof v === 'object' && Object.keys(v).length > 0);
  return [
    config.loggedInUsers,
    config.lastLoggedInUser,
    config.authTokens,
    config.logged_in_users,
    config.last_logged_in_user,
    config.copilot_tokens,
  ].some(nonEmpty);
}, false);

const hasGhToken = fileMemo((text) => /oauth_token:\s*\S+/.test(text), false);

/** Codex keeps its login, ChatGPT or API key, in `~/.codex/auth.json`. */
export function hasCodexLogin(home: string): boolean {
  return existsSync(path.join(home, '.codex', 'auth.json'));
}

function detectRunnerProviderAuth(params: {
  anthropicKeyConfigured: boolean;
  openaiKeyConfigured: boolean;
  geminiKeyConfigured: boolean;
}) {
  // The runner's home, mounted read-only into core at the same path.
  const home = process.env.EMBERLINE_RUNNER_HOME ?? '/home/node';
  const claudeOAuth = hasClaudeTokens(homeOf('claude', home));
  const antigravityOAuth = hasNonEmptyAntigravitySecrets(homeOf('antigravity', home));
  const codexOAuth = hasCodexLogin(homeOf('codex', home));
  const copilotOAuth = hasCopilotLogin(homeOf('copilot', home), home);

  return {
    claude: claudeOAuth
      ? {
          authenticated: true,
          method: 'oauth_cli' as const,
          label: 'Claude OAuth Active',
          cliInstalled: true,
          loginCommandHint: 'claude login',
        }
      : params.anthropicKeyConfigured
        ? {
            authenticated: true,
            method: 'api_key' as const,
            label: 'Anthropic API Key',
            cliInstalled: true,
            loginCommandHint: 'claude login',
          }
        : {
            authenticated: false,
            method: 'none' as const,
            label: 'OAuth Login or API Key',
            cliInstalled: true,
            loginCommandHint: 'claude login',
          },
    antigravity: antigravityOAuth
      ? {
          authenticated: true,
          method: 'oauth_cli' as const,
          label: 'Google Account OAuth',
          cliInstalled: true,
          loginCommandHint: 'agy login',
        }
      : {
          authenticated: false,
          method: 'none' as const,
          label: 'Google OAuth (No Key Needed)',
          cliInstalled: true,
          loginCommandHint: 'agy login',
        },
    codex: codexOAuth
      ? {
          authenticated: true,
          method: 'oauth_cli' as const,
          label: 'ChatGPT / Codex OAuth',
          cliInstalled: true,
          loginCommandHint: 'codex login --device-auth',
        }
      : params.openaiKeyConfigured
        ? {
            authenticated: true,
            method: 'api_key' as const,
            label: 'OpenAI API Key',
            cliInstalled: true,
            loginCommandHint: 'codex login --device-auth',
          }
        : {
            authenticated: false,
            method: 'none' as const,
            label: 'ChatGPT OAuth or API Key',
            cliInstalled: true,
            loginCommandHint: 'codex login --device-auth',
          },
    copilot: copilotOAuth
      ? {
          authenticated: true,
          method: 'oauth_cli' as const,
          label: 'GitHub OAuth Active',
          cliInstalled: true,
          loginCommandHint: 'copilot login --device-code',
        }
      : {
          authenticated: false,
          method: 'none' as const,
          label: 'GitHub OAuth Login',
          cliInstalled: true,
          loginCommandHint: 'copilot login --device-code',
        },
    aider:
      params.anthropicKeyConfigured || params.openaiKeyConfigured || params.geminiKeyConfigured
        ? {
            authenticated: true,
            method: 'api_key' as const,
            label: 'Uses Provider API Keys',
            cliInstalled: true,
            loginCommandHint: 'aider',
          }
        : {
            authenticated: false,
            method: 'none' as const,
            label: 'API Key Recommended',
            cliInstalled: true,
            loginCommandHint: 'aider',
          },
    opencode: {
      authenticated: true,
      method: 'none' as const,
      label: 'Uses your local models',
      cliInstalled: true,
      loginCommandHint: 'opencode',
    },
  };
}

export const ANTIGRAVITY_TERMS_NOTE =
  'Google does not support using an Antigravity consumer login inside third-party tools and has suspended accounts for it. Acknowledge this risk in Settings before enabling Antigravity.';

function quotaPolicyOf(raw: StoredFactorySettings): QuotaPolicy {
  return {
    newRuns: raw.quotaPolicy?.newRuns ?? 'wait',
    inFlight: raw.quotaPolicy?.inFlight ?? 'wait',
    failed: raw.quotaPolicy?.failed ?? 'wait',
  };
}

/** The stored commit identity, or the default when none (or one that no longer validates) is stored. */
function commitIdentityOf(raw: StoredFactorySettings): CommitIdentity {
  const parsed = CommitIdentity.safeParse(raw.commitIdentity);
  return parsed.success ? parsed.data : { ...DEFAULT_COMMIT_IDENTITY };
}

/** The global commit identity alone: one settings row, none of the provider auth detection. */
export function getCommitIdentity(db: Db): CommitIdentity {
  return commitIdentityOf(getSetting<StoredFactorySettings>(db, FACTORY_SETTINGS_KEY) ?? {});
}

/** The quota policy alone: one settings row, none of the provider auth detection `getFactorySettings` does. */
export function getQuotaPolicy(db: Db): QuotaPolicy {
  return quotaPolicyOf(getSetting<StoredFactorySettings>(db, FACTORY_SETTINGS_KEY) ?? {});
}

export function getFactorySettings(db: Db): FactorySettings {
  const raw = getSetting<StoredFactorySettings>(db, FACTORY_SETTINGS_KEY) ?? {};
  const keys = readProviderKeys(db);

  const anthropicKeyConfigured = Boolean(keys.anthropicApiKey || process.env.ANTHROPIC_API_KEY);
  const openaiKeyConfigured = Boolean(keys.openaiApiKey || process.env.OPENAI_API_KEY);
  const geminiKeyConfigured = Boolean(
    keys.geminiApiKey || process.env.GEMINI_API_KEY || process.env.GOOGLE_API_KEY,
  );
  const providerAuth = detectRunnerProviderAuth({
    anthropicKeyConfigured,
    openaiKeyConfigured,
    geminiKeyConfigured,
  });

  // Derive active/enabled providers: Claude is always available by default via Host CLI Auth / API key.
  // A stored id this core does not know (a provider removed since, or written by an older core after
  // a downgrade) is skipped rather than failing every settings read.
  const storedEnabled = Array.isArray(raw.enabledProviders)
    ? raw.enabledProviders.flatMap((id) => {
        const known = AgentId.safeParse(id);
        return known.success ? [known.data] : [];
      })
    : [];
  const enabledSet = new Set<AgentId>(storedEnabled.length > 0 ? storedEnabled : ['claude']);
  if (!Array.isArray(raw.enabledProviders)) {
    if (openaiKeyConfigured || providerAuth.codex.authenticated) enabledSet.add('codex');
  }
  const enabledProviders = Array.from(enabledSet);

  const storedDefault = AgentId.safeParse(raw.defaultAgent);
  const defaultAgent: AgentId =
    storedDefault.success && enabledSet.has(storedDefault.data)
      ? storedDefault.data
      : (enabledProviders[0] ?? 'claude');

  const personas = readPersonas(db);
  const personaRoutes: Record<AgentPersona, Route[]> = {};
  for (const p of personas) {
    const fallback: Route = {
      agent: defaultAgent,
      model: pickModelForProvider(defaultAgent, defaultModelOf(p), p.id),
      credential: defaultCredential(defaultAgent, keys),
    };
    personaRoutes[p.id] = normalizeChain(storedChain(p, raw, keys, defaultAgent), p.id, enabledSet, fallback);
  }

  const storedMcpList = Array.isArray(raw.mcpServers) ? raw.mcpServers : [];
  const storedMcpMap = new Map(storedMcpList.map((m) => [m.id, m]));
  const mergedMcpServers: McpServerEntry[] = DEFAULT_MCP_SERVERS.map((def) => {
    const saved = storedMcpMap.get(def.id);
    if (!saved) return def;
    storedMcpMap.delete(def.id);
    return {
      ...def,
      ...saved,
      builtIn: true,
    };
  });
  for (const custom of storedMcpMap.values()) {
    const former = FORMER_MCP_SERVERS.includes(custom.id) && custom.builtIn;
    if (former && !custom.enabled) continue;
    mergedMcpServers.push(former ? { ...custom, builtIn: false } : custom);
  }

  const storedSkillList = Array.isArray(raw.skillPlugins) ? raw.skillPlugins : [];
  const storedSkillMap = new Map(storedSkillList.map((s) => [s.id, s]));
  const mergedSkillPlugins: SkillPluginEntry[] = DEFAULT_SKILL_PLUGINS.map((def) => {
    const saved = storedSkillMap.get(def.id);
    if (!saved) return def;
    storedSkillMap.delete(def.id);
    return {
      ...def,
      ...saved,
      builtIn: true,
    };
  });
  for (const custom of storedSkillMap.values()) {
    mergedSkillPlugins.push(custom);
  }

  return FactorySettings.parse({
    theme: raw.theme ?? 'dark',
    language: raw.language,
    defaultAgent,
    enabledProviders,
    antigravityTermsAcknowledged: raw.antigravityTermsAcknowledged ?? false,
    introSeen: raw.introSeen ?? false,
    personaRoutes,
    personas,
    quotaPolicy: quotaPolicyOf(raw),
    autoPickupReady: raw.autoPickupReady ?? true,
    autoPickupBacklog: raw.autoPickupBacklog ?? false,
    mergeWhenChecksPass: raw.mergeWhenChecksPass ?? true,
    selfHealingBuildGate: raw.selfHealingBuildGate ?? true,
    holdUncheckedWork: raw.holdUncheckedWork ?? true,
    antiSlopGate: raw.antiSlopGate ?? true,
    secretGuardGate: raw.secretGuardGate ?? true,
    crossProviderCritic: raw.crossProviderCritic ?? false,
    maxTicketDepth: raw.maxTicketDepth ?? 3,
    maxAutoRunsPerProjectPerDay: raw.maxAutoRunsPerProjectPerDay ?? 40,
    maxParallelTicketsPerProject: raw.maxParallelTicketsPerProject ?? 2,
    autoResolveAdditiveConflicts: raw.autoResolveAdditiveConflicts ?? true,
    serializeOverlappingTickets: raw.serializeOverlappingTickets ?? true,
    buildOutputsQuotaGb: raw.buildOutputsQuotaGb ?? 5,
    requireCompletionSignal: raw.requireCompletionSignal ?? true,
    commitIdentity: commitIdentityOf(raw),
    mcpServers: mergedMcpServers,
    skillPlugins: mergedSkillPlugins,
    anthropicKeyConfigured,
    openaiKeyConfigured,
    geminiKeyConfigured,
    anthropicKeyStored: Boolean(keys.anthropicApiKey),
    openaiKeyStored: Boolean(keys.openaiApiKey),
    geminiKeyStored: Boolean(keys.geminiApiKey),
    providerAuth,
  });
}

/** The overrides a project stores under `gates`: booleans for known keys only, anything else ignored. */
export function readProjectGates(db: Db, projectId: string): ProjectGateOverrides {
  const raw = readProjectSettings(db, projectId).gates;
  const out: ProjectGateOverrides = {};
  if (typeof raw !== 'object' || raw === null) return out;
  for (const key of PROJECT_GATE_KEYS) {
    const value = (raw as Record<string, unknown>)[key];
    if (typeof value === 'boolean') out[key] = value;
  }
  return out;
}

/**
 * The global settings with the project's gate overrides on top. An absent override follows the global
 * value. A project whose finished work becomes a pull request merges nothing here.
 */
export function effectiveFactorySettings(db: Db, projectId: string): FactorySettings {
  return {
    ...getFactorySettings(db),
    ...readProjectGates(db, projectId),
    ...(readPrFeedbackSettings(db, projectId).open ? { mergeWhenChecksPass: false } : {}),
  };
}

/** The refusal of a model `agent`'s catalog (built-in, discovered or added by hand) does not have. */
function unknownModel(agent: AgentId, model: string): HttpError {
  const ids = getModelsForProvider(agent)
    .filter((m) => !m.retired)
    .map((m) => m.id)
    .join(', ');
  return new HttpError(
    400,
    'unknown_model',
    `${model} is not a ${PROVIDER_REGISTRY[agent].shortLabel} model Emberline knows. Add it in Settings → Agents, or pick one of: ${ids}.`,
  );
}

/** A saved route names a model its agent's catalog has, else it is refused. */
function refuseUnknownRouteModels(routes: UpdateFactorySettingsBody['personaRoutes']): void {
  for (const chain of Object.values(routes ?? {})) {
    for (const step of chain ?? []) {
      if (step.model === 'auto' || isModelValidForProvider(step.agent, step.model)) continue;
      throw unknownModel(step.agent, step.model);
    }
  }
}

/**
 * A run asked for with a model (`POST /api/runs`) names one its agent's catalog has, else it is
 * refused, so a typo never runs on another model. Without an agent the persona's first route takes
 * the model, mapped onto that route's agent as always; only an id no provider knows is refused then.
 * Route tags in a prompt are not checked here: agents write them, and they are coerced.
 */
export function refuseUnknownRunModel(
  db: Db,
  body: { agent?: unknown; model?: unknown; persona?: unknown },
): void {
  const model = AgentModelId.safeParse(body.model).data;
  // No model, `auto`, or a malformed one (the body's schema refuses that).
  if (!model || model === 'auto') return;
  const agent = AgentId.safeParse(body.agent);
  if (agent.success) {
    if (!isModelValidForProvider(agent.data, model)) throw unknownModel(agent.data, model);
    return;
  }
  if ((Object.keys(PROVIDER_REGISTRY) as AgentId[]).some((a) => isModelValidForProvider(a, model))) return;
  const routes = getFactorySettings(db).personaRoutes;
  const persona = typeof body.persona === 'string' && body.persona in routes ? body.persona : 'coder';
  throw unknownModel(routes[persona]?.[0]?.agent ?? 'claude', model);
}

export function updateFactorySettings(db: Db, input: UpdateFactorySettingsBody): FactorySettings {
  readPersonas(db); // the body may name an added persona
  const body = UpdateFactorySettingsBody.parse(input);
  refuseUnknownRouteModels(body.personaRoutes);
  const current = getFactorySettings(db);

  const enabledSet = new Set<AgentId>(body.enabledProviders ?? current.enabledProviders ?? ['claude']);
  if (body.openaiApiKey && body.openaiApiKey.trim().length > 0) {
    enabledSet.add('codex');
  }
  if (body.anthropicApiKey && body.anthropicApiKey.trim().length > 0) {
    enabledSet.add('claude');
  }
  if (enabledSet.size === 0) {
    enabledSet.add('claude');
  }
  const enabledProviders = Array.from(enabledSet);
  const antigravityTermsAcknowledged =
    body.antigravityTermsAcknowledged ?? current.antigravityTermsAcknowledged;
  if (
    enabledSet.has('antigravity') &&
    !current.enabledProviders.includes('antigravity') &&
    !antigravityTermsAcknowledged
  ) {
    throw new HttpError(409, 'antigravity_terms', ANTIGRAVITY_TERMS_NOTE);
  }

  const nextDefaultAgent: AgentId =
    body.defaultAgent && enabledSet.has(body.defaultAgent)
      ? body.defaultAgent
      : enabledSet.has(current.defaultAgent)
        ? current.defaultAgent
        : (enabledProviders[0] ?? 'claude');

  // From what is stored, not from what is in use: an agent that is turned off for a while keeps its roles.
  const raw = getSetting<StoredFactorySettings>(db, FACTORY_SETTINGS_KEY) ?? {};
  const storedKeys = readProviderKeys(db);
  const nextRoutes: Partial<Record<AgentPersona, StoredRoute[]>> = {};
  for (const p of current.personas)
    nextRoutes[p.id] = storedChain(p, raw, storedKeys, current.defaultAgent).filter(
      (step) => AgentId.safeParse(step.agent).success,
    );
  // Picking another default agent moves the personas that followed the old one, not those set to a third.
  if (body.defaultAgent === nextDefaultAgent && nextDefaultAgent !== current.defaultAgent) {
    for (const p of current.personas) {
      const chain = nextRoutes[p.id] ?? [];
      const first = chain.findIndex((route) => current.enabledProviders.some((id) => id === route.agent));
      // With none of its agents turned on, it follows the default agent anyway.
      if (first < 0 || chain[first]!.agent !== current.defaultAgent) continue;
      nextRoutes[p.id] = [
        ...chain.slice(0, first).filter((route) => route.agent !== nextDefaultAgent),
        {
          agent: nextDefaultAgent,
          model: pickModelForProvider(nextDefaultAgent, defaultModelOf(p), p.id),
          credential: defaultCredential(nextDefaultAgent, storedKeys),
        },
        ...chain.slice(first + 1).filter((route) => route.agent !== nextDefaultAgent),
      ];
    }
  }
  for (const [id, chain] of Object.entries(body.personaRoutes ?? {}))
    // The page sends all of them; one that is as it was keeps what it does not show.
    if (!isDeepStrictEqual(chain, current.personaRoutes[id])) nextRoutes[id] = chain;

  const nextValue = {
    theme: body.theme ?? current.theme,
    language: body.language ?? current.language,
    defaultAgent: nextDefaultAgent,
    enabledProviders,
    antigravityTermsAcknowledged,
    personaRoutes: nextRoutes,
    quotaPolicy: { ...current.quotaPolicy, ...(body.quotaPolicy ?? {}) },
    autoPickupReady: body.autoPickupReady ?? current.autoPickupReady,
    autoPickupBacklog: body.autoPickupBacklog ?? current.autoPickupBacklog,
    introSeen: body.introSeen ?? current.introSeen,
    mergeWhenChecksPass: body.mergeWhenChecksPass ?? current.mergeWhenChecksPass,
    selfHealingBuildGate: body.selfHealingBuildGate ?? current.selfHealingBuildGate,
    holdUncheckedWork: body.holdUncheckedWork ?? current.holdUncheckedWork,
    antiSlopGate: body.antiSlopGate ?? current.antiSlopGate,
    secretGuardGate: body.secretGuardGate ?? current.secretGuardGate,
    crossProviderCritic: body.crossProviderCritic ?? current.crossProviderCritic,
    maxTicketDepth: body.maxTicketDepth ?? current.maxTicketDepth,
    maxAutoRunsPerProjectPerDay: body.maxAutoRunsPerProjectPerDay ?? current.maxAutoRunsPerProjectPerDay,
    maxParallelTicketsPerProject: body.maxParallelTicketsPerProject ?? current.maxParallelTicketsPerProject,
    autoResolveAdditiveConflicts: body.autoResolveAdditiveConflicts ?? current.autoResolveAdditiveConflicts,
    serializeOverlappingTickets: body.serializeOverlappingTickets ?? current.serializeOverlappingTickets,
    buildOutputsQuotaGb: body.buildOutputsQuotaGb ?? current.buildOutputsQuotaGb,
    requireCompletionSignal: body.requireCompletionSignal ?? current.requireCompletionSignal,
    commitIdentity: body.commitIdentity ?? current.commitIdentity,
    mcpServers: body.mcpServers ?? current.mcpServers,
    skillPlugins: body.skillPlugins ?? current.skillPlugins,
  };

  setSetting(db, FACTORY_SETTINGS_KEY, nextValue);

  if (
    body.anthropicApiKey !== undefined ||
    body.openaiApiKey !== undefined ||
    body.geminiApiKey !== undefined
  ) {
    const prevKeys = readProviderKeys(db);
    const nextKeys: StoredProviderKeys = {
      anthropicApiKey:
        body.anthropicApiKey === undefined ? prevKeys.anthropicApiKey : body.anthropicApiKey || null,
      openaiApiKey: body.openaiApiKey === undefined ? prevKeys.openaiApiKey : body.openaiApiKey || null,
      geminiApiKey: body.geminiApiKey === undefined ? prevKeys.geminiApiKey : body.geminiApiKey || null,
    };
    setSetting(db, FACTORY_KEYS_KEY, nextKeys);
  }

  return getFactorySettings(db);
}

const personaOf = (settings: Pick<FactorySettings, 'personas'>, id: AgentPersona) =>
  settings.personas.find((p) => p.id === id) ?? { id: 'coder', strength: 4 };

/** A persona's chain; `coder`'s for one that is not there (any more). Never empty. */
export function chainOf(settings: Pick<FactorySettings, 'personaRoutes'>, persona: AgentPersona): Route[] {
  return settings.personaRoutes[persona] ?? settings.personaRoutes.coder ?? [];
}

const PROJECT_ROUTES_KEY = 'personaRoutes';

/** The personas for which the project has agents of its own, in place of the general ones. */
export function readProjectRoutes(db: Db, projectId: string): PersonaRouteMap {
  const parsed = PersonaRouteMap.safeParse(readProjectSettings(db, projectId)[PROJECT_ROUTES_KEY] ?? {});
  return parsed.success ? parsed.data : {};
}

export function writeProjectRoutes(db: Db, projectId: string, input: unknown): PersonaRouteMap {
  readPersonas(db); // the body may name an added persona
  const { routes } = ProjectRoutesBody.parse(input);
  refuseUnknownRouteModels(routes);
  writeProjectSettings(db, projectId, { [PROJECT_ROUTES_KEY]: routes });
  return routes;
}

/** The chain a new run follows: an explicit/tagged route first, then the persona's chain. */
export function resolveRunRoutes(
  db: Db,
  persona: AgentPersona,
  preferred?: { agent?: string; model?: string },
  /** Its own agents for the persona come before the general ones. */
  projectId?: string,
): Route[] {
  const cfg = getFactorySettings(db);
  const own = projectId === undefined ? undefined : readProjectRoutes(db, projectId)[persona];
  // Agents that were turned off since leave the work to the general ones.
  const chain = own?.some((r) => cfg.enabledProviders.includes(r.agent)) ? own : chainOf(cfg, persona);
  const enabled = new Set<string>(cfg.enabledProviders);
  const keys = readProviderKeys(db);
  const tagged = AgentId.safeParse(preferred?.agent);
  const preferredModel = AgentModelId.safeParse(preferred?.model).data;
  // A tagged or hand-picked agent leads even when its provider is not enabled (as before 0.2.0);
  // a bare model keeps the persona's first route and only swaps the model.
  let head: Route | undefined;
  if (tagged.success) {
    // `Model: auto` (or no model) never reaches the CLI: a same-agent chain step's model, else
    // the persona's model mapped onto the tagged agent.
    const explicitModel = preferredModel;
    const sameAgent = chain.find((r) => r.agent === tagged.data && r.model !== 'auto');
    const personaModel =
      chain[0] && chain[0].model !== 'auto' ? chain[0].model : defaultModelOf(personaOf(cfg, persona));
    head = {
      agent: tagged.data,
      model:
        explicitModel && explicitModel !== 'auto'
          ? coerceModelForProvider(tagged.data, explicitModel, persona)
          : (sameAgent?.model ?? pickModelForProvider(tagged.data, personaModel, persona)),
      credential:
        chain.find((r) => r.agent === tagged.data)?.credential ?? defaultCredential(tagged.data, keys),
    };
  } else if (preferredModel && preferredModel !== 'auto' && chain[0]) {
    head = { ...chain[0], model: coerceModelForProvider(chain[0].agent, preferredModel, persona) };
  }
  const rest = normalizeChain(chain, persona, enabled, chain[0]!);
  const out: Route[] = head ? [withLocalModel(db, head)] : [];
  for (const step of rest) {
    const route = withLocalModel(db, step);
    if (!out.some((r) => sameRoute(r, route))) out.push(route);
  }
  return out.slice(0, MAX_ROUTES);
}

/** The credential a run of `agent` gets without a configured route: the stored key when there is one, else the login. */
export function defaultCredentialFor(db: Db, agent: AgentId): Credential {
  const keys = readProviderKeys(db);
  return defaultCredential(agent, keys);
}

/**
 * A step on a local model is usable while the server lists it and the agent can work with it, an
 * API-key step while its key is stored; login and credits steps always are.
 */
export function routeUsable(db: Db, route: Route): boolean {
  if (route.agent === 'opencode' || isLocalModel(route.model))
    return localRoute(db, route.agent, route.model) !== undefined;
  if (route.credential !== 'api_key') return true;
  const keys = readProviderKeys(db);
  return keyStoredFor(route.agent, keys);
}

/** S14: only the keys the launched agent needs go into its PTY environment, not every stored key. */
export function getProviderEnvFromSettings(
  db: Db,
  agent: string,
  credential: Credential = 'api_key',
): Record<string, string> {
  if (credential !== 'api_key') return {};
  const keys = readProviderKeys(db);
  const access: readonly string[] = PROVIDER_KEY_ACCESS[agent as AgentId] ?? [];
  const env: Record<string, string> = {};
  if (keys.anthropicApiKey && access.includes('anthropic')) env.ANTHROPIC_API_KEY = keys.anthropicApiKey;
  if (keys.openaiApiKey && access.includes('openai')) env.OPENAI_API_KEY = keys.openaiApiKey;
  if (keys.geminiApiKey && access.includes('gemini')) {
    env.GEMINI_API_KEY = keys.geminiApiKey;
    env.GOOGLE_API_KEY = keys.geminiApiKey;
  }
  return env;
}

/** The model a run of `agent` gets when none was recorded: the persona's own, in the agent's terms. */
export function personaModelFor(db: Db, persona: AgentPersona, agent: AgentId): AgentModelId {
  const cfg = getFactorySettings(db);
  const first = chainOf(cfg, persona)[0];
  if (!first || first.model === 'auto')
    return pickModelForProvider(agent, defaultModelOf(personaOf(cfg, persona)), persona);
  // The model someone gave this very agent stays theirs, also when it is not on the agent's list.
  return first.agent === agent
    ? coerceModelForProvider(agent, first.model, persona)
    : pickModelForProvider(agent, first.model, persona);
}

/** Whether a tool or skill is for this role in this project; an empty list means all of them. */
const isFor = (
  { personas, projects }: Pick<McpServerEntry, 'personas' | 'projects'>,
  persona: AgentPersona,
  projectId: string,
): boolean =>
  (personas.length === 0 || personas.includes(persona)) &&
  (projects.length === 0 || projects.includes(projectId));

export function resolveMcpServersForPersona(
  db: Db,
  persona: AgentPersona,
  projectId: string,
): {
  playwrightEnabled: boolean;
  customMcpServers: Record<string, McpServerSpec>;
} {
  const cfg = getFactorySettings(db);
  let playwrightEnabled = true;
  const customMcpServers: Record<string, McpServerSpec> = {};

  for (const srv of cfg.mcpServers ?? []) {
    const allowed = isFor(srv, persona, projectId);
    if (srv.id === 'playwright') {
      playwrightEnabled = Boolean(srv.enabled && allowed);
      continue;
    }
    if (!srv.enabled || !allowed) continue;
    if (srv.transport === 'stdio' && srv.command.trim()) {
      customMcpServers[srv.id] = {
        command: srv.command.trim(),
        args: srv.args,
        ...(Object.keys(srv.env).length > 0 ? { env: srv.env } : {}),
      };
    } else if ((srv.transport === 'sse' || srv.transport === 'http') && srv.url?.trim()) {
      customMcpServers[srv.id] = {
        type: srv.transport,
        url: srv.url.trim(),
        ...(Object.keys(srv.headers).length > 0 ? { headers: srv.headers } : {}),
      };
    }
  }

  return { playwrightEnabled, customMcpServers };
}

export async function resolveSkillPluginPromptForPersona(
  db: Db,
  persona: AgentPersona,
  projectId: string,
  typescript: () => Promise<boolean>,
): Promise<string> {
  const cfg = getFactorySettings(db);
  let activeSkills = (cfg.skillPlugins ?? []).filter((s) => s.enabled && isFor(s, persona, projectId));
  // A project that a person named for the rule gets it whatever its files are.
  const unasked = (s: SkillPluginEntry) => s.id === TYPESCRIPT_SKILL && !s.projects.includes(projectId);
  if (activeSkills.some(unasked) && !(await typescript()))
    activeSkills = activeSkills.filter((s) => !unasked(s));
  if (activeSkills.length === 0) return '';
  return [
    '[ACTIVE FACTORY SKILL & RULE PLUGINS]:',
    ...activeSkills.map((s) => `- [${s.name}]: ${s.instructions.trim()}`),
  ].join('\n');
}
