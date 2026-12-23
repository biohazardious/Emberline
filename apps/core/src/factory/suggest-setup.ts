/** Suggest a setup: an AI picks an agent, a model and fallbacks for each persona. Nothing is stored. */
import {
  type AgentId,
  type AgentModelId,
  activePersonas,
  isLocalModel,
  laneCovers,
  laneOf,
  MAX_ROUTES,
  modelLabel,
  PROVIDER_REGISTRY,
  type QuotaWindow,
  readyAgents,
  type ReadyAgent,
  type Route,
  sameRoute,
  setupModels,
  type SuggestedSetup,
} from '@emberline/protocol';
import { z } from 'zod';
import type { Db } from '../db/index.js';
import { askLocalModel, firstLocalRoute } from '../endpoints/local-only.js';
import { HttpError } from '../errors.js';
import { clipCodeUnits } from '../text/control-chars.js';
import { runStructuredCommand, structuredCommand } from './rival-critic.js';
import { chainOf, getFactorySettings, routeUsable } from './settings.js';

const SUGGEST_TIMEOUT_MS = 2 * 60_000;
/** A local model may have to be loaded first. */
const LOCAL_TIMEOUT_MS = 5 * 60_000;

const Answer = z.object({
  personas: z.array(
    z.object({
      persona: z.string(),
      agents: z.array(z.object({ agent: z.string(), model: z.string() })),
      reason: z.string().default(''),
    }),
  ),
});

const SCHEMA = JSON.stringify({
  type: 'object',
  properties: {
    personas: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          persona: { type: 'string' },
          agents: {
            type: 'array',
            items: {
              type: 'object',
              properties: { agent: { type: 'string' }, model: { type: 'string' } },
              required: ['agent', 'model'],
              additionalProperties: false,
            },
          },
          reason: { type: 'string' },
        },
        required: ['persona', 'agents', 'reason'],
        additionalProperties: false,
      },
    },
  },
  required: ['personas'],
  additionalProperties: false,
});

export function buildSetupPrompt(input: {
  agents: readonly ReadyAgent[];
  windows: readonly QuotaWindow[];
  wish: string;
  languageName: string;
}): string {
  const personas = activePersonas().map(
    (p) => `- ${p.id} (${p.label}), aims for strength ${p.strength}: ${p.hint || 'no description'}`,
  );
  const agents = input.agents.map((ready) => {
    const models = setupModels(ready.agent).map((m) => {
      const limited = input.windows.some((w) => laneCovers(w, laneOf({ ...ready, model: m.id })));
      const notes = [
        `strength ${m.rank}`,
        ...m.capabilities,
        ...(m.source === 'local' ? ["runs on the person's own server"] : []),
        ...(limited ? ['at its usage limit now'] : []),
      ];
      return `  - ${m.id} (${m.label}): ${notes.join(', ')}. ${m.description}`.trimEnd();
    });
    const pays = ready.credential === 'api_key' ? 'paid per token' : 'a subscription with usage limits';
    return [`- ${ready.agent} (${PROVIDER_REGISTRY[ready.agent].label}), ${pays}:`, ...models].join('\n');
  });
  return [
    'You choose which coding agent and model does the work of each persona in Emberline, an app that runs coding agents for a person.',
    `Give each persona a first agent and up to ${MAX_ROUTES - 1} fallbacks, best first. A fallback takes over when the one before it has reached its usage limit or fails, so prefer another agent, or at least another model.`,
    'Match the strength a persona aims for (1 weakest, 5 strongest), spread the load over the agents, and prefer another agent for checking work than the one that writes the code. Use an agent that is paid per token only as a first choice when nothing else fits, or when the person asks for it.',
    `Use only the persona, agent and model ids below. Cover every persona. Write "reason" as one short sentence for the person, in ${input.languageName}. Do not read files or run commands.`,
    `Personas:\n${personas.join('\n')}`,
    `Agents and their models:\n${agents.join('\n')}`,
    ...(input.wish
      ? [
          `What the person wants (follow it where it conflicts with the advice above):\n"""\n${input.wish}\n"""`,
        ]
      : []),
  ].join('\n\n');
}

/** The answer as chains that can be saved: unknown personas, agents and models are left out. */
export function readSetupAnswer(output: unknown, agents: readonly ReadyAgent[]): SuggestedSetup['choices'] {
  const parsed = Answer.safeParse(output);
  if (!parsed.success) return [];
  const seen = new Set<string>();
  const personas = new Set(activePersonas().map((p) => p.id));
  return parsed.data.personas.flatMap(({ persona, agents: steps, reason }) => {
    if (!personas.has(persona) || seen.has(persona)) return [];
    const chain: Route[] = [];
    for (const step of steps) {
      const ready = agents.find((a) => a.agent === step.agent);
      if (!ready || step.model === 'auto' || !setupModels(ready.agent).some((m) => m.id === step.model))
        continue;
      const route: Route = {
        agent: ready.agent,
        model: step.model,
        credential: isLocalModel(step.model) ? 'login' : ready.credential,
      };
      if (!chain.some((r) => sameRoute(r, route))) chain.push(route);
    }
    if (chain.length === 0) return [];
    seen.add(persona);
    return [{ persona, chain: chain.slice(0, MAX_ROUTES), reason: clipCodeUnits(reason.trim(), 300) }];
  });
}

/**
 * Asks the first ready agent that can answer in a fixed form (Claude, then Antigravity), else a model
 * on the person's own server. The Product Owner's model answers: weighing work is its job.
 */
export async function suggestSetup(
  db: Db,
  input: {
    wish: string;
    cwd: string;
    installed: (agent: AgentId) => boolean;
    windows: readonly QuotaWindow[];
    languageName: string;
  },
): Promise<SuggestedSetup> {
  const agents = readyAgents(getFactorySettings(db), input.installed);
  if (agents.length === 0)
    throw new HttpError(409, 'no_agent_ready', 'No agent is ready. Install and sign in to one under Agents.');
  const prompt = buildSetupPrompt({ ...input, agents });
  const planner = chainOf(getFactorySettings(db), 'product_owner');
  const open = (route: Route) =>
    routeUsable(db, route) && !input.windows.some((w) => laneCovers(w, laneOf(route)));
  const failures: string[] = [];
  for (const agent of ['claude', 'antigravity'] as const) {
    const ready = agents.find((a) => a.agent === agent);
    if (!ready) continue;
    const own = planner.find((r) => r.agent === agent && !isLocalModel(r.model))?.model;
    const model: AgentModelId = own && own !== 'auto' ? own : agent === 'claude' ? 'opus' : 'auto';
    if (!open({ ...ready, model })) {
      failures.push(`${PROVIDER_REGISTRY[agent].shortLabel} is at its usage limit`);
      continue;
    }
    const command = structuredCommand(agent, prompt, model, SCHEMA);
    if (!command) continue;
    const said = await runStructuredCommand(agent, command, input.cwd, SUGGEST_TIMEOUT_MS);
    const choices = said.ok ? readSetupAnswer(said.output, agents) : [];
    if (choices.length > 0)
      return {
        by: agent === 'claude' ? modelLabel(agent, model) : PROVIDER_REGISTRY[agent].label,
        choices,
      };
    failures.push(
      said.ok ? `${PROVIDER_REGISTRY[agent].shortLabel} named no agent that is ready` : said.reason,
    );
  }
  if (firstLocalRoute(db, ['opencode'])) {
    const said = await askLocalModel(db, {
      prompt,
      schema: SCHEMA,
      cwd: input.cwd,
      timeoutMs: LOCAL_TIMEOUT_MS,
    });
    const choices = said.ok ? readSetupAnswer(said.output, agents) : [];
    if (said.ok && choices.length > 0) return { by: said.model, choices };
    failures.push(said.ok ? `${said.model} named no agent that is ready` : said.reason);
  }
  if (failures.length === 0)
    throw new HttpError(
      409,
      'no_agent_can_suggest',
      'A suggestion needs Claude, Antigravity or a model on your own server. The ready-made setups work without one.',
    );
  throw new HttpError(502, 'suggest_failed', `No suggestion came back: ${failures.join('; ')}`);
}
