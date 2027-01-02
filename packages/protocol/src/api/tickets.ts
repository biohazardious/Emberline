/** API contracts: tickets / board. */
import { z } from 'zod';
import { ANSWER_LIMITS } from './answers.js';
import { ForgeProvider } from './forge.js';
import { AgentPersona } from './personas.js';
import { ProjectMaterialInput } from './project-materials.js';
import { PermissionMode } from './projects.js';
import { TestAccountChoice } from './test-accounts.js';

/**
 * Board columns. A ticket with an active run sits in `in_progress` and shows the run's live
 * state (working / needs you / failed); `queued` arrives with the quota scheduler (M5).
 */
export const TicketStatus = z.enum(['backlog', 'ready', 'in_progress', 'review', 'done']);
export type TicketStatus = z.infer<typeof TicketStatus>;

/** 0 = low ... 3 = urgent. */
export const TicketPriority = z.number().int().min(0).max(3);

/** The most labels a ticket keeps, and the longest one. */
export const TICKET_LABELS_MAX = 10;
export const TICKET_LABEL_LENGTH_MAX = 30;

/** Commas separate labels wherever a person types them, so none can hold one. */
export const TicketLabel = z
  .string()
  .transform((label) => label.replace(/\s+/g, ' ').trim())
  .pipe(
    z
      .string()
      .min(1)
      .max(TICKET_LABEL_LENGTH_MAX, `A label can have up to ${TICKET_LABEL_LENGTH_MAX} characters.`)
      .refine((label) => !label.includes(','), 'A label cannot contain a comma.'),
  );

/** Two labels with the same key are one: capitals, accents and the Turkish dotless i make no difference. */
export const labelKey = (label: string): string =>
  label.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/ı/g, 'i');

/** Each label once, the first spelling of it; `known` ones are written as they are there. */
export function uniqueLabels(labels: readonly string[], known: readonly string[] = []): string[] {
  const spelling = new Map<string, string>();
  for (const label of known) if (!spelling.has(labelKey(label))) spelling.set(labelKey(label), label);
  const out = new Map<string, string>();
  for (const label of labels) {
    const key = labelKey(label);
    if (!out.has(key)) out.set(key, spelling.get(key) ?? label);
  }
  return [...out.values()];
}

/** What a person or the assistant gives a ticket, in the order it is shown. */
export const TicketLabels = z
  .array(TicketLabel)
  .transform((labels) => uniqueLabels(labels))
  .pipe(z.array(z.string()).max(TICKET_LABELS_MAX, `A task can have up to ${TICKET_LABELS_MAX} labels.`));

/** Limits of the `ticket_complete` signal (the MCP tool truncates to them before sending). */
export const TicketCompleteBody = z.object({
  summary: z.string().trim().min(1).max(4000),
  handoff: z.string().max(8000).default(''),
  blockers: z.array(z.string().trim().min(1).max(500)).max(10).default([]),
});
export type TicketCompleteBody = z.input<typeof TicketCompleteBody>;

/** The agent's latest completion signal for a ticket; non-empty `blockers` means "needs a person". */
export const TicketCompletion = z.object({
  runId: z.string(),
  summary: z.string(),
  handoff: z.string(),
  blockers: z.array(z.string()),
  at: z.string(),
});
export type TicketCompletion = z.infer<typeof TicketCompletion>;

/** The forge issue a ticket was imported from. */
export const TicketExternal = z.object({
  source: ForgeProvider,
  /** The visible issue number (`#123`; GitLab iid). */
  number: z.number().int(),
  url: z.string(),
  state: z.enum(['open', 'closed']),
  labels: z.array(z.string()),
  /**
   * Label sync imported it from an author not in trustedAuthors: automatic dispatch (Backlog
   * automatic starts, chains) skips it until a person moves or edits the ticket.
   */
  triage: z.boolean().default(false),
  /** Its title or text is another one than the task was made from, and nobody has decided about that. */
  changed: z.boolean().default(false),
});
export type TicketExternal = z.infer<typeof TicketExternal>;

export const TicketOverlapWait = z.object({
  ticketId: z.string(),
  key: z.string(),
  paths: z.array(z.string()),
});
export type TicketOverlapWait = z.infer<typeof TicketOverlapWait>;

export const Ticket = z.object({
  id: z.string(),
  projectId: z.string(),
  /** Human key, e.g. "EMB-12"; stable once assigned. */
  key: z.string(),
  title: z.string(),
  body: z.string(),
  persona: AgentPersona,
  status: TicketStatus,
  priority: TicketPriority,
  /** Given on the board; the labels of its issue are in `external`. */
  labels: z.array(z.string()).default([]),
  /** What its agent may do without asking, when a person chose that; null follows the default. */
  permissionMode: PermissionMode.nullable().default(null),
  /** The test account its agent signs in to the app with. */
  testAccount: TestAccountChoice.default(null),
  /** When it starts by itself, once; null: when a person or the board starts it. */
  startAt: z.string().nullable().default(null),
  /** Sort order inside a column (ascending). */
  position: z.number(),
  /** 0 for tickets people create; agent-created tickets are one deeper than the ticket that spawned them. */
  depth: z.number().int(),
  /** Ids of the tickets this one waits for. */
  dependsOn: z.array(z.string()).default([]),
  /** Dependencies that are not done yet. */
  blockedBy: z
    .array(
      z.object({
        id: z.string(),
        key: z.string(),
        title: z.string(),
        status: TicketStatus,
        /** The project it is in, when that is another one of the group. */
        otherProject: z.object({ id: z.string(), name: z.string() }).optional(),
      }),
    )
    .default([]),
  /** Latest `ticket_complete` signal of an agent run on this ticket. */
  completion: TicketCompletion.nullable().default(null),
  /** The issue this ticket was imported from, if any. */
  external: TicketExternal.nullable().default(null),
  /** The busy ticket whose files overlap this ready ticket's claims; it starts once that one is merged. */
  waitingOn: TicketOverlapWait.nullable().default(null),
  createdAt: z.string(),
  updatedAt: z.string(),
  /** From the board's list: without its description and what its agent wrote at the end. */
  brief: z.literal(true).optional(),
});
export type Ticket = z.infer<typeof Ticket>;

/** The longest ticket body (its description) a ticket keeps. */
export const TICKET_BODY_MAX = 20_000;

/** With its zone, so that it means the same moment everywhere. */
export const StartTime = z.iso.datetime({ offset: true });

export const CreateTicketBody = z.object({
  title: z.string().trim().min(1).max(200),
  body: z.string().max(TICKET_BODY_MAX).default(''),
  persona: AgentPersona.default('coder'),
  priority: TicketPriority.default(1),
  labels: TicketLabels.default([]),
  permissionMode: PermissionMode.optional(),
  testAccount: TestAccountChoice.default(null),
  startAt: StartTime.optional(),
  status: TicketStatus.default('backlog'),
});
export type CreateTicketBody = z.input<typeof CreateTicketBody>;

export const UpdateTicketBody = z
  .object({
    title: z.string().trim().min(1).max(200),
    body: z.string().max(TICKET_BODY_MAX),
    persona: AgentPersona,
    priority: TicketPriority,
    /** All of them: what is missing here is taken away. */
    labels: TicketLabels,
    status: TicketStatus,
    position: z.number().finite(),
    testAccount: TestAccountChoice,
    permissionMode: PermissionMode,
    startAt: StartTime.nullable(),
    /** Ticket ids or keys. */
    dependsOn: z.array(z.string().trim().min(1).max(60)).max(20),
  })
  .partial();
export type UpdateTicketBody = z.input<typeof UpdateTicketBody>;

export const StartTicketBody = z.object({
  /** Without one: the mode the task was saved with, else Autonomous. */
  permissionMode: PermissionMode.optional(),
  persona: AgentPersona.optional(),
  /** Where it lands in In progress; without one, on top. */
  position: z.number().finite().optional(),
});
export type StartTicketBody = z.input<typeof StartTicketBody>;

/** Follow-up prompt typed into the ticket's live run. */
export const TicketPromptBody = z
  .object({
    text: z.string().trim().max(20_000),
    /** Stored in the run's worktree; the message names them. */
    attachments: z.array(ProjectMaterialInput).max(ANSWER_LIMITS.maxFiles).default([]),
  })
  .refine((b) => b.text || b.attachments.length > 0, 'Write a message or attach a file.');
export type TicketPromptBody = z.input<typeof TicketPromptBody>;
