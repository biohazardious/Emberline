import {
  DEFAULT_MCP_SERVERS,
  DEFAULT_SKILL_PLUGINS,
  type FactorySettings,
  type McpServerEntry,
  type PersonaRouteMap,
  type Route,
  type SkillPluginEntry,
} from '@emberline/protocol';

export interface McpDraft {
  mcpServers: McpServerEntry[];
  skillPlugins: SkillPluginEntry[];
}

export function mcpDraftFrom(settings?: Partial<FactorySettings>): McpDraft {
  const servers = settings?.mcpServers?.length ? settings.mcpServers : DEFAULT_MCP_SERVERS;
  const skills = settings?.skillPlugins?.length ? settings.skillPlugins : DEFAULT_SKILL_PLUGINS;
  return {
    mcpServers: servers.map((s) => ({
      ...s,
      args: [...s.args],
      env: { ...s.env },
      headers: { ...s.headers },
      personas: [...s.personas],
      projects: [...s.projects],
    })),
    skillPlugins: skills.map((s) => ({
      ...s,
      personas: [...s.personas],
      projects: [...s.projects],
    })),
  };
}

function sameStringSet(a: readonly string[], b: readonly string[]): boolean {
  const setA = new Set(a);
  const setB = new Set(b);
  if (setA.size !== setB.size) return false;
  for (const item of setA) {
    if (!setB.has(item)) return false;
  }
  return true;
}

export function sameRouteChain(a: readonly Route[], b: readonly Route[]): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i += 1) {
    const stepA = a[i];
    const stepB = b[i];
    if (!stepA || !stepB) return false;
    if (stepA.agent !== stepB.agent || stepA.model !== stepB.model || stepA.credential !== stepB.credential) {
      return false;
    }
  }
  return true;
}

/** Whether the draft `a` changes nothing; a persona it does not name (added since) is as saved. */
export function samePersonaRoutes(a: PersonaRouteMap, b: PersonaRouteMap): boolean {
  return Object.entries(a).every(([id, chain]) => sameRouteChain(chain, b[id] ?? []));
}

function sameStringRecord(a: Record<string, string>, b: Record<string, string>): boolean {
  const keysA = Object.keys(a);
  const keysB = Object.keys(b);
  if (keysA.length !== keysB.length) return false;
  for (const k of keysA) {
    if (a[k] !== b[k]) return false;
  }
  return true;
}

function sameMcpServers(a: readonly McpServerEntry[], b: readonly McpServerEntry[]): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i += 1) {
    const x = a[i];
    const y = b[i];
    if (!x || !y) return false;
    if (
      x.id !== y.id ||
      x.name !== y.name ||
      x.description !== y.description ||
      x.icon !== y.icon ||
      x.transport !== y.transport ||
      x.command !== y.command ||
      x.url !== y.url ||
      x.enabled !== y.enabled ||
      x.builtIn !== y.builtIn ||
      x.args.length !== y.args.length ||
      x.args.some((arg, idx) => arg !== y.args[idx]) ||
      !sameStringRecord(x.env, y.env) ||
      !sameStringRecord(x.headers, y.headers) ||
      !sameStringSet(x.personas, y.personas) ||
      !sameStringSet(x.projects, y.projects)
    ) {
      return false;
    }
  }
  return true;
}

function sameSkillPlugins(a: readonly SkillPluginEntry[], b: readonly SkillPluginEntry[]): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i += 1) {
    const x = a[i];
    const y = b[i];
    if (!x || !y) return false;
    if (
      x.id !== y.id ||
      x.name !== y.name ||
      x.description !== y.description ||
      x.icon !== y.icon ||
      x.category !== y.category ||
      x.instructions !== y.instructions ||
      x.enabled !== y.enabled ||
      x.builtIn !== y.builtIn ||
      !sameStringSet(x.personas, y.personas) ||
      !sameStringSet(x.projects, y.projects)
    ) {
      return false;
    }
  }
  return true;
}

export function isMcpDraftDirty(draft: McpDraft, settings: FactorySettings): boolean {
  const saved = mcpDraftFrom(settings);
  return (
    !sameMcpServers(draft.mcpServers, saved.mcpServers) ||
    !sameSkillPlugins(draft.skillPlugins, saved.skillPlugins)
  );
}
