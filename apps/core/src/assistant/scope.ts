/** What a chat of the assistant is about: one project, the projects of a group, or all of them. */
import { type AssistantChatId, groupOfChat } from '@emberline/protocol';
import { asc } from 'drizzle-orm';
import type { Db } from '../db/index.js';
import { projects } from '../db/schema.js';
import { projectIsLocalOnly } from '../endpoints/local-only.js';
import { listGroups } from '../project-groups/store.js';

/** What a model writes as the project of a wish for every project of the chat's group. */
export const ALL_PROJECTS = 'all';

/** A project by the name a model may be told; undefined for one it is not to hear of. */
export type NameOf = (projectId: string) => string | undefined;

/** A place a project can be deployed to, as a model may know it. */
export interface DeployPlaceName {
  name: string;
  server: string;
}

/** What the assistant can name in a proposal. */
export interface AssistantScope {
  projects: { id: string; slug: string; name: string; connected?: boolean; places?: DeployPlaceName[] }[];
  groups: { id: string; name: string }[];
  /** The group the chat is about: `projects` are its projects, and one answer can be for several. */
  group?: { id: string; name: string };
  /** The chat is about a project that uses only local models: nothing of it goes into a new one. */
  localOnly?: boolean;
  /** The projects this chat is not about, only to be put into a group and to have their app run. */
  others?: { id: string; slug: string; name: string }[];
  /** Every group that may be spoken of, with the ids of its projects. */
  everyGroup?: { id: string; name: string; projects: string[] }[];
  /** The short names of the projects this chat is not about, also those no model may hear of. */
  elsewhere?: string[];
}

/** The projects of a chat's group; none when it was deleted. */
export const projectsOfGroup = (db: Db, groupId: string): string[] =>
  listGroups(db)
    .find((g) => g.id === groupId)
    ?.projects.map((p) => p.projectId) ?? [];

/** Only local models may answer here: it is about a project that uses nothing else. */
export function chatIsLocalOnly(db: Db, chat: AssistantChatId): boolean {
  if (chat === null) return false;
  const groupId = groupOfChat(chat);
  return (groupId === null ? [chat] : projectsOfGroup(db, groupId)).some((id) => projectIsLocalOnly(db, id));
}

/**
 * The projects and groups the chat is about. For a model in the cloud those that use only local
 * models are not there, nor a group with one of them in it.
 */
export function assistantScope(
  db: Db,
  chat: AssistantChatId,
  cloud: boolean,
  /** The places that a project can be deployed to. */
  placesOf: (projectId: string) => DeployPlaceName[] = () => [],
): AssistantScope {
  const all = db
    .select({ id: projects.id, slug: projects.slug, name: projects.name, repoUrl: projects.repoUrl })
    .from(projects)
    .orderBy(asc(projects.name))
    .all();
  const hidden = new Set(cloud ? all.filter((p) => projectIsLocalOnly(db, p.id)).map((p) => p.id) : []);
  const groups = listGroups(db);
  const groupId = groupOfChat(chat);
  const group = groups.find((g) => g.id === groupId);
  const members = new Set(group?.projects.map((p) => p.projectId));
  const about = (id: string) => (groupId === null ? chat === null || id === chat : members.has(id));
  const open = groups.filter((g) => !g.projects.some((p) => hidden.has(p.projectId)));
  return {
    projects: all
      .filter((p) => !hidden.has(p.id) && about(p.id))
      .map(({ repoUrl, ...p }) => ({ ...p, connected: repoUrl !== null, places: placesOf(p.id) })),
    others: all
      .filter((p) => !hidden.has(p.id) && !about(p.id))
      .map(({ id, slug, name }) => ({ id, slug, name })),
    everyGroup: open.map((g) => ({
      id: g.id,
      name: g.name,
      projects: g.projects.map((p) => p.projectId),
    })),
    groups: open
      .filter((g) => g.projects.length > 0)
      .filter((g) => (groupId === null ? g.projects.some((p) => about(p.projectId)) : g.id === groupId))
      .map((g) => ({ id: g.id, name: g.name })),
    ...(group ? { group: { id: group.id, name: group.name } } : {}),
    localOnly: chatIsLocalOnly(db, chat),
    elsewhere: all.filter((p) => hidden.has(p.id) || !about(p.id)).map((p) => p.slug),
  };
}

/** The group of the one project a chat is about. */
export const ownGroup = (
  scope: AssistantScope,
): NonNullable<AssistantScope['everyGroup']>[number] | undefined =>
  scope.group || scope.projects.length !== 1
    ? undefined
    : scope.everyGroup?.find((g) => g.projects.length > 1 && g.projects.includes(scope.projects[0]!.id));

/** The projects that a wish for all of them left out, with the reasons. */
export function leftOutText(leftOut: ReadonlyMap<string, string>): string {
  const reasons = new Map<string, string[]>();
  for (const [name, why] of leftOut) reasons.set(why, [...(reasons.get(why) ?? []), name]);
  return [...reasons].map(([why, names]) => `Left out: ${names.join(', ')}. ${why}`).join('\n');
}
