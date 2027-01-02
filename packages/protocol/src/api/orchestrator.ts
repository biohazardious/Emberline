/** API contracts: autonomous factory orchestrator & agent self-task creation (Factory F6). */
import { z } from 'zod';
import { AgentPersona } from './personas.js';
import { PermissionMode } from './projects.js';
import { AgentId, AgentModelId, Run } from './runs.js';
import { TestAccountChoice } from './test-accounts.js';
import { StartTime, Ticket, TicketLabels, TicketPriority, UpdateTicketBody } from './tickets.js';

/**
 * A draft `ref` in its stored form: lowercase letters, digits and hyphens, starting with a letter
 * or digit, at most 40 characters. Anything else is rewritten to fit; undefined when nothing is left.
 */
export function normalizeTicketRef(value: unknown): string | undefined {
  const raw = typeof value === 'number' && Number.isFinite(value) ? String(value) : value;
  if (typeof raw !== 'string') return undefined;
  const ref = raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9-]/g, '-')
    .replace(/^[^a-z0-9]+/, '')
    .slice(0, 40);
  return ref || undefined;
}

/** One malformed `ref` must not cost the PO its whole batch: it is normalized or dropped. */
const DraftRef = z.preprocess(normalizeTicketRef, z.string().optional()).catch(undefined).optional();

/** A single string becomes a list, numbers become strings, other entries are dropped, at most 10 kept. */
const DraftDependsOn = z
  .preprocess((value) => {
    const list = typeof value === 'string' || typeof value === 'number' ? [value] : value;
    if (!Array.isArray(list)) return undefined;
    return list
      .map((entry) => (typeof entry === 'number' && Number.isFinite(entry) ? String(entry) : entry))
      .filter((entry): entry is string => typeof entry === 'string')
      .map((entry) => entry.trim())
      .filter((entry) => entry.length > 0 && entry.length <= 120)
      .slice(0, 10);
  }, z.array(z.string()).optional())
  .catch(undefined)
  .optional();

export const AgentTicketDraft = z.object({
  title: z.string().trim().min(1).max(200),
  body: z.string().max(20_000).default(''),
  persona: AgentPersona.default('coder'),
  priority: TicketPriority.default(2),
  preferredAgent: AgentId.optional(),
  preferredModel: AgentModelId.optional(),
  /** Batch-local handle other drafts can name in `dependsOn`. */
  ref: DraftRef,
  /** Refs of drafts in the batch, or keys of existing tickets of the project. */
  dependsOn: DraftDependsOn,
});
export type AgentTicketDraft = z.infer<typeof AgentTicketDraft>;

export const AgentCreateTicketsPayload = z.object({
  autoDispatch: z.boolean().default(true),
  tickets: z.array(AgentTicketDraft).min(1).max(20),
});
export type AgentCreateTicketsPayload = z.input<typeof AgentCreateTicketsPayload>;

export const FactoryAttachmentInput = z.object({
  name: z.string().trim().min(1).max(200),
  mimeType: z.string().trim().max(150).default('application/octet-stream'),
  /** Base64-encoded file bytes (or data URL). */
  dataBase64: z.string().min(1).max(25_000_000),
  sizeBytes: z.number().int().nonnegative().optional(),
});
export type FactoryAttachmentInput = z.infer<typeof FactoryAttachmentInput>;

/** A new task from the New task box: described by a person, saved or started. */
export const CreateTaskBody = z
  .object({
    /** The first line becomes the title. May be empty when files say what to do. */
    prompt: z
      .string()
      .trim()
      .max(12_000, 'The description can have up to 12,000 characters. Attach longer text as a file.')
      .default(''),
    attachments: z.array(FactoryAttachmentInput).max(10).default([]),
    /** Absent: `coder`, or `product_owner` for a plan. */
    persona: AgentPersona.optional(),
    /** Absent: the persona's own route. */
    agent: AgentId.optional(),
    model: AgentModelId.default('auto'),
    permissionMode: PermissionMode.default('auto'),
    /** For a check of the app in the browser: the test account to sign in with. */
    testAccount: TestAccountChoice.default(null),
    /** For the one task; the tasks of a plan get none. */
    labels: TicketLabels.default([]),
    /** For the one task too. */
    priority: TicketPriority.optional(),
    /** Ids of the tasks that have to be merged first: it then starts by itself after them. */
    dependsOn: z.array(z.string().min(1).max(60)).max(20).default([]),
    /** An agent splits it into several tasks first. */
    plan: z.boolean().default(false),
    /** With `plan`: the planned tasks start by themselves, in order. */
    autoStart: z.boolean().default(true),
    /** False saves it to the Backlog. */
    start: z.boolean().default(true),
    /** Saves it, and starts it by itself at this time. */
    startAt: StartTime.optional(),
  })
  .refine((b) => b.prompt || b.attachments.length > 0, 'Describe the task or attach a file.');
export type CreateTaskBody = z.input<typeof CreateTaskBody>;

/** What a person changes in a saved task; `attachments` are added to the ones it has. */
export const EditTicketBody = UpdateTicketBody.extend({
  attachments: z.array(FactoryAttachmentInput).max(10).default([]),
});
export type EditTicketBody = z.input<typeof EditTicketBody>;

export const CreateTaskResponse = z.object({
  ticket: Ticket,
  /** Null when it was only saved. */
  run: Run.nullable(),
  /** Why it was saved but could not start. */
  startError: z.string().nullable(),
});
export type CreateTaskResponse = z.infer<typeof CreateTaskResponse>;

export const StartCheckQuery = z.object({
  /** A saved task: the agent it was given counts when none is named here. */
  ticketId: z.string().optional(),
  /** Its rules count too: a project may use only local models. */
  projectId: z.string().optional(),
  /** Instead of a project: a plan across this group, in the project that would make it. */
  groupId: z.string().optional(),
  persona: AgentPersona.default('coder'),
  agent: AgentId.optional(),
  model: AgentModelId.default('auto'),
});
export type StartCheckQuery = z.input<typeof StartCheckQuery>;

const StartRoute = z.object({ agent: AgentId, model: AgentModelId });

/** What a task started now would run on, and what keeps it from running at once. */
export const StartCheck = z.object({
  route: StartRoute,
  problem: z
    .discriminatedUnion('kind', [
      z.object({ kind: z.literal('not_installed'), installing: z.boolean(), error: z.string().nullable() }),
      z.object({ kind: z.literal('signed_out') }),
      /** The task waits; `until` is null while the reset time is unknown. */
      z.object({ kind: z.literal('usage_limit'), until: z.string().nullable() }),
      /** The task waits: it would be billed per token, and the month's cost limit is reached. */
      z.object({
        kind: z.literal('cost_limit'),
        until: z.string(),
        /** It is the project's own limit. */
        ofProject: z.boolean().default(false),
      }),
      /** OpenCode, or a project that uses only local models, and no model server is ready for it. */
      z.object({ kind: z.literal('no_local_model'), localOnly: z.boolean() }),
      /** The task waits until the model server answers, or has a free place. */
      z.object({ kind: z.literal('server_away'), reason: z.string() }),
      z.object({ kind: z.literal('server_busy'), name: z.string(), max: z.number().int() }),
      /** A person let the agents finish and nothing new starts. */
      z.object({ kind: z.literal('finishing') }),
      /** The task waits until the server's disk has room again. */
      z.object({ kind: z.literal('disk') }),
      z.object({ kind: z.literal('no_slot'), max: z.number().int(), canRaise: z.boolean() }),
    ])
    .nullable(),
  /** Another agent that could start it now. */
  instead: StartRoute.nullable(),
});
export type StartCheck = z.infer<typeof StartCheck>;
