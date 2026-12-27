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
  /** What its agent may do without asking, when a person chose that; null follows the default. */
  permissionMode: PermissionMode.nullable().default(null),
  /** The test account its agent signs in to the app with. */
  testAccount: TestAccountChoice.default(null),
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
});
export type Ticket = z.infer<typeof Ticket>;

/** The longest ticket body (its description) a ticket keeps. */
export const TICKET_BODY_MAX = 20_000;

export const CreateTicketBody = z.object({
  title: z.string().trim().min(1).max(200),
  body: z.string().max(TICKET_BODY_MAX).default(''),
  persona: AgentPersona.default('coder'),
  priority: TicketPriority.default(1),
  permissionMode: PermissionMode.optional(),
  testAccount: TestAccountChoice.default(null),
  status: TicketStatus.default('backlog'),
});
export type CreateTicketBody = z.input<typeof CreateTicketBody>;

export const UpdateTicketBody = z
  .object({
    title: z.string().trim().min(1).max(200),
    body: z.string().max(TICKET_BODY_MAX),
    persona: AgentPersona,
    priority: TicketPriority,
    status: TicketStatus,
    position: z.number().finite(),
    testAccount: TestAccountChoice,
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
export const TicketPromptBody = z.object({
  text: z.string().trim().min(1).max(20_000),
  /** Stored in the run's worktree; the message names them. */
  attachments: z.array(ProjectMaterialInput).max(ANSWER_LIMITS.maxFiles).default([]),
});
export type TicketPromptBody = z.input<typeof TicketPromptBody>;
