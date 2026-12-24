/**
 * Model ids as data. The built-ins ship with Emberline; the runtime catalog holds what the CLIs
 * reported (see model discovery) and is set once at start-up and after each refresh. The helpers
 * here read both, so a model the CLI added last week is selectable without a release.
 */
import { isLocalModel } from './model-endpoints.js';
import { personaStrength } from './personas.js';
import { PROVIDER_REGISTRY } from './provider-registry.js';
import type { ModelRank, ProviderModelInfo } from './provider-registry.js';
import type { AgentId, AgentModelId, ModelCapabilityTier } from './runs.js';

/** A model id is one safe shell word: it is passed to a CLI as an argument, never interpreted. */
export const MODEL_ID_RE = /^[A-Za-z0-9][A-Za-z0-9._:/@-]{0,127}$/;

const AGENT_IDS = Object.keys(PROVIDER_REGISTRY) as AgentId[];

/** Today's registry models, the labels and ranks Emberline ships knowing about. */
export const BUILTIN_MODELS = Object.fromEntries(
  AGENT_IDS.map((a) => [a, PROVIDER_REGISTRY[a].models]),
) as Record<AgentId, ProviderModelInfo[]>;

/**
 * The model ids each CLI listed when this release was cut. Discovery uses them to tell a model
 * that is new since the release from one that was always there.
 */
export const KNOWN_AT_RELEASE: Record<AgentId, string[]> = {
  claude: [
    'claude-fable-5-1',
    'claude-haiku-4-5',
    'claude-sonnet-5',
    'claude-opus-5',
    'claude-fable-5',
    'claude-opus-4-8',
    'claude-opus-4-7',
    'claude-opus-4-6',
    'claude-sonnet-4-6',
  ],
  antigravity: [
    'gemini-4-argon-medium',
    'gemini-4-argon-high',
    'gemini-4-argon-low',
    'gemini-pro-orchestrator',
    'gemini-pro-orchestrator-argon',
    'gemini-3.8-flash-high',
    'gemini-3.8-flash-medium',
    'gemini-3.8-flash-low',
    'claude-opus-5-5-low',
    'claude-opus-5-5-medium',
    'claude-opus-5-5-high',
    'claude-sonnet-5-5-low',
    'claude-sonnet-5-5-medium',
    'claude-sonnet-5-5-high',
    'gpt-oss-120b-medium',
  ],
  copilot: [],
  // codex-cli 0.169.0: the `list` models of a free account's catalog and of the bundled one.
  codex: [
    'gpt-6-astra',
    'gpt-6.1-sol',
    'gpt-6.1-terra',
    'gpt-6-sol',
    'gpt-6-luna',
    'gpt-5.6-sol',
    'gpt-5.6-terra',
    'gpt-5.6-luna',
    'gpt-5.5',
  ],
  aider: [],
  opencode: [],
};

export type ModelCatalog = Record<AgentId, ProviderModelInfo[]>;

const emptyCatalog = (): ModelCatalog =>
  Object.fromEntries(AGENT_IDS.map((a) => [a, []])) as unknown as ModelCatalog;

let catalog: ModelCatalog = emptyCatalog();
let readAgents: ReadonlySet<AgentId> = new Set();

/**
 * Replaces the runtime catalog; null drops it, leaving the built-ins alone. `read` names the agents
 * whose own list was read, also when it named no models (a free Copilot account has only `auto`).
 */
export function setModelCatalog(c: ModelCatalog | null, read: Iterable<AgentId> = []): void {
  catalog = { ...emptyCatalog(), ...(c ?? {}) };
  readAgents = new Set(read);
}

export function getModelCatalog(): ModelCatalog {
  return catalog;
}

/** Built-ins plus catalog entries for `agent`; where both name an id, the catalog's label and cliId win. */
export function getModelsForProvider(agent: AgentId): ProviderModelInfo[] {
  const builtins = BUILTIN_MODELS[agent] ?? BUILTIN_MODELS.claude;
  const fromCatalog = catalog[agent] ?? [];
  if (fromCatalog.length === 0) return builtins;
  const byId = new Map(fromCatalog.map((m) => [m.id, m]));
  // A withdrawn name the CLI lists after all, or a person typed in, is the catalog's.
  const shipped = builtins.filter((b) => !(b.retired && byId.has(b.id)));
  const merged = shipped.map((b) => {
    const c = byId.get(b.id);
    return c ? { ...b, label: c.label, ...(c.cliId !== undefined ? { cliId: c.cliId } : {}) } : b;
  });
  const builtinIds = new Set(shipped.map((b) => b.id));
  return [...merged, ...fromCatalog.filter((m) => !builtinIds.has(m.id))];
}

/**
 * The models to offer for `agent`. Once its CLI's list was read, a built-in the list has no match for
 * and a model the CLI stopped listing are left out: a run on one would not get it. `keep` is a
 * choice already made, which a picker still has to show.
 */
export function offeredModels(agent: AgentId, keep?: AgentModelId): ProviderModelInfo[] {
  const models = getModelsForProvider(agent).filter((m) => !m.retired || m.id === keep);
  if (!readAgents.has(agent)) return models;
  const byId = new Map((catalog[agent] ?? []).map((m) => [m.id, m]));
  return models.filter((m) => {
    if (m.id === keep) return true;
    const found = byId.get(m.id);
    return found ? !found.missingSince : resolveCliModel(agent, m.id) !== null;
  });
}

/** How strong each of Claude's and OpenAI's families is, for names that say no effort (`gpt-6.1-terra`). */
const FAMILY_RANKS: readonly [string, ModelRank, ModelCapabilityTier][] = [
  ['mini', 2, 'low'],
  ['nano', 2, 'low'],
  ['fable', 5, 'high'],
  ['astra', 5, 'high'],
  ['opus', 4, 'high'],
  ['sol', 4, 'high'],
  ['sonnet', 3, 'medium'],
  ['terra', 3, 'medium'],
  ['haiku', 2, 'low'],
  ['luna', 2, 'low'],
];

/**
 * Rank and tier for a model the CLI reported without any: by the effort its name ends in
 * (Antigravity), else by its family (Codex, Copilot). A name with neither lands in the middle.
 */
export function rankFromName(id: string, label: string): { rank: ModelRank; tier: ModelCapabilityTier } {
  const text = `${id} ${label}`.toLowerCase();
  const has = (word: string) => new RegExp(`(^|[^a-z])${word}($|[^a-z])`).test(text);
  if (has('xhigh') || has('max')) return { rank: 5, tier: 'high' };
  if (has('high')) return { rank: 4, tier: 'high' };
  if (has('medium')) return { rank: 3, tier: 'medium' };
  if (has('low')) return { rank: 2, tier: 'low' };
  const family = FAMILY_RANKS.find(([word]) => has(word));
  if (family) return { rank: family[1], tier: family[2] };
  return { rank: 3, tier: 'medium' };
}

/** The catalog's or built-in's label for a model, else the id itself. */
export function modelLabel(agent: AgentId, id: string): string {
  return getModelsForProvider(agent).find((m) => m.id === id)?.label ?? id;
}

/** A date stamp such as `20250514`: six or more digits are a release date, never a version number. */
const DATE_TOKEN = /^\d{6,}$/;

const VERSION_TOKEN = /^\d+(?:\.\d+)*$/;

/**
 * The words an id may add to a family name and still be that model: its maker, how hard it thinks and
 * how finished it is. Any other word names another model, often a weaker one: `gpt-4o-mini` is no
 * `gpt-4o`, and `gemini-pro-orchestrator` no `gemini-pro`.
 */
const SAME_MODEL_WORDS: ReadonlySet<string> = new Set([
  'claude',
  'gemini',
  'gpt',
  'low',
  'medium',
  'high',
  'xhigh',
  'max',
  'preview',
  'latest',
]);

/** Whether `tokens` name a model of `family`: its words in order, and besides them nothing that names another. */
function isOfFamily(tokens: string[], family: string[]): boolean {
  const rest = [...family];
  const extra = tokens.filter((t) => (t === rest[0] ? (rest.shift(), false) : true));
  return rest.length === 0 && extra.every((t) => VERSION_TOKEN.test(t) || SAME_MODEL_WORDS.has(t));
}

/** The numbers of an id's version tokens in order (`gemini-3.8-flash` → [3, 8]; `claude-opus-4-5` → [4, 5]). */
function versionOf(tokens: string[]): number[] {
  return tokens
    .filter((t) => VERSION_TOKEN.test(t) && !DATE_TOKEN.test(t))
    .flatMap((t) => t.split('.').map(Number));
}

/**
 * An id's date stamp (`claude-sonnet-4-20250514` → 20250514), or null. Read apart from the version
 * so `claude-sonnet-4-20250514` does not count as newer than `claude-sonnet-4-5-20250929`.
 */
function dateOf(tokens: string[]): number | null {
  const date = tokens.find((t) => DATE_TOKEN.test(t));
  return date === undefined ? null : Number(date);
}

/** Newer date first; only two dated ids are compared, so an undated alias falls to the later tie-breaks. */
function compareDatesNewestFirst(a: number | null, b: number | null): number {
  return a === null || b === null ? 0 : b - a;
}

/** Newer version first; an id without one counts as older than any id with one. */
function compareVersionsNewestFirst(a: number[], b: number[]): number {
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    if (a[i] === b[i]) continue;
    if (a[i] === undefined) return 1;
    if (b[i] === undefined) return -1;
    return b[i]! - a[i]!;
  }
  return 0;
}

/**
 * What agy 1.6.2 lists on a Gemini API key: Gemini models named by version. The Claude models, the
 * orchestrators and the unnumbered previews (`gemini-helium-high`) need the Google sign-in.
 */
const GEMINI_KEY_MODEL = /^gemini-\d/;

/**
 * The id to hand the CLI for a stored model id. An entry's own cliId wins. A built-in id that
 * is a family name (`argon`) maps to the highest-ranked catalog entry the CLI listed of that family,
 * the newest version first on equal rank. Claude's and aider's built-in aliases are accepted by
 * their CLIs as they are. Null means the CLI no longer offers it, or its provider withdrew it.
 *
 * Only discovered entries take part in the family match: a model a person typed in is chosen by
 * naming it, and adding one must not move routes that name a built-in. An entry the CLI stopped
 * listing is used only when no listed one matches, and Antigravity's never: `agy` refuses to start
 * with a model that is not in its list. On a Gemini API key (`credential`) that list is shorter than
 * the signed-in account's, which is the one the catalog has.
 */
export function resolveCliModel(agent: AgentId, id: string, credential?: string): string | null {
  const allowed = (m: ProviderModelInfo) =>
    agent !== 'antigravity' ||
    credential !== 'api_key' ||
    m.source === 'manual' ||
    GEMINI_KEY_MODEL.test(m.cliId ?? m.id);
  const offered = (catalog[agent] ?? []).filter(
    (m) => (agent !== 'antigravity' || !m.missingSince) && allowed(m),
  );
  const direct = getModelsForProvider(agent).find((m) => m.id === id);
  const fromCatalog = offered.some((m) => m.id === id);
  if (direct && (direct.cliId || fromCatalog)) return direct.cliId ?? direct.id;
  if (direct?.retired) return null;
  const builtin = (BUILTIN_MODELS[agent] ?? []).some((m) => m.id === id);
  if (!builtin)
    return direct && allowed(direct) && !(agent === 'antigravity' && direct.missingSince) ? direct.id : null;
  if (agent === 'claude' || agent === 'aider') return id;
  const family = id.split('-');
  type Match = {
    m: ProviderModelInfo;
    tokens: string[];
    version: number[];
    date: number | null;
  };
  const matches = offered
    .filter((m) => m.source !== 'manual' && m.source !== 'local')
    .map((m): Match | null => {
      const tokens = m.id.split('-');
      if (!isOfFamily(tokens, family)) return null;
      return {
        m,
        tokens,
        version: versionOf(tokens),
        date: dateOf(tokens),
      };
    })
    .filter((x): x is Match => x !== null);
  const listed = matches.filter((x) => !x.m.missingSince);
  const pool = listed.length > 0 ? listed : matches;
  if (pool.length === 0) return null;
  pool.sort(
    (a, b) =>
      b.m.rank - a.m.rank ||
      compareVersionsNewestFirst(a.version, b.version) ||
      compareDatesNewestFirst(a.date, b.date) ||
      a.tokens.length - b.tokens.length ||
      (a.m.id < b.m.id ? -1 : 1),
  );
  const best = pool[0]!.m;
  return best.cliId ?? best.id;
}

/** Checks whether a model ID is valid for the given CLI provider (`auto` is valid for all). */
export function isModelValidForProvider(agent: AgentId, model: AgentModelId): boolean {
  if (model === 'auto') return true;
  return getModelsForProvider(agent).some((m) => m.id === model);
}

/** Looks up metadata for a model across a specific provider (or globally as fallback). */
export function getModelInfoForProvider(agent: AgentId, model: AgentModelId): ProviderModelInfo | null {
  if (model === 'auto') return null;
  const direct = getModelsForProvider(agent).find((m) => m.id === model);
  if (direct) return direct;
  for (const other of AGENT_IDS) {
    const found = getModelsForProvider(other).find((m) => m.id === model);
    if (found) return found;
  }
  return null;
}

/** A model on your own server is chosen by naming it: no rank ever moves a route onto one, or off it. */
const rankedModels = (agent: AgentId): ProviderModelInfo[] =>
  offeredModels(agent).filter((m) => m.source !== 'local');

/** Selects the best model from `agent` whose rank is closest to `targetRank` (1..5). */
export function selectProviderModelByRank(agent: AgentId, targetRank: number): string {
  const models = rankedModels(agent);
  if (models.length === 0) return 'auto';
  const clamped = Math.max(1, Math.min(5, Math.round(targetRank)));
  let best = models[0]!;
  let bestDiff = Math.abs(best.rank - clamped);
  for (const candidate of models) {
    const diff = Math.abs(candidate.rank - clamped);
    if (diff < bestDiff || (diff === bestDiff && candidate.rank > best.rank)) {
      best = candidate;
      bestDiff = diff;
    }
  }
  return best.id;
}

/** How a CLI's own list describes its small model (Claude Code: "Fastest for quick answers"). */
const SAYS_FAST = /\bfastest\b|\bquick answers\b/i;

/**
 * The small, fast model `agent` offers now, for short answers: the one its CLI's list describes so,
 * else the weakest by family, the newest version first. No name is fixed, so it follows a rename or
 * a successor. `auto`, the CLI's own default, when nothing is left to choose from. `except`: models
 * that were tried already.
 */
export function selectSmallModel(agent: AgentId, except: readonly string[] = []): string {
  const listed = (catalog[agent] ?? []).filter(
    (m) => !m.missingSince && m.source !== 'manual' && m.source !== 'local',
  );
  // A list that was read tells what is there now; until then the built-ins do.
  const models = (listed.length > 0 ? listed : rankedModels(agent)).filter((m) => !except.includes(m.id));
  const isAlias = (m: ProviderModelInfo) => BUILTIN_MODELS[agent].some((b) => b.id === m.id);
  const [small] = models.toSorted(
    (a, b) =>
      Number(SAYS_FAST.test(b.description)) - Number(SAYS_FAST.test(a.description)) ||
      a.rank - b.rank ||
      // An alias always means its family's newest version.
      Number(isAlias(b)) - Number(isAlias(a)) ||
      compareVersionsNewestFirst(versionOf(a.id.split('-')), versionOf(b.id.split('-'))),
  );
  return small?.id ?? 'auto';
}

/**
 * Ensures `currentModel` is valid for `agent`. If `currentModel` belongs to another provider,
 * automatically maps it to the equivalent rank/tier model on `agent`!
 */
export function coerceModelForProvider(
  agent: AgentId,
  currentModel: AgentModelId,
  persona?: string,
): AgentModelId {
  if (currentModel === 'auto') return 'auto';
  if (isModelValidForProvider(agent, currentModel)) return currentModel;
  // A local model that is gone, or that this agent cannot use, is refused at the start of the run.
  // Any other model in its place would be one in the cloud, which nobody chose.
  if (isLocalModel(currentModel)) return currentModel;
  // Find the rank of currentModel in whichever provider it came from, or use the persona's recommended rank
  const priorInfo = getModelInfoForProvider(agent, currentModel);
  const targetRank = priorInfo?.rank ?? personaStrength(persona);
  return selectProviderModelByRank(agent, targetRank);
}

/** Whether a run of `agent` on `model` gets that model, as far as the agent's own list tells. */
export function isModelOffered(agent: AgentId, model: AgentModelId): boolean {
  return model === 'auto' || isLocalModel(model) || offeredModels(agent).some((m) => m.id === model);
}

/**
 * `model` in `agent`'s terms for a choice Emberline or an agent makes: one the agent does not offer
 * gives way to the closest it does. What a person chose goes through {@link coerceModelForProvider},
 * which keeps it.
 */
export function pickModelForProvider(agent: AgentId, model: AgentModelId, persona?: string): AgentModelId {
  const known = coerceModelForProvider(agent, model, persona);
  if (isModelOffered(agent, known)) return known;
  return selectProviderModelByRank(
    agent,
    getModelInfoForProvider(agent, known)?.rank ?? personaStrength(persona),
  );
}
