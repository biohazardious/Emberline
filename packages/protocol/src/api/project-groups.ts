/** API contracts: groups of projects that belong to one product (`/api/project-groups`). */
import { z } from 'zod';
import { AgentPersona } from './personas.js';
import { TicketPriority, TicketStatus } from './tickets.js';

export const GROUP_NAME_MAX = 60;
/** About 250 tokens: every task in the group carries them. */
export const GROUP_NOTES_MAX = 1_000;
export const GROUP_ROLE_MAX = 160;
export const GROUP_CONTRACT_MAX = 200;
/** The longest text about the group that a prompt carries, in characters; beside the project summary's own. */
export const GROUP_CONTEXT_MAX = 3_000;
export const GROUP_PROJECTS_MAX = 100;

/**
 * How the text about the group starts in a run's prompt. It is always the last part, so what comes
 * after this can be cut or written again.
 */
export const GROUP_CONTEXT_HEADING = '## Related projects';
export const GROUP_CONTEXT_INTRO =
  'This project is part of a group of projects that make one product. Emberline wrote this from what is stored about them.';

const MARKER = `${GROUP_CONTEXT_HEADING}\n\n${GROUP_CONTEXT_INTRO}`;

export const hasGroupContext = (prompt: string): boolean => prompt.includes(MARKER);

/** A run's prompt without the text about its project's group. */
export const withoutGroupContext = (prompt: string): string => {
  const at = prompt.indexOf(MARKER);
  return at === -1 ? prompt : prompt.slice(0, at).trimEnd();
};

/** A file inside a project: relative, with forward slashes, and never out of its folder. */
export const isContractFile = (file: string): boolean =>
  // eslint-disable-next-line no-control-regex
  !/^[/~]|^[a-z]:|[\\`\u0000-\u001f\u007f]/i.test(file) &&
  file.split('/').every((part) => part !== '' && part !== '.' && part !== '..');

export const ProjectGroupMember = z.object({
  projectId: z.string(),
  /** What the project is for, in one line. */
  role: z.string(),
  /** The file that describes what others can use of it, such as `docs/openapi.yaml`; empty for none. */
  contractFile: z.string(),
  /** Ids of the projects it uses. */
  uses: z.array(z.string()),
});
export type ProjectGroupMember = z.infer<typeof ProjectGroupMember>;

export const ProjectGroup = z.object({
  id: z.string(),
  name: z.string(),
  /** The person's notes, given to every task in the group. */
  notes: z.string(),
  projects: z.array(ProjectGroupMember),
  createdAt: z.string(),
});
export type ProjectGroup = z.infer<typeof ProjectGroup>;

const GroupName = z.string().trim().min(1).max(GROUP_NAME_MAX);
const ProjectIds = z.array(z.string().min(1)).max(GROUP_PROJECTS_MAX);

export const CreateProjectGroupBody = z.object({ name: GroupName, projectIds: ProjectIds }).strict();
export type CreateProjectGroupBody = z.input<typeof CreateProjectGroupBody>;

/** `dropWaits`: tasks that wait for a task of a project that leaves stop waiting for it. */
export const UpdateProjectGroupBody = z
  .object({
    name: GroupName.optional(),
    notes: z.string().trim().max(GROUP_NOTES_MAX).optional(),
    projectIds: ProjectIds.optional(),
    dropWaits: z.boolean().optional(),
  })
  .strict();
export type UpdateProjectGroupBody = z.input<typeof UpdateProjectGroupBody>;

export const UpdateProjectGroupMemberBody = z
  .object({
    role: z.string().trim().max(GROUP_ROLE_MAX).optional(),
    contractFile: z
      .string()
      .trim()
      .max(GROUP_CONTRACT_MAX)
      .refine(
        (file) => file === '' || isContractFile(file),
        'Give a file inside the project, such as docs/openapi.yaml.',
      )
      .optional(),
    uses: ProjectIds.optional(),
  })
  .strict();
export type UpdateProjectGroupMemberBody = z.input<typeof UpdateProjectGroupMemberBody>;

/** A task of the group, as much as another project's task needs to wait for it. */
export const GroupTicket = z.object({
  id: z.string(),
  projectId: z.string(),
  key: z.string(),
  title: z.string(),
  status: TicketStatus,
  dependsOn: z.array(z.string()),
});
export type GroupTicket = z.infer<typeof GroupTicket>;

/** A task a plan proposes; it exists on no board yet. */
export const GroupPlanTask = z.object({
  /** Its name inside the plan. */
  id: z.string(),
  projectId: z.string(),
  title: z.string(),
  body: z.string(),
  persona: AgentPersona,
  priority: TicketPriority,
  /** The tasks of the plan it waits for. */
  after: z.array(z.string()),
  /** Ids of the tasks on the boards it waits for. */
  waitsFor: z.array(z.string()),
});
export type GroupPlanTask = z.infer<typeof GroupPlanTask>;

/** One feature an agent plans across a group, until the person adds its tasks or dismisses it. */
export const GroupPlan = z.object({
  /** The task that makes the plan, and its project. */
  ticketId: z.string(),
  projectId: z.string(),
  key: z.string(),
  title: z.string(),
  runId: z.string().nullable(),
  /** `saved`: not started; `planning`: its agent works; `proposed`: ready to decide on; `empty`: the agent stopped without a plan. */
  status: z.enum(['saved', 'planning', 'proposed', 'empty']),
  /** In an order that works: each after those it waits for. */
  tasks: z.array(GroupPlanTask),
  /** The tasks on the boards that some of them wait for. */
  waitsFor: z.array(GroupTicket.omit({ dependsOn: true })),
});
export type GroupPlan = z.infer<typeof GroupPlan>;

/** `taskIds`: only these of the plan's tasks; `start`: they start by themselves, in order. */
export const AddGroupPlanBody = z
  .object({ taskIds: z.array(z.string()).min(1).optional(), start: z.boolean() })
  .strict();
export type AddGroupPlanBody = z.infer<typeof AddGroupPlanBody>;

/** One task that waits for a task of another project. */
export const CrossProjectWait = z.object({
  ticketId: z.string(),
  key: z.string(),
  title: z.string(),
  project: z.string(),
  dependsOnKey: z.string(),
  dependsOnProject: z.string(),
});
export type CrossProjectWait = z.infer<typeof CrossProjectWait>;

/** Code of the refusal (409) that names the tasks still waiting across a project that would leave. */
export const GROUP_WAITS_CODE = 'tasks_waiting';
