/** Projects that allow only models on the user's own servers, and questions put to such a model. */
import type { LocalEndpoint } from '@emberline/adapter-sdk';
import { NO_KEY } from '@emberline/adapter-sdk';
import { openCodeQuestion } from '@emberline/adapter-opencode';
import { type AgentId, isLocalModel, LOCAL_AGENT_API, type Route, sameRoute } from '@emberline/protocol';
import { eq } from 'drizzle-orm';
import { execCommand, type HowToRun, lastWords } from '../command-exec.js';
import type { Db } from '../db/index.js';
import { projectSettings } from '../db/schema.js';
import { conflict } from '../errors.js';
import { answeringRoute, type LocalRoute, localModelsFor, localRoute } from './store.js';

/** In the order Emberline recommends them for a local model. */
const LOCAL_AGENTS = Object.keys(LOCAL_AGENT_API) as AgentId[];

const NO_LOCAL_MODEL =
  'This project uses only local models, and none is ready. Connect a server and test a model in Settings, under Local models.';

/**
 * Whether the project allows only local models. Only a project that never set it, or turned it off,
 * may use the cloud: a value that cannot be read counts as on.
 */
export function projectIsLocalOnly(db: Db, projectId: string): boolean {
  const row = db
    .select({ settings: projectSettings.settings })
    .from(projectSettings)
    .where(eq(projectSettings.projectId, projectId))
    .get();
  if (!row) return false;
  const doc: unknown = row.settings;
  if (typeof doc !== 'object' || doc === null) return true;
  const { localOnly } = doc as { localOnly?: unknown };
  return localOnly !== undefined && localOnly !== false;
}

/** The first local model an agent can work with, for work that names none. */
export function firstLocalRoute(db: Db, agents: readonly AgentId[] = LOCAL_AGENTS): Route | null {
  for (const agent of agents) {
    const [model] = localModelsFor(db, agent);
    if (model) return { agent, model: model.id, credential: 'login' };
  }
  return null;
}

/** OpenCode has no model of its own: a step that names none takes the first one it can use. */
export function withLocalModel(db: Db, route: Route): Route {
  if (route.agent !== 'opencode' || isLocalModel(route.model)) return route;
  return firstLocalRoute(db, ['opencode']) ?? { ...route, model: 'auto' };
}

/**
 * The steps of a run's chain that a local-only project allows, and which one it starts on. A step
 * someone picked is never swapped for another: it is refused.
 */
export function localOnlyRoutes(
  db: Db,
  routes: readonly Route[],
  routeIndex: number,
  picked: boolean,
): { routes: Route[]; routeIndex: number } {
  const local = routes.filter((r) => localRoute(db, r.agent, r.model));
  const wanted = routes[routeIndex];
  const at = wanted ? local.findIndex((r) => sameRoute(r, wanted)) : -1;
  if (at >= 0) return { routes: local, routeIndex: at };
  if (picked && wanted)
    throw conflict(
      'This project uses only local models. Pick an agent with a model on your own server.',
      'local_only',
    );
  const first = local.length > 0 ? null : firstLocalRoute(db);
  if (first) return { routes: [first], routeIndex: 0 };
  if (local.length === 0) throw conflict(NO_LOCAL_MODEL, 'local_only');
  return { routes: local, routeIndex: 0 };
}

/** What an adapter needs to know about the server and the model of a run. */
export const adapterEndpoint = ({ endpoint, model }: LocalRoute): LocalEndpoint => ({
  baseUrl: endpoint.baseUrl,
  key: endpoint.apiKey || NO_KEY,
  model: model.name,
  contextTokens: model.contextTokens,
});

/** The JSON object in a model's words, which may come with a fence or a sentence around it. */
export function jsonIn(text: string): unknown {
  const start = text.indexOf('{');
  const end = text.lastIndexOf('}');
  if (start < 0 || end < start) return undefined;
  try {
    return JSON.parse(text.slice(start, end + 1));
  } catch {
    return undefined;
  }
}

/** The question for a model that can only be told in words what to answer in. */
export const inJson = (prompt: string, schema: string): string =>
  `${prompt}\n\nAnswer with one JSON object and nothing else. It must match this JSON schema:\n${schema}`;

export type LocalAnswer =
  | { ok: true; output: unknown; model: string }
  | { ok: false; reason: string; /** It answered, but not with JSON. */ wrongForm?: boolean };

/**
 * Asks a local model one question in the runner, read-only. `preferred` is the model of the run it is
 * about, so a server is not made to load another. The answer is JSON, unchecked against `schema`.
 */
export async function askLocalModel(
  db: Db,
  question: {
    prompt: string;
    schema: string;
    cwd: string;
    timeoutMs: number;
    preferred?: string | null;
    /** It may not even read files. Then any model will do, but only the one that was asked for. */
    noTools?: boolean;
    /** Files with pictures, where the runner can read them. */
    pictures?: readonly string[];
    /** How often it may use a tool before it has to answer: a small model may search without end. */
    steps?: number;
    how?: HowToRun;
  },
): Promise<LocalAnswer> {
  const route = question.noTools
    ? answeringRoute(db, question.preferred)
    : (localRoute(db, 'opencode', question.preferred) ??
      localRoute(db, 'opencode', firstLocalRoute(db, ['opencode'])?.model));
  if (!route) return { ok: false, reason: 'no local model is ready for it' };
  const model = route.model.name;
  const until = Date.now() + question.timeoutMs;
  const ask = (lowEffort: boolean) => {
    const { file, args, env } = openCodeQuestion(
      adapterEndpoint(route),
      inJson(question.prompt, question.schema),
      question.noTools ? 'none' : 'read',
      { lowEffort, pictures: question.pictures, steps: question.steps },
    );
    const timeoutMs = Math.max(1, until - Date.now());
    return execCommand({
      target: 'runner',
      file,
      args,
      env,
      cwd: question.cwd,
      timeoutMs,
      signIn: 'local',
      ...question.how,
    });
  };
  try {
    // In a chat a person waits, so the model is asked to think little.
    let result = await ask(question.noTools === true);
    // Some servers refuse that for a model that cannot think.
    if (question.noTools && !result.timedOut && result.exitCode !== 0) result = await ask(false);
    if (result.timedOut) return { ok: false, reason: `${model} took too long` };
    if (result.exitCode !== 0) {
      const said = lastWords(result);
      return { ok: false, reason: said || `OpenCode exited ${result.exitCode}` };
    }
    const output = jsonIn(result.stdout);
    return output === undefined
      ? { ok: false, reason: `${model} did not answer in the form asked for`, wrongForm: true }
      : { ok: true, output, model };
  } catch (error) {
    return { ok: false, reason: (error as Error).message };
  }
}
