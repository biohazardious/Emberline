/** API contracts: the built-in assistant (`/api/assistant`), a chat that starts tasks. */
import { z } from 'zod';
import { AssistantChange, AssistantChangeYes, AssistantSettingsPage } from './assistant-changes.js';
import { AssistantAction } from './assistant-actions.js';
import { AssistantRoute } from './assistant-route.js';
import { DeployBody, Deployment } from './deploy.js';
import { AgentPersona } from './personas.js';
import { type MaterialLimits, ProjectMaterialInput } from './project-materials.js';
import { RunStatus } from './run-status.js';
import { AgentId } from './runs.js';
import { TicketStatus } from './tickets.js';

export const ASSISTANT_TEXT_MAX = 4_000;
export const ASSISTANT_TASKS_MAX = 8;
/** Entries of one card in the chat of a group, where one wish can stand for every project. */
export const ASSISTANT_GROUP_ENTRIES_MAX = 100;
export const ASSISTANT_PROJECT_NAME_MAX = 80;
export const ASSISTANT_TITLE_MAX = 200;
export const ASSISTANT_BODY_MAX = 8_000;
const MB = 1024 * 1024;
/** Files with one message. */
export const ASSISTANT_FILE_LIMITS: MaterialLimits = {
  maxFiles: 5,
  maxFileBytes: 10 * MB,
  maxTotalBytes: 20 * MB,
};
/** The small copy of a picture that the browser makes for the model that answers. */
export const ASSISTANT_VIEW = { maxPixels: 1_568, maxBytes: MB };
/** Roughly what the small copy of a picture costs. */
export const pictureTokens = (width: number, height: number): number => Math.ceil((width * height) / 750);

const GROUP_CHAT = 'group:';
/** What a chat is about, in one word: a project's id, a group as `group:<id>`, or null for all projects. */
export type AssistantChatId = string | null;
export const groupChat = (groupId: string): string => `${GROUP_CHAT}${groupId}`;
/** The group a chat is about; null for any other chat. */
export const groupOfChat = (chat: AssistantChatId): string | null =>
  chat?.startsWith(GROUP_CHAT) ? chat.slice(GROUP_CHAT.length) : null;
export const chatOf = (about: { projectId: string | null; groupId?: string | null }): AssistantChatId =>
  about.groupId ? groupChat(about.groupId) : about.projectId;
export const aboutChat = (chat: AssistantChatId): { projectId: string | null; groupId: string | null } => {
  const groupId = groupOfChat(chat);
  return { projectId: groupId === null ? chat : null, groupId };
};

/** Tokens a day until a person chooses another limit. */
export const ASSISTANT_DAILY_TOKENS = 300_000;

/** Who answers until a person chooses: the first of these that is ready. OpenCode needs a model on the person's own server. */
export const ASSISTANT_AGENTS: readonly AgentId[] = [
  'claude',
  'codex',
  'copilot',
  'antigravity',
  'aider',
  'opencode',
];
export const ASSISTANT_FALLBACKS_MAX = 3;

/**
 * What waits for the person's press. `plan`: everything. `half_auto`: only what cannot be taken back and
 * what changes the live site. `full_auto`: nothing.
 */
export const AssistantMode = z.enum(['plan', 'half_auto', 'full_auto']);
export type AssistantMode = z.infer<typeof AssistantMode>;

export const AssistantSettings = z.object({
  /** Off hides the button. */
  enabled: z.boolean().default(true),
  /** Null until a person chooses: Emberline picks an agent that is ready. */
  route: AssistantRoute.nullable().default(null),
  /** Asked in this order when the first one is at its limit or fails: other models, other agents. */
  fallbacks: z.array(AssistantRoute).max(ASSISTANT_FALLBACKS_MAX).default([]),
  /** Null: no limit. */
  dailyTokenLimit: z.number().int().min(10_000).max(100_000_000).nullable().default(ASSISTANT_DAILY_TOKENS),
  mode: AssistantMode.default('plan'),
});
export type AssistantSettings = z.infer<typeof AssistantSettings>;

export const UpdateAssistantSettingsBody = z
  .object({
    enabled: z.boolean(),
    route: AssistantRoute,
    fallbacks: AssistantSettings.shape.fallbacks.unwrap(),
    dailyTokenLimit: AssistantSettings.shape.dailyTokenLimit.unwrap(),
    mode: AssistantMode,
  })
  .partial()
  .strict();
export type UpdateAssistantSettingsBody = z.input<typeof UpdateAssistantSettingsBody>;

export const AssistantView = AssistantSettings.extend({
  /** The newest message of all chats, so that a page showing another chat can say so. */
  latest: z
    .object({
      projectId: z.string().nullable(),
      groupId: z.string().optional(),
      id: z.number().int(),
      /** Its answer is still on the way. */
      thinking: z.boolean().optional(),
    })
    .nullable(),
  /** The agents that could answer now: installed and signed in, or with a model on the person's own server. */
  ready: z.array(AgentId),
  /** The models on the person's own servers. It uses no tools, so also those that agents cannot work with. */
  localModels: z.array(z.object({ id: z.string(), label: z.string() })),
  /** What the assistant used since midnight, on the server's clock. */
  today: z.object({
    messages: z.number().int(),
    tokens: z.number().int(),
    /** Some of it is an estimate: not every agent says what it used. */
    estimated: z.boolean(),
  }),
});
export type AssistantView = z.infer<typeof AssistantView>;

/** The steps the assistant can propose: a task for an agent, or a check of the app in the browser. */
export const AssistantTask = z.object({
  /** Its name inside the proposal. */
  id: z.string(),
  kind: z.enum(['task', 'browser_check']),
  title: z.string(),
  /** What the agent is told; for a check, what to look at. */
  body: z.string(),
  persona: AgentPersona,
  /** The tasks of the proposal it waits for; each stands before it. */
  after: z.array(z.string()),
  /** Tasks the project has already, which must be done first. */
  waitsFor: z
    .array(
      z.object({
        id: z.string(),
        key: z.string(),
        /** The name of its project, when that is another one. */
        project: z.string().optional(),
      }),
    )
    .optional(),
  /** The person's files its agent gets, by id. */
  files: z.array(z.string()).optional(),
  /** The agent and model the person named; without one, the persona's. */
  route: AssistantRoute.optional(),
});
export type AssistantTask = z.infer<typeof AssistantTask>;

/** The group that a new project of a card goes into. */
export const AssistantNewGroup = z.object({
  /** Null for a group that is made with it. */
  id: z.string().nullable(),
  name: z.string(),
  /** The projects that come into the group along with it. */
  projects: z.array(z.object({ id: z.string(), name: z.string() })),
  /** Ids of the projects of the group that the new one uses. */
  uses: z.array(z.string()),
});
export type AssistantNewGroup = z.infer<typeof AssistantNewGroup>;

/** Several new projects of one group, which the person's yes creates together. */
export const AssistantNewProjects = AssistantNewGroup.omit({ uses: true }).extend({
  /** How the projects talk to each other; each agent gets it. */
  contract: z.string(),
  made: z.array(
    z.object({
      id: z.string(),
      name: z.string(),
      description: z.string(),
      /** Ids of the projects it uses. */
      uses: z.array(z.string()),
      created: z.boolean().optional(),
    }),
  ),
});
export type AssistantNewProjects = z.infer<typeof AssistantNewProjects>;

/** A task of a card that is about several projects of a group. */
export const AssistantGroupTask = AssistantTask.extend({ projectId: z.string() });
export type AssistantGroupTask = z.infer<typeof AssistantGroupTask>;

/** How long a wish about merging holds: for this request, for its project from now on, or everywhere. */
export const AssistantMergeScope = z.enum(['request', 'project', 'all']);
export type AssistantMergeScope = z.infer<typeof AssistantMergeScope>;

export const AssistantProposal = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('tasks'),
    /** For a new project, the id it gets. */
    projectId: z.string(),
    /** The tasks are the first ones of a project that the person's yes creates. */
    newProject: z
      .object({
        name: z.string(),
        /** What it is, for its PROJECT.md. */
        description: z.string(),
        /** It is there, also when its tasks could not be made yet. */
        created: z.boolean().optional(),
        group: AssistantNewGroup.optional(),
      })
      .optional(),
    tasks: z.array(AssistantTask),
    /** The person asked for the merge into main, or for the push: it is ticked on the card. */
    merge: z.boolean().optional(),
    push: z.boolean().optional(),
    /** The person wants to look at the work before it is merged, whatever the project does. */
    review: z.boolean().optional(),
    /** How long the wish about merging holds; without it, for this request. */
    mergeFor: AssistantMergeScope.optional(),
    /** The person is asked to deploy once all of it is merged. */
    deploy: z.boolean().optional(),
    /** The name of the place they want it at, where the project has several. */
    place: z.string().optional(),
  }),
  /** Tasks in several projects of a group, started with one yes. */
  z.object({
    kind: z.literal('group_tasks'),
    /** Empty until the group is made, with `newProjects`. */
    groupId: z.string(),
    newProjects: AssistantNewProjects.optional(),
    /** Each after those it waits for, which can be in another project. */
    tasks: z.array(AssistantGroupTask),
    merge: z.boolean().optional(),
    push: z.boolean().optional(),
    review: z.boolean().optional(),
    mergeFor: AssistantMergeScope.optional(),
    /** The projects the person asked to deploy once their work is merged. */
    deploy: z.array(z.string()).optional(),
    place: z.string().optional(),
  }),
  /** What is merged already, on the person's server. It needs a yes to exactly the commit shown. */
  z.object({ kind: z.literal('deploy'), projectId: z.string(), place: z.string().optional() }),
  /** One feature planned across a group by an agent, whose tasks wait for a yes of their own. */
  z.object({
    kind: z.literal('group_plan'),
    groupId: z.string(),
    request: z.string(),
    files: z.array(z.string()).optional(),
  }),
  /** What the person asked concerns other projects of the group too: it is asked again in the group's chat. */
  z.object({
    kind: z.literal('group_chat'),
    groupId: z.string(),
    /** The question there, once it was asked. */
    messageId: z.number().int().optional(),
  }),
  /** Settings, and things to add. Never applied without the person's press. */
  z.object({
    kind: z.literal('settings'),
    changes: z.array(AssistantChange),
    /** Where in Settings the person does what cannot be done from the chat. */
    pages: z.array(AssistantSettingsPage),
  }),
  /** Steps that Emberline does itself, one after the other. */
  z.object({ kind: z.literal('actions'), actions: z.array(AssistantAction) }),
]);
export type AssistantProposal = z.infer<typeof AssistantProposal>;

/** A file a person gave the assistant. */
export const AssistantFile = z.object({
  id: z.string(),
  name: z.string(),
  mimeType: z.string(),
  sizeBytes: z.number().int(),
  /** There is a small copy to show. */
  picture: z.boolean(),
  /** The person deleted it; its name stays with the message. */
  gone: z.boolean().optional(),
});
export type AssistantFile = z.infer<typeof AssistantFile>;

/** The branch a push goes to, and the Git server it is on. */
export const AssistantPushTarget = z.object({ url: z.string(), branch: z.string() });
export type AssistantPushTarget = z.infer<typeof AssistantPushTarget>;

/** What the project does by itself after a task's agent is done, whatever the person ticks on the card. */
export const AssistantAftermath = z.object({
  /** Work is merged into main when its checks pass; otherwise it waits for a review. */
  merges: z.boolean(),
  /** Main is pushed after each merge. */
  pushes: z.boolean(),
  /** Where a push would go; null without a connected repository. */
  pushTo: AssistantPushTarget.nullable(),
  /** The names of the places it can be deployed to. */
  deployTo: z.array(z.string()),
});
export type AssistantAftermath = z.infer<typeof AssistantAftermath>;

const TicketRef = z.object({ id: z.string(), projectId: z.string(), key: z.string(), title: z.string() });

/** News of a request that was started from a card. Fixed rules write it, no model. */
export const AssistantReport = z.object({
  kind: z.enum([
    /** An agent waits for the person: a question, a failure, a check that did not pass. */
    'needs_you',
    /** Its work waits for a review. */
    'ready',
    /** The check in the browser found problems. */
    'problems',
    /** The next task could not start. */
    'not_started',
    'push_failed',
    'done',
    /** The talk about a new project goes on in that project's own chat. */
    'moved',
  ]),
  /** The task it is about; null for the whole request. */
  ticket: TicketRef.nullable(),
  runId: z.string().nullable(),
  reason: RunStatus.shape.reason.nullable(),
  /** The question, the hold, or why it failed. */
  detail: z.string().nullable(),
  /** What the check found. */
  findings: z.array(z.string()),
  /** The group whose plan it is about. */
  groupId: z.string().nullable(),
  /** With `done`: how many tasks, whether something was merged, and where it was pushed. */
  tasks: z.number().int(),
  merged: z.boolean(),
  pushedTo: AssistantPushTarget.nullable(),
  /**
   * With `done`, when a deploy was asked for: `ask`: the card asks now; `release`: the work is on
   * another branch than the one that is deployed; `no_target`: the project has no server any more.
   */
  deploy: z.enum(['ask', 'release', 'no_target']).nullable().default(null),
  /** The project the request is about, in a chat about several. */
  projectId: z.string().optional(),
  /** With `moved`. */
  movedTo: z
    .object({ projectId: z.string().optional(), groupId: z.string().optional(), name: z.string() })
    .optional(),
});
export type AssistantReport = z.infer<typeof AssistantReport>;

export const AssistantMessage = z.object({
  id: z.number().int(),
  /** Null: the chat of a group, or the one about all projects. */
  projectId: z.string().nullable(),
  /** The group whose chat it is in. */
  groupId: z.string().nullable(),
  role: z.enum(['person', 'assistant']),
  /** `thinking` and `failed` are an assistant's only. */
  state: z.enum(['thinking', 'answered', 'failed']),
  /** The words; for a failed answer, why there is none. */
  text: z.string(),
  /** The person's files. */
  files: z.array(AssistantFile),
  /** The model that answered. */
  by: z.string().nullable(),
  /** The names of the files it could not look into. */
  unseen: z.array(z.string()),
  /** The files its proposal hands on. */
  given: z.array(AssistantFile),
  proposal: AssistantProposal.nullable(),
  /** Why Emberline left out what the assistant proposed. */
  refused: z.string().nullable(),
  decision: z.enum(['open', 'started', 'dismissed']).nullable(),
  /** Nobody can say yes to the proposal any more: what it is about was deleted. Null once it is decided. */
  gone: z.enum(['project', 'group']).nullable(),
  /** With an open proposal of tasks. */
  aftermath: AssistantAftermath.nullable(),
  /** The same for tasks in several projects, by project id. */
  aftermaths: z.record(z.string(), AssistantAftermath).optional(),
  /** Who starts on each task of an open proposal, in its order; null when no agent can. */
  doneBy: z.array(z.string().nullable()),
  /** The tasks that were made from it, as far as they still exist. */
  tickets: z.array(
    TicketRef.extend({
      status: TicketStatus,
      /** Its newest run's; null before its first one. */
      run: RunStatus.nullable(),
      /** The keys of the unfinished tasks it waits for. */
      waitsFor: z.array(z.string()),
    }),
  ),
  /** What the person said yes to with it, as long as Emberline knows; `open` while it is followed. */
  request: z
    .object({
      open: z.boolean(),
      stopped: z.boolean(),
      merge: z.boolean(),
      /** Its work waits for the person before it is merged, whatever the project does. */
      hold: z.boolean(),
      pushTo: AssistantPushTarget.nullable(),
      deploy: z.boolean(),
    })
    .nullable(),
  /** What was deployed because of the yes to it. */
  deployment: Deployment.nullable(),
  report: AssistantReport.nullable(),
  /** The tasks were made, but one could not start. */
  startError: z.string().nullable(),
  createdAt: z.string(),
});
export type AssistantMessage = z.infer<typeof AssistantMessage>;

/**
 * Whether a message stays when the person goes back to an earlier one: something was started or changed
 * from it, or Emberline tells news in it. All others are talk.
 */
export function staysInChat({
  decision,
  report,
  proposal,
}: Pick<AssistantMessage, 'decision' | 'report' | 'proposal'>): boolean {
  if (decision === 'started' || report !== null) return true;
  switch (proposal?.kind) {
    // A card that failed halfway is still open, and what it did is done.
    case 'settings':
      return proposal.changes.some((change) => change.state === 'done');
    case 'actions':
      return proposal.actions.some((action) => action.state === 'done');
    case 'tasks':
      return proposal.newProject?.created === true;
    case 'group_tasks':
      return proposal.newProjects?.made.some((project) => project.created) === true;
    default:
      return false;
  }
}

export const SendAssistantMessageBody = z
  .object({
    projectId: z.string().min(1).nullable(),
    /** For the chat of a group, where `projectId` is null. */
    groupId: z.string().min(1).nullable().optional(),
    /** May be empty when there are files. */
    text: z.string().trim().max(ASSISTANT_TEXT_MAX),
    files: z
      .array(
        z
          .object({
            file: ProjectMaterialInput,
            /** A small PNG, JPEG or WebP copy of a picture. */
            view: z
              .object({
                mimeType: z.string(),
                dataBase64: z.string().max(Math.ceil((ASSISTANT_VIEW.maxBytes * 4) / 3) + 4),
              })
              .strict()
              .nullable(),
          })
          .strict(),
      )
      .max(ASSISTANT_FILE_LIMITS.maxFiles)
      .optional(),
    /** The browser's, for a schedule that is set up without a press. */
    timeZone: z.string().max(100).optional(),
  })
  .strict()
  .refine((b) => b.text || b.files?.length, 'Write a message or attach a file.')
  .refine((b) => b.projectId === null || !b.groupId, 'A chat is about a project or a group, not both.');
export type SendAssistantMessageBody = z.input<typeof SendAssistantMessageBody>;

/** `tasks`: only these, with the person's words; without it the proposal starts as it is. */
export const StartAssistantProposalBody = z
  .object({
    tasks: z
      .array(
        z
          .object({
            id: z.string(),
            title: z.string().trim().min(1).max(ASSISTANT_TITLE_MAX),
            body: z.string().trim().max(ASSISTANT_BODY_MAX),
          })
          .strict(),
      )
      .min(1)
      .max(ASSISTANT_GROUP_ENTRIES_MAX)
      .optional(),
    /**
     * True: the yes covers merging what passes its checks. False: the person looks at it first, whatever
     * the project does. Without it, the project's own way.
     */
    merge: z.boolean().optional(),
    /** Beyond this request, `merge` becomes the setting of the project or of all of them. */
    mergeFor: AssistantMergeScope.optional(),
    /** For a new project: the name the person gave it instead. */
    projectName: z.string().trim().min(1).max(ASSISTANT_PROJECT_NAME_MAX).optional(),
    /** The yes covers pushing once all of it is merged. */
    push: z.boolean().optional(),
    /** For tasks: ask to deploy once all of it is merged. */
    deploy: z.boolean().optional(),
    /** For tasks in several projects: those to deploy once their work is merged. */
    deployIn: z.array(z.string()).max(ASSISTANT_GROUP_ENTRIES_MAX).optional(),
    /** For a deploy: the commit and the place the person has seen. */
    seen: DeployBody.optional(),
    /** For settings: one entry for each change. */
    changes: z.array(AssistantChangeYes).max(ASSISTANT_GROUP_ENTRIES_MAX).optional(),
    /** The browser's, for quiet hours. */
    timeZone: z.string().max(100).optional(),
  })
  .strict();
export type StartAssistantProposalBody = z.input<typeof StartAssistantProposalBody>;

/**
 * The chosen tasks, each waiting for what it needs among them: one left out hands on what it waited for.
 */
export function chosenAssistantTasks<T extends AssistantTask>(
  tasks: readonly T[],
  chosen: ReadonlySet<string>,
): T[] {
  const needs = new Map<string, Pick<AssistantTask, 'after' | 'waitsFor'>>();
  const out: T[] = [];
  for (const task of tasks) {
    const left = task.after.flatMap((id) => (chosen.has(id) ? [] : (needs.get(id) ?? [])));
    const after = [
      ...new Set([...task.after.filter((id) => chosen.has(id)), ...left.flatMap((other) => other.after)]),
    ];
    const waitsFor = [
      ...new Map(
        [...(task.waitsFor ?? []), ...left.flatMap((other) => other.waitsFor ?? [])].map((x) => [x.id, x]),
      ).values(),
    ];
    needs.set(task.id, { after, waitsFor });
    if (chosen.has(task.id)) out.push({ ...task, after, ...(waitsFor.length > 0 ? { waitsFor } : {}) });
  }
  return out;
}

/** The app of which project on the card did not start; without it, the only one there. */
export const FixAssistantAppBody = z.object({ projectId: z.string().min(1).optional() });
export type FixAssistantAppBody = z.infer<typeof FixAssistantAppBody>;
