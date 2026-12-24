import {
  type AgentId,
  agentCanUse,
  type CreateModelEndpointBody,
  type EndpointModel,
  LOCAL_AGENT_API,
  localModelId,
  MODEL_ID_RE,
  type ModelEndpoint,
  parseLocalModel,
  type UpdateModelEndpointBody,
} from '@emberline/protocol';
import { and, asc, eq, isNull, like, sql } from 'drizzle-orm';
import type { Db } from '../db/index.js';
import { modelEndpoints, runs } from '../db/schema.js';
import { conflict, notFound } from '../errors.js';
import { endpointAddress } from './address.js';
import { modelProblem, type probeEndpoint, unreachableReason } from './probe.js';

export type EndpointRow = typeof modelEndpoints.$inferSelect;

/** Runs that hold a place on a server: starting, working, or handed their prompt. */
export const HOLDS_A_SLOT = sql`(${runs.state} in ('starting', 'working') or (${runs.state} = 'waiting_input' and ${runs.lastEvent} = 'SessionStart' and ${runs.prompt} != ''))`;

const onEndpoint = (id: string) => like(runs.model, `${localModelId(id, '')}%`);

/** How many runs work on the endpoint now. */
export function endpointBusy(db: Db, id: string): number {
  return (
    db
      .select({ n: sql<number>`count(*)` })
      .from(runs)
      .where(and(isNull(runs.endedAt), onEndpoint(id), HOLDS_A_SLOT))
      .get()?.n ?? 0
  );
}

export function endpointRows(db: Db): EndpointRow[] {
  return db.select().from(modelEndpoints).orderBy(asc(modelEndpoints.createdAt)).all();
}

export function endpointRow(db: Db, id: string): EndpointRow | undefined {
  return db.select().from(modelEndpoints).where(eq(modelEndpoints.id, id)).get();
}

/** The keys Emberline holds for endpoints, to mask them wherever text is shown or logged. */
export const endpointSecrets = (db: Db): string[] =>
  endpointRows(db).flatMap((row) => (row.apiKey ? [row.apiKey] : []));

const view = (db: Db, { apiKey, createdAt: _c, updatedAt: _u, ...row }: EndpointRow): ModelEndpoint => ({
  ...row,
  keyConfigured: Boolean(apiKey),
  busy: endpointBusy(db, row.id),
});

export const listEndpoints = (db: Db): ModelEndpoint[] => endpointRows(db).map((row) => view(db, row));

function existing(db: Db, id: string): EndpointRow {
  const row = endpointRow(db, id);
  if (!row) throw notFound('no such model server');
  return row;
}

/** `Living-room PC` as `living-room-pc`, and `-2` when that is taken. */
function freeId(db: Db, name: string): string {
  const base =
    name
      .toLowerCase()
      .normalize('NFKD')
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 28)
      .replace(/-+$/, '') || 'local';
  const taken = new Set(endpointRows(db).map((row) => row.id));
  for (let n = 1; ; n++) {
    const id = n === 1 ? base : `${base}-${n}`;
    if (!taken.has(id)) return id;
  }
}

export function createEndpoint(
  db: Db,
  body: Required<Pick<CreateModelEndpointBody, 'name' | 'kind' | 'baseUrl' | 'maxParallel'>> & {
    apiKey?: string;
  },
  hookUrl: string,
): ModelEndpoint {
  const now = new Date();
  const id = freeId(db, body.name);
  db.insert(modelEndpoints)
    .values({
      id,
      name: body.name,
      kind: body.kind,
      baseUrl: endpointAddress(body.baseUrl, hookUrl),
      apiKey: body.apiKey || null,
      apis: [],
      models: [],
      maxParallel: body.maxParallel,
      lastCheck: null,
      createdAt: now,
      updatedAt: now,
    })
    .run();
  return view(db, existing(db, id));
}

export function updateEndpoint(
  db: Db,
  id: string,
  body: UpdateModelEndpointBody,
  hookUrl: string,
): ModelEndpoint {
  const row = existing(db, id);
  const baseUrl = body.baseUrl === undefined ? row.baseUrl : endpointAddress(body.baseUrl, hookUrl);
  db.update(modelEndpoints)
    .set({
      name: body.name ?? row.name,
      baseUrl,
      apiKey: body.apiKey === undefined ? row.apiKey : body.apiKey || null,
      maxParallel: body.maxParallel ?? row.maxParallel,
      // Another address is another server: what was found out about the old one says nothing.
      ...(baseUrl === row.baseUrl ? {} : { apis: [], models: [], lastCheck: null }),
      updatedAt: new Date(),
    })
    .where(eq(modelEndpoints.id, id))
    .run();
  return view(db, existing(db, id));
}

/** Refused while a run still needs it: that run could neither go on nor move by itself. */
export function removeEndpoint(db: Db, id: string): void {
  existing(db, id);
  const open = db
    .select({ n: sql<number>`count(*)` })
    .from(runs)
    .where(and(onEndpoint(id), isNull(runs.handedOffTo), sql`${runs.state} not in ('done', 'failed')`))
    .get();
  if (open?.n) throw conflict('Runs still use this server. Stop them or move them to another agent first.');
  db.delete(modelEndpoints).where(eq(modelEndpoints.id, id)).run();
}

type Probe = typeof probeEndpoint;

/**
 * Tests the endpoint from the runner and keeps what it learned. With `model`, that model is also asked
 * to call a tool; the answers of earlier model tests stay as they are.
 */
export async function testEndpoint(
  db: Db,
  id: string,
  model: string | undefined,
  probe: Probe,
): Promise<ModelEndpoint> {
  const row = existing(db, id);
  const result = await probe(row, model ? { model } : {});
  if (model && result.reachable && !result.models.some((m) => m.name === model))
    throw notFound('that server has no such model');
  const latest = endpointRow(db, id);
  // Removed, or pointed at another address, while it was tested: the answer is about nothing any more.
  if (!latest || latest.baseUrl !== row.baseUrl) return view(db, latest ?? row);
  const before = new Map(latest.models.map((m) => [m.name, m.toolApis]));
  const models: EndpointModel[] = result.reachable
    ? result.models.map((m) => ({
        ...m,
        toolApis: m.name === model && result.tools ? result.tools.ok : (before.get(m.name) ?? null),
      }))
    : latest.models;
  const tested = models.find((m) => m.name === model);
  db.update(modelEndpoints)
    .set({
      ...(result.reachable ? { apis: result.apis, models } : {}),
      lastCheck: {
        at: new Date().toISOString(),
        reachable: result.reachable,
        problem:
          unreachableReason(row, result) ??
          (models.length === 0
            ? 'The server answers but has no model yet. Download one there, then test again.'
            : tested
              ? modelProblem(tested, result.tools, row.kind)
              : null),
      },
    })
    .where(eq(modelEndpoints.id, id))
    .run();
  return view(db, existing(db, id));
}

/** The models of every endpoint that `agent` can work with, as its catalog lists them. */
export function localModelsFor(db: Db, agent: AgentId): { id: string; label: string; description: string }[] {
  if (!LOCAL_AGENT_API[agent]) return [];
  return endpointRows(db).flatMap((row) =>
    row.models
      .filter((m) => agentCanUse(agent, row.apis, m))
      .map((m) => ({
        id: localModelId(row.id, m.name),
        label: `${m.name} (${row.name})`,
        description: 'Runs on your own server.',
      }))
      // An id is passed to CLIs as one safe word; a name that is not one cannot be used.
      .filter((m) => MODEL_ID_RE.test(m.id)),
  );
}

/**
 * The models that can answer a question without tools: every one on a server that OpenCode can talk to,
 * also one that was never asked to call a tool. Those that can come first.
 */
export function answeringModels(db: Db): { id: string; label: string }[] {
  const all = endpointRows(db)
    .filter((row) => row.apis.includes('chat'))
    .flatMap((row) =>
      row.models.map((m) => ({
        id: localModelId(row.id, m.name),
        label: `${m.name} (${row.name})`,
        tools: agentCanUse('opencode', row.apis, m),
      })),
    )
    .filter((m) => MODEL_ID_RE.test(m.id));
  return [...all.filter((m) => m.tools), ...all.filter((m) => !m.tools)].map(({ id, label }) => ({
    id,
    label,
  }));
}

/** What a CLI needs to work with the local model a run names; undefined when it no longer can. */
export interface LocalRoute {
  endpoint: EndpointRow;
  model: EndpointModel;
}

export function localRoute(
  db: Db,
  agent: string,
  modelId: string | null | undefined,
): LocalRoute | undefined {
  const parsed = parseLocalModel(modelId);
  const endpoint = parsed && endpointRow(db, parsed.endpointId);
  const model = endpoint?.models.find((m) => m.name === parsed?.model);
  return endpoint && model && agentCanUse(agent as AgentId, endpoint.apis, model)
    ? { endpoint, model }
    : undefined;
}

/** The same for a question without tools; undefined when the model or its server is gone. */
export function answeringRoute(db: Db, modelId: string | null | undefined): LocalRoute | undefined {
  const parsed = parseLocalModel(modelId);
  const endpoint = parsed && endpointRow(db, parsed.endpointId);
  const model = endpoint?.models.find((m) => m.name === parsed?.model);
  return endpoint?.apis.includes('chat') && model ? { endpoint, model } : undefined;
}
