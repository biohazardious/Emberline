/** The templates of New task: a person's own, then the ready-made ones. */
import { randomUUID } from 'node:crypto';
import {
  MAX_OWN_TEMPLATES,
  resolvePersona,
  SaveTaskTemplateBody,
  type TaskTemplate,
} from '@emberline/protocol';
import type { FastifyInstance } from 'fastify';
import { type Db, getSetting, setSetting } from '../db/index.js';
import { badRequest, conflict, notFound } from '../errors.js';
import { TASK_TEMPLATES } from '../factory/blueprint.js';

const TEMPLATES_KEY = 'tasks.templates';

type OwnTemplate = SaveTaskTemplateBody & { id: string };

export function registerTaskTemplateRoutes(app: FastifyInstance, db: Db): void {
  const load = () => getSetting<OwnTemplate[]>(db, TEMPLATES_KEY) ?? [];
  const all = (own = load()): TaskTemplate[] => [
    ...own.map(({ id, label, promptTemplate, persona, permissionMode, agent, model, labels }) => ({
      id,
      label,
      category: '',
      // A persona that was deleted since would keep the task from starting.
      persona: resolvePersona(persona),
      permissionMode,
      titlePlaceholder: '',
      promptTemplate,
      agent,
      model,
      labels,
      own: true,
    })),
    ...TASK_TEMPLATES,
  ];
  const save = (own: OwnTemplate[]) => {
    own.sort((a, b) => a.label.localeCompare(b.label));
    setSetting(db, TEMPLATES_KEY, own);
    return all(own);
  };
  const assertNameFree = (own: readonly OwnTemplate[], label: string) => {
    if (own.some((t) => t.label.toLowerCase() === label.toLowerCase()))
      throw conflict(`You already have a template called "${label}".`, 'template_exists');
  };

  app.get('/api/factory/templates', async () => all());

  app.post('/api/factory/templates', async (request, reply) => {
    const body = SaveTaskTemplateBody.parse(request.body);
    const own = load();
    assertNameFree(own, body.label);
    if (own.length >= MAX_OWN_TEMPLATES)
      throw badRequest(`You can save up to ${MAX_OWN_TEMPLATES} templates. Delete one first.`);
    return reply.status(201).send(save([...own, { id: `own-${randomUUID()}`, ...body }]));
  });

  app.put<{ Params: { id: string } }>('/api/factory/templates/:id', async (request) => {
    const body = SaveTaskTemplateBody.parse(request.body);
    const own = load();
    const { id } = request.params;
    if (!own.some((t) => t.id === id)) throw notFound('no such template');
    const others = own.filter((t) => t.id !== id);
    assertNameFree(others, body.label);
    return save([...others, { id, ...body }]);
  });

  app.delete<{ Params: { id: string } }>('/api/factory/templates/:id', async (request) =>
    save(load().filter((t) => t.id !== request.params.id)),
  );
}
