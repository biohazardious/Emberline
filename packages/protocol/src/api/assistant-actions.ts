/** API contracts: what the assistant does in Emberline itself after one press, as a person would by hand. */
import { z } from 'zod';

export const ASSISTANT_ACTIONS_MAX = 10;

export const AssistantActionId = z.enum([
  'run_app',
  'run_in_docker',
  'stop_app',
  'start_task',
  'tell_agent',
  'stop_agent',
  'check_again',
  'merge_task',
  'undo_merge',
  'change_task',
  'delete_task',
  'push',
  'pull',
  'analyze',
  'add_schedule',
  'run_schedule',
  'switch_schedule',
  'delete_schedule',
  'back_up',
  'update_agents',
  'clean_docker',
  'delete_project',
  'create_group',
  'add_to_group',
  'leave_group',
  'rename_group',
]);
export type AssistantActionId = z.infer<typeof AssistantActionId>;

/** What cannot be taken back. The card says so, and only Full auto does it without a press. */
export const GRAVE_ACTIONS: ReadonlySet<AssistantActionId> = new Set([
  'delete_task',
  'delete_schedule',
  'delete_project',
]);

/** What Half auto still asks about: also a cleanup of Docker, which removes the data of old containers. */
export const HALF_AUTO_ASKS: ReadonlySet<AssistantActionId> = new Set([...GRAVE_ACTIONS, 'clean_docker']);

export const AssistantAction = z.object({
  id: AssistantActionId,
  state: z.enum(['open', 'done']),
  /** Why it could not be done; the card stays open for another try. */
  error: z.string().nullable(),
  /** Null for what belongs to no project. */
  projectId: z.string().nullable(),
  /** The task it is about, as it was named when it was proposed. */
  task: z
    .object({
      id: z.string(),
      key: z.string(),
      title: z.string(),
      /** The newest run it had then, null without one. Cards from before 0.20.0 do not say. */
      runId: z.string().nullable().optional(),
    })
    .nullable(),
  /** The schedule it is about. */
  schedule: z.object({ id: z.string(), name: z.string() }).nullable(),
  /** The group it is about; without an id, one it makes. */
  group: z.object({ id: z.string().nullable(), name: z.string() }).optional(),
  /** The projects that come into the group or leave it. */
  projects: z.array(z.object({ id: z.string(), name: z.string() })).optional(),
  /**
   * `run_in_docker`: `step`: `files` when an agent writes the Docker files first, `switch` when the preview
   * moves to the container, else `start`; `waits`: that agent's work waits for a review; `again`: it goes
   * on after an agent's work.
   */
  /** `path`: what to open of the app. `text`: what an agent is told. `title`, `status`, `name`, `cron`, `on`.
   * `topics`: what an analysis looks for, with commas between them. */
  fields: z.record(z.string(), z.string()),
});
export type AssistantAction = z.infer<typeof AssistantAction>;
