/** API contracts: live events (`/api/events` WebSocket). */
import { z } from 'zod';
import { AwayState } from './away.js';
import { Notice } from './notices.js';
import { Run } from './runs.js';
import { SchedulerState } from './scheduler.js';
import { Ticket } from './tickets.js';

/** An agent wrote a factory file core could not use; it is kept as `rejectedAs` for a look. */
export const AgentFileRejected = z.object({
  kind: z.literal('agent_file_rejected'),
  projectId: z.string(),
  /** Workspace-relative path the agent wrote, e.g. `.emberline/roadmap-generated.json`. */
  file: z.string(),
  rejectedAs: z.string(),
  /** Why: the first validation issue, or the JSON syntax error. */
  issue: z.string(),
  at: z.string(),
});
export type AgentFileRejected = z.infer<typeof AgentFileRejected>;

/** An agent asked for a plan or for ideas finished without writing any. */
export const PlanUnwritten = z.object({
  kind: z.literal('plan_unwritten'),
  projectId: z.string(),
  at: z.string(),
});

export const ProjectNotice = z.discriminatedUnion('kind', [AgentFileRejected, PlanUnwritten]);
export type ProjectNotice = z.infer<typeof ProjectNotice>;

/** Core -> browser push channel. */
export const ServerEvent = z.discriminatedUnion('type', [
  /** Its `prompt` is left out (empty): it can be long, and a run is sent at every step of its agent. */
  z.object({ type: z.literal('run'), run: Run }),
  z.object({ type: z.literal('run_removed'), id: z.string() }),
  z.object({ type: z.literal('ticket'), ticket: Ticket }),
  z.object({ type: z.literal('ticket_removed'), id: z.string(), projectId: z.string() }),
  z.object({ type: z.literal('scheduler'), scheduler: SchedulerState }),
  z.object({ type: z.literal('project_notice'), notice: ProjectNotice }),
  /** The notices changed: the whole current list. */
  z.object({ type: z.literal('notices'), notices: z.array(Notice) }),
  /** The absence that Home reports changed. */
  AwayState.extend({ type: z.literal('away') }),
  /** The model catalog changed (a read, a refresh, an id added or removed): fetch `/api/models` again. */
  z.object({ type: z.literal('models') }),
  /** A project was added, changed or deleted: fetch `/api/projects` again. */
  z.object({ type: z.literal('projects') }),
  /** The settings or the agents' sign-ins changed: fetch `/api/factory/settings` again. */
  z.object({ type: z.literal('settings') }),
  /** The assistant's chat about this project or group (neither: about all projects) changed: fetch it again. */
  z.object({
    type: z.literal('assistant'),
    projectId: z.string().nullable(),
    groupId: z.string().nullable().optional(),
  }),
  /** A deploy of this project went on or ended, or its place changed: fetch its deploy state again. */
  z.object({ type: z.literal('deploy'), projectId: z.string() }),
  /** An analysis of this project went on, or its report changed: fetch it again. */
  z.object({ type: z.literal('analysis'), projectId: z.string() }),
]);
export type ServerEvent = z.infer<typeof ServerEvent>;

/** Browser -> core on the same socket: whether this client is looking, and at which run. */
export const ClientPresenceMessage = z.object({
  type: z.literal('presence'),
  visible: z.boolean(),
  runId: z.string().min(1).nullable(),
  /** Whether a person opened the page or did something on it since the last message. */
  active: z.boolean().optional(),
});
export type ClientPresenceMessage = z.infer<typeof ClientPresenceMessage>;
