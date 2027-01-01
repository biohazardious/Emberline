import { AddSkillsBody, type SkillText, UpdateSkillBody } from '@emberline/protocol';
import { eq } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import type { Db } from '../db/index.js';
import { projects } from '../db/schema.js';
import { notFound } from '../errors.js';
import { UPLOAD_BODY_LIMIT } from '../security-headers.js';
import {
  addSkills,
  deleteSkill,
  projectSkillList,
  type SkillOwner,
  skillText,
  updateSkill,
} from '../skills/store.js';

/** The skills under `base`, which names whose they are in `:id`; each change answers with the whole list. */
export function registerSkillRoutes(
  app: FastifyInstance,
  db: Db,
  base: string,
  { owner, answer }: { owner: (id: string) => SkillOwner; answer: (id: string) => unknown },
): void {
  type Owner = { Params: { id: string } };
  type Item = { Params: { id: string; itemId: string } };

  app.post<Owner>(base, { bodyLimit: UPLOAD_BODY_LIMIT }, async (request) => {
    addSkills(db, owner(request.params.id), AddSkillsBody.parse(request.body));
    return answer(request.params.id);
  });

  app.get<Item>(`${base}/:itemId`, async (request): Promise<SkillText> => ({
    text: skillText(db, owner(request.params.id), request.params.itemId),
  }));

  app.patch<Item>(`${base}/:itemId`, { bodyLimit: UPLOAD_BODY_LIMIT }, async (request) => {
    const { id, itemId } = request.params;
    updateSkill(db, owner(id), itemId, UpdateSkillBody.parse(request.body ?? {}));
    return answer(id);
  });

  app.delete<Item>(`${base}/:itemId`, async (request) => {
    const { id, itemId } = request.params;
    deleteSkill(db, owner(id), itemId);
    return answer(id);
  });
}

/** The skills of a single project. */
export function registerProjectSkillRoutes(app: FastifyInstance, db: Db): void {
  const project = (id: string): string => {
    if (!db.select({ id: projects.id }).from(projects).where(eq(projects.id, id)).get())
      throw notFound('no such project');
    return id;
  };
  const base = '/api/projects/:id/skills';
  const answer = (id: string) => projectSkillList(db, project(id));
  app.get<{ Params: { id: string } }>(base, async (request) => answer(request.params.id));
  registerSkillRoutes(app, db, base, { owner: (id) => ({ kind: 'project', id: project(id) }), answer });
}
