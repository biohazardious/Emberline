/** Who answers for the assistant, and what it used today. */
import {
  type AgentId,
  ASSISTANT_AGENTS,
  type AssistantRoute,
  AssistantSettings,
  type AssistantView,
  isLocalModel,
  isModelValidForProvider,
  readyAgents,
  type UpdateAssistantSettingsBody,
} from '@emberline/protocol';
import { type Db, getSetting, setSetting } from '../db/index.js';
import { answeringModels } from '../endpoints/store.js';
import { badRequest } from '../errors.js';
import { getFactorySettings } from '../factory/settings.js';

const SETTINGS_KEY = 'assistant.settings';
const USAGE_KEY = 'assistant.usage';

type Installed = (agent: AgentId) => boolean;

export function readAssistantSettings(db: Db): AssistantSettings {
  // Written before it was on from the start, could have more than one to fall back on, and had modes.
  const stored = getSetting<{
    enabled?: unknown;
    fallback?: unknown;
    fallbacks?: unknown;
    mode?: unknown;
    startWithoutAsking?: unknown;
  }>(db, SETTINGS_KEY);
  const parsed = AssistantSettings.safeParse({
    ...stored,
    enabled: stored?.enabled ?? true,
    fallbacks: stored?.fallbacks ?? (stored?.fallback ? [stored.fallback] : []),
    // Whoever let it start without asking never agreed to deletions: that is no Full auto.
    mode: stored?.mode ?? (stored?.startWithoutAsking === true ? 'half_auto' : 'plan'),
  });
  return parsed.success ? tidy(parsed.data) : AssistantSettings.parse({});
}

/** A local model always answers through OpenCode, whichever agent it was picked under. */
const own = (r: AssistantRoute): AssistantRoute => (isLocalModel(r.model) ? { ...r, agent: 'opencode' } : r);

/** Nobody is asked twice: a fallback that is asked before already is left out. */
function tidy(settings: AssistantSettings): AssistantSettings {
  const route = settings.route && own(settings.route);
  const asked = route ? [route] : [];
  const fallbacks = settings.fallbacks.map(own).filter((f) => {
    const repeated = asked.some((r) => r.agent === f.agent && r.model === f.model);
    asked.push(f);
    return !repeated;
  });
  return { ...settings, route, fallbacks };
}

/** The agents that can answer now, the suggested one first. */
export function assistantAgents(db: Db, installed: Installed): AgentId[] {
  const ready = new Set<AgentId>(readyAgents(getFactorySettings(db), installed).map((r) => r.agent));
  const local = answeringModels(db).length > 0;
  return ASSISTANT_AGENTS.filter((agent) => (agent === 'opencode' ? local : ready.has(agent)));
}

/** Who is asked first. Until a person chooses, a small model: it is fast and uses little of a subscription. */
export function firstRoute(db: Db, installed: Installed): AssistantRoute | null {
  const { route } = readAssistantSettings(db);
  if (route) return route;
  const [agent] = assistantAgents(db, installed);
  if (!agent) return null;
  if (agent === 'opencode') return { agent, model: answeringModels(db)[0]!.id };
  return { agent, model: 'auto' };
}

function assertRoute({ agent, model }: AssistantRoute): void {
  if (
    agent === 'opencode' ? !isLocalModel(model) : model !== 'auto' && !isModelValidForProvider(agent, model)
  )
    throw badRequest('Pick a model of this agent.');
}

export function updateAssistantSettings(db: Db, patch: UpdateAssistantSettingsBody): AssistantSettings {
  if (patch.route) assertRoute(own(patch.route));
  patch.fallbacks?.map(own).forEach(assertRoute);
  const next = tidy({ ...readAssistantSettings(db), ...patch });
  setSetting(db, SETTINGS_KEY, next);
  return next;
}

interface DayUsage {
  day: string;
  messages: number;
  tokens: number;
  estimated: boolean;
}

/** The date on the server's clock, as `2026-01-31`. */
const dayOf = (now: Date): string =>
  [now.getFullYear(), now.getMonth() + 1, now.getDate()].map((n) => String(n).padStart(2, '0')).join('-');

export function usageToday(db: Db, now = new Date()): DayUsage {
  const day = dayOf(now);
  const stored = getSetting<DayUsage>(db, USAGE_KEY);
  return stored?.day === day ? stored : { day, messages: 0, tokens: 0, estimated: false };
}

export function addUsage(db: Db, used: { messages?: number; tokens?: number; estimated?: boolean }): void {
  const today = usageToday(db);
  setSetting(db, USAGE_KEY, {
    day: today.day,
    messages: today.messages + (used.messages ?? 0),
    tokens: today.tokens + (used.tokens ?? 0),
    estimated: today.estimated || Boolean(used.estimated),
  } satisfies DayUsage);
}

export function assistantView(db: Db, installed: Installed, latest: AssistantView['latest']): AssistantView {
  const { messages, tokens, estimated } = usageToday(db);
  return {
    ...readAssistantSettings(db),
    route: firstRoute(db, installed),
    latest,
    ready: assistantAgents(db, installed),
    localModels: answeringModels(db),
    today: { messages, tokens, estimated },
  };
}
