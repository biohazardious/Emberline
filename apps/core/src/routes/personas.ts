import {
  type AgentId,
  CreatePersonaBody,
  type FactorySettings,
  isLocalModel,
  type Language,
  type Persona,
  type PersonaUse,
  RemovePersonaBody,
  type Route,
  selectProviderModelByRank,
  type SuggestedSetup,
  SuggestSetupBody,
  UpdatePersonaBody,
} from '@emberline/protocol';
import type { FastifyInstance } from 'fastify';
import type { Db } from '../db/index.js';
import { HttpError } from '../errors.js';
import { languageName } from '../i18n.js';
import {
  addPersona,
  editPersona,
  readPersonas,
  removePersona,
  resetPersona,
  restorePersona,
} from '../factory/personas.js';
import { settingsView } from '../factory/settings-view.js';
import { chainOf, getFactorySettings, updateFactorySettings } from '../factory/settings.js';
import { suggestSetup } from '../factory/suggest-setup.js';
import type { Scheduler } from '../scheduler/service.js';
import type { TicketService } from '../tickets/service.js';

/** The added persona's first route: its model's strength is the one it aims for. */
function atStrength(chain: readonly Route[], strength: number): Route[] {
  return chain.map((route, i) =>
    i > 0 || route.model === 'auto' || isLocalModel(route.model)
      ? route
      : { ...route, model: selectProviderModelByRank(route.agent, strength) },
  );
}

/** Personas and who works for them. Each change answers with the settings, which carry the list. */
export function registerPersonaRoutes(
  app: FastifyInstance,
  deps: {
    db: Db;
    tickets: Pick<TicketService, 'openWith' | 'moveOpenTasks'>;
    scheduler: Pick<Scheduler, 'state'>;
    installed: (agent: AgentId) => boolean;
    cwd: string;
  },
): void {
  const { db, tickets } = deps;
  readPersonas(db);
  /** The suggestion being made; a second click waits for it instead of paying for another. */
  let suggesting: { wish: string; language: Language; answer: Promise<SuggestedSetup> } | null = null;

  app.post('/api/personas', async (request, reply): Promise<FactorySettings> => {
    const body = CreatePersonaBody.parse(request.body ?? {});
    const before = getFactorySettings(db);
    const source = before.personas.find((p) => p.id === (body.copyOf ?? body.basedOn));
    if (!source) throw new HttpError(400, 'bad_request', 'There is no such persona to copy.');
    const added = addPersona(db, body);
    const chain = chainOf(before, source.id);
    // It may use what the persona it starts from may use. An empty list means everyone, so it stays empty.
    const allow = <T extends { personas: string[] }>(entries: T[]): T[] =>
      entries.map((e) =>
        e.personas.includes(source.id) ? { ...e, personas: [...e.personas, added.id] } : e,
      );
    updateFactorySettings(db, {
      personaRoutes: {
        [added.id]: added.strength === source.strength ? chain : atStrength(chain, added.strength),
      },
      mcpServers: allow(before.mcpServers),
      skillPlugins: allow(before.skillPlugins),
    });
    reply.code(201);
    return settingsView(getFactorySettings(db));
  });

  app.patch<{ Params: { id: string } }>('/api/personas/:id', async (request): Promise<FactorySettings> => {
    editPersona(db, request.params.id, UpdatePersonaBody.parse(request.body ?? {}));
    return settingsView(getFactorySettings(db));
  });

  app.get<{ Params: { id: string } }>('/api/personas/:id/use', async (request): Promise<PersonaUse> => {
    return { openTasks: tickets.openWith(request.params.id) };
  });

  app.delete<{ Params: { id: string } }>('/api/personas/:id', async (request): Promise<FactorySettings> => {
    const { replacement } = RemovePersonaBody.parse(request.body ?? {});
    const removed: Persona = removePersona(db, request.params.id, replacement);
    tickets.moveOpenTasks(removed.id, replacement);
    return settingsView(getFactorySettings(db));
  });

  app.post<{ Params: { id: string } }>(
    '/api/personas/:id/restore',
    async (request): Promise<FactorySettings> => {
      restorePersona(db, request.params.id);
      return settingsView(getFactorySettings(db));
    },
  );

  app.post<{ Params: { id: string } }>(
    '/api/personas/:id/reset',
    async (request): Promise<FactorySettings> => {
      resetPersona(db, request.params.id);
      return settingsView(getFactorySettings(db));
    },
  );

  app.post('/api/personas/suggest-setup', async (request): Promise<SuggestedSetup> => {
    const { wish } = SuggestSetupBody.parse(request.body ?? {});
    const { language } = getFactorySettings(db);
    if (suggesting?.wish === wish && suggesting.language === language) return suggesting.answer;
    const answer = suggestSetup(db, {
      wish,
      cwd: deps.cwd,
      installed: deps.installed,
      windows: deps.scheduler.state().windows,
      languageName: languageName(language),
    });
    const mine = { wish, language, answer };
    suggesting = mine;
    try {
      return await answer;
    } finally {
      if (suggesting === mine) suggesting = null;
    }
  });
}
