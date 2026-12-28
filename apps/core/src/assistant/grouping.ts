/**
 * Groups as the assistant makes and changes them: a model names projects and a group, and here that is
 * read into a card and carried out through the same routes as the page of a group.
 */
import { randomUUID } from 'node:crypto';
import type {
  AssistantAction,
  AssistantNewGroup,
  AssistantNewProjects,
  ProjectGroup,
} from '@emberline/protocol';
import { ASSISTANT_PROJECT_NAME_MAX, GROUP_NAME_MAX, GROUP_ROLE_MAX } from '@emberline/protocol';
import type { Db } from '../db/index.js';
import { projects } from '../db/schema.js';
import { conflict, notFound, PROJECT_GONE } from '../errors.js';
import { listGroups } from '../project-groups/store.js';
import { slugify } from '../routes/projects.js';
import { clipText } from '../text/control-chars.js';
import { clean, oneLine } from '../tickets/project-summary.js';
import type { Call } from './actions.js';
import type { AssistantScope } from './scope.js';

type Named = { id: string; name: string };
type KnownGroup = NonNullable<AssistantScope['everyGroup']>[number];

const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();
/** Nothing to tell a model off for: the rest of the card can still be done. */
export const ALREADY_THERE = 'These projects are in this group already.';
const NO_PROJECT = 'It named a project that does not exist.';

/** The projects a text names, with commas between them; null when one does not exist. */
export function projectsNamed(scope: AssistantScope, names: string): Named[] | null {
  const all = [...scope.projects, ...(scope.others ?? [])];
  const found = names.split(/[,;]/).flatMap((name) => {
    if (!name.trim()) return [];
    const byName = all.filter((p) => same(p.name, name));
    return [
      all.find((p) => same(p.slug, name) || p.id === name.trim()) ??
        (byName.length === 1 ? byName[0]! : null),
    ];
  });
  if (found.includes(null)) return null;
  return [...new Map(found.map((p) => [p!.id, { id: p!.id, name: p!.name }])).values()];
}

const groupNamed = (scope: AssistantScope, name: string): KnownGroup | undefined =>
  (scope.everyGroup ?? []).find((g) => same(g.name, name) || g.id === name);
const holding = (scope: AssistantScope, projectId: string): KnownGroup | undefined =>
  (scope.everyGroup ?? []).find((g) => g.projects.includes(projectId));

/** The group a new project goes into, as its card shows it; a text when that cannot be. */
export function groupOfNewProject(
  draft: { group: string; group_with: string; uses: string },
  scope: AssistantScope,
): AssistantNewGroup | string | null {
  const name = oneLine(draft.group, GROUP_NAME_MAX);
  const uses = projectsNamed(scope, draft.uses);
  const together = projectsNamed(scope, draft.group_with);
  if (!uses || !together) return NO_PROJECT;
  if (!name && together.length === 0 && uses.length === 0 && !scope.group) return null;
  const members = new Map([...together, ...uses].map((p) => [p.id, p]));
  let group = groupNamed(scope, name) ?? (name ? undefined : groupNamed(scope, scope.group?.id ?? ''));
  // "As a group" in the chat of a project means with that project.
  const [own] = scope.projects;
  if (!group && members.size === 0 && !scope.group && scope.projects.length === 1 && own)
    members.set(own.id, { id: own.id, name: own.name });
  // A project is in one group at most, so the one it has already is meant.
  group ??= [...members.keys()].flatMap((id) => holding(scope, id) ?? [])[0];
  for (const { id, name } of members.values()) {
    const other = holding(scope, id);
    if (other && other.id !== group?.id) return `${name} is already in the group ${other.name}.`;
  }
  return {
    id: group?.id ?? null,
    name: group?.name ?? (name || [...members.values()][0]!.name),
    projects: [...members.values()].filter((p) => !group?.projects.includes(p.id)),
    uses: uses.map((p) => p.id),
  };
}

/** At most this many new projects on one card. */
const NEW_PROJECTS_MAX = 6;
const CONTRACT_MAX = 8_000;
/** Where a project that others use writes down what it offers. */
const CONTRACT_FILE = 'API.md';

/** Several new projects of one group, as their card shows them; a text when that cannot be. */
export function newProjectsOf(
  draft: {
    name: string;
    contract: string;
    projects: readonly { name: string; description: string; uses: string }[];
  },
  scope: AssistantScope,
  /** Asked once already: the first of them then writes down what it offers, and the others wait for that. */
  anyContract = false,
): AssistantNewProjects | string {
  if (draft.projects.length > NEW_PROJECTS_MAX)
    return `At most ${NEW_PROJECTS_MAX} new projects can be made at once.`;
  const made = draft.projects.map((p) => ({
    id: randomUUID(),
    name: oneLine(p.name, ASSISTANT_PROJECT_NAME_MAX),
    description: clipText(clean(p.description).trim(), 4_000) || oneLine(p.name, 200),
  }));
  if (made.some((p) => !slugify(p.name))) return 'name must contain at least one letter or digit';
  if (new Set(made.map((p) => slugify(p.name))).size !== made.length)
    return 'Two new projects cannot have the same name.';
  const there = new Map<string, Named>();
  const uses: string[][] = [];
  for (const [i, p] of draft.projects.entries()) {
    const ids: string[] = [];
    for (const name of p.uses.split(/[,;]/).filter((x) => x.trim())) {
      const own = made.find((m) => same(m.name, name) || slugify(m.name) === slugify(name));
      const [known] = own ? [] : (projectsNamed(scope, name) ?? []);
      if (!own && !known) return NO_PROJECT;
      if (known) there.set(known.id, known);
      const id = own?.id ?? known!.id;
      if (id !== made[i]!.id) ids.push(id);
    }
    uses.push([...new Set(ids)]);
  }
  const contract = clipText(clean(draft.contract).trim(), CONTRACT_MAX);
  // Without a single path or message it says nothing that two sides could build on.
  if (!anyContract && !/\/[a-z]|`[^`]+`|\{[^}]+\}/i.test(contract) && uses.some((ids) => ids.length > 0))
    return 'It did not say how the new projects talk to each other.';
  const group = groupOfNewProject(
    {
      group: draft.name || (scope.group ? '' : made[0]!.name),
      group_with: [...there.keys()].join(','),
      uses: '',
    },
    // The project of this chat is not one of them, unless one of them uses it.
    { ...scope, projects: [], others: [...scope.projects, ...(scope.others ?? [])] },
  );
  if (group === null || typeof group === 'string') return group ?? NO_PROJECT;
  const { uses: _, ...into } = group;
  return { ...into, contract, made: made.map((p, i) => ({ ...p, uses: uses[i]! })) };
}

/** What the agent of a new project is told of the agreement between all of them. */
export function withContract(
  body: string,
  projectId: string,
  { name, contract, made }: AssistantNewProjects,
): string {
  const used = made.some((p) => p.uses.includes(projectId));
  const uses = made.find((p) => p.id === projectId)?.uses ?? [];
  return [
    body,
    (contract || used || uses.length > 0) && `## How the projects of ${name} talk to each other`,
    contract,
    used &&
      `Other projects are built on this, so keep to it. Write what this project offers, with every address, its fields and an example, into \`${CONTRACT_FILE}\`, and say there where it differs from the above.`,
    uses.length > 0 &&
      `Where \`${CONTRACT_FILE}\` in a project that this one uses says something else, that file is right. Build on the real project, not on made-up data.`,
  ]
    .filter(Boolean)
    .join('\n\n');
}

/** Whether an earlier step of the same card takes this project out of its group. */
const leavesBefore = (before: readonly AssistantAction[], projectId: string): boolean =>
  before.some((a) => a.id === 'leave_group' && a.projects?.some((p) => p.id === projectId));

/** Fills in a step about a group; a text when it cannot be done as it was named. */
export function readGroupStep(
  action: AssistantAction,
  draft: { name: string; project: string; value: string },
  scope: AssistantScope,
  before: readonly AssistantAction[],
): string | null {
  const name = oneLine(draft.name, GROUP_NAME_MAX);
  const named = projectsNamed(scope, draft.project);
  if (!named) return NO_PROJECT;
  const group = groupNamed(scope, name) ?? (name ? undefined : groupNamed(scope, scope.group?.id ?? ''));
  switch (action.id) {
    case 'create_group':
    case 'add_to_group': {
      if (named.length === 0) return 'It did not say which projects belong in the group.';
      if (action.id === 'add_to_group' && !group) return 'It named a group that does not exist.';
      const joining = named.filter((p) => !group?.projects.includes(p.id));
      if (joining.length === 0) return ALREADY_THERE;
      for (const p of joining) {
        const other = holding(scope, p.id);
        if (other && !leavesBefore(before, p.id)) return `${p.name} is already in the group ${other.name}.`;
      }
      // One of this name is there already: it is the one that is meant.
      action.id = group ? 'add_to_group' : 'create_group';
      action.group = { id: group?.id ?? null, name: group?.name ?? (name || joining[0]!.name) };
      action.projects = joining;
      return null;
    }
    case 'leave_group': {
      if (named.length === 0) return 'It did not say which projects leave the group.';
      const groups = named.map((p) => holding(scope, p.id));
      const [from] = groups;
      if (!from || groups.some((g) => g?.id !== from.id) || (group && group.id !== from.id))
        return 'It named a project that is not in this group.';
      action.group = { id: from.id, name: from.name };
      action.projects = named;
      return null;
    }
    default: {
      const to = oneLine(draft.value, GROUP_NAME_MAX);
      if (!group) return 'It named a group that does not exist.';
      if (!to) return 'It proposed a step without saying what to do.';
      action.group = { id: group.id, name: group.name };
      action.fields.name = to;
      return null;
    }
  }
}

const idsOf = (group: ProjectGroup): string[] => group.projects.map((p) => p.projectId);
const url = (group: ProjectGroup): string => `/api/project-groups/${group.id}`;

/** The person's press on a step about a group. */
export async function applyGroupStep(db: Db, call: Call, action: AssistantAction): Promise<void> {
  const wanted = (action.projects ?? []).map((p) => p.id);
  const there = new Set(
    db
      .select({ id: projects.id })
      .from(projects)
      .all()
      .map((p) => p.id),
  );
  if (action.id !== 'leave_group' && wanted.some((id) => !there.has(id))) throw notFound(PROJECT_GONE);
  if (action.id === 'create_group') {
    const made = await call<ProjectGroup>('POST', '/api/project-groups', {
      name: action.group!.name,
      projectIds: wanted,
    });
    // The card leads to its chat.
    action.group = { id: made.id, name: made.name };
    return;
  }
  const group = listGroups(db).find((g) => g.id === action.group?.id);
  if (!group) throw conflict('This group does not exist any more.');
  if (action.id === 'rename_group') await call('PATCH', url(group), { name: action.fields.name });
  else
    await call('PATCH', url(group), {
      projectIds:
        action.id === 'leave_group'
          ? idsOf(group).filter((id) => !wanted.includes(id))
          : [...new Set([...idsOf(group), ...wanted])],
    });
}

/** Puts a project that was just made into its group. Done twice, it changes nothing. */
export async function joinGroup(
  db: Db,
  call: Call,
  projectId: string,
  wanted: AssistantNewGroup,
): Promise<string> {
  const there = new Set(
    db
      .select({ id: projects.id })
      .from(projects)
      .all()
      .map((p) => p.id),
  );
  const groups = listGroups(db);
  const members = [...wanted.projects.map((p) => p.id), projectId].filter((id) => there.has(id));
  const group =
    groups.find((g) => idsOf(g).includes(projectId)) ??
    groups.find((g) => g.id === wanted.id) ??
    // Made by an earlier press that went no further, or by the person meanwhile.
    groups.find((g) => wanted.projects.some((p) => idsOf(g).includes(p.id)));
  const missing = members.filter((id) => !group || !idsOf(group).includes(id));
  const joined = !group
    ? await call<ProjectGroup>('POST', '/api/project-groups', { name: wanted.name, projectIds: members })
    : missing.length === 0
      ? group
      : await call<ProjectGroup>('PATCH', url(group), { projectIds: [...idsOf(group), ...missing] });
  const uses = wanted.uses.filter((id) => idsOf(joined).includes(id));
  if (uses.length > 0) await call('PATCH', `${url(joined)}/projects/${projectId}`, { uses });
  return joined.id;
}

/** Puts new projects that are there into their group, with who uses whom. Done twice, it changes nothing. */
export async function joinTogether(db: Db, call: Call, wanted: AssistantNewProjects): Promise<string> {
  const { made, projects: there } = wanted;
  const [first, ...others] = made;
  const groupId = await joinGroup(db, call, first!.id, {
    ...wanted,
    projects: [...there, ...others.map(({ id, name }) => ({ id, name }))],
    uses: [],
  });
  for (const { id, description, uses } of made)
    await call('PATCH', `/api/project-groups/${groupId}/projects/${id}`, {
      role: oneLine(description, GROUP_ROLE_MAX),
      contractFile: made.some((p) => p.uses.includes(id)) ? CONTRACT_FILE : '',
      uses,
    });
  return groupId;
}
