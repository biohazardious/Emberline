/**
 * API contracts: what a run's pull request got back on its Git server, failed checks and review comments, and
 * sending it to the agent (`/api/runs/:id/pr-feedback`).
 */
import { z } from 'zod';
import { ForgeProvider } from './forge.js';

/** Automatic rounds in a row before Emberline stops and leaves the pull request to a person. */
export const PR_FEEDBACK_ROUNDS = 3;

export const PrFeedbackItem = z.object({
  /** Names this version of it: a comment that is edited is a new one. */
  key: z.string(),
  kind: z.enum(['check', 'comment']),
  /** The check's name; null for a comment. */
  title: z.string().nullable(),
  author: z.string().nullable(),
  path: z.string().nullable(),
  line: z.number().int().nullable(),
  /** As the agent gets it; empty for a check without a log, or of another app. */
  text: z.string(),
  url: z.string().nullable(),
});
export type PrFeedbackItem = z.infer<typeof PrFeedbackItem>;

/** Why sending automatically stopped until a person sends or pushes. */
export const PrFeedbackStop = z.object({
  reason: z.enum(['rounds', 'push']),
  message: z.string().nullable(),
});
export type PrFeedbackStop = z.infer<typeof PrFeedbackStop>;

export const PrFeedback = z.object({
  provider: ForgeProvider,
  number: z.number().int(),
  url: z.string(),
  open: z.boolean(),
  /** What the agent has not been sent yet. */
  items: z.array(PrFeedbackItem),
  /** Comments of people without write access: never sent. */
  leftOut: z.number().int(),
  /** Failed checks that a comment may have started, whose log can hold its words: never sent. */
  checksLeftOut: z.number().int(),
  checksPending: z.boolean(),
  /** The account's token may not read the checks. */
  checksUnread: z.boolean(),
  /** There is work here that the pull request does not have. */
  unpushed: z.boolean(),
  /** The project sends feedback by itself. */
  automatic: z.boolean(),
  stopped: PrFeedbackStop.nullable(),
});
export type PrFeedback = z.infer<typeof PrFeedback>;

/** The items a person saw: what arrived since is not sent. */
export const SendPrFeedbackBody = z.object({ keys: z.array(z.string().max(300)).min(1).max(200) }).strict();
export type SendPrFeedbackBody = z.infer<typeof SendPrFeedbackBody>;

/** `/api/projects/:id/pr-feedback` */
export const PrFeedbackSettings = z
  .object({
    /** Send the feedback to the agent without a person's press. */
    automatic: z.boolean(),
    /** Push finished work and open a pull request for it, in place of the merge here. */
    open: z.boolean().default(false),
  })
  .strict();
export type PrFeedbackSettings = z.infer<typeof PrFeedbackSettings>;
export const UpdatePrFeedbackSettingsBody = z
  .object({ automatic: z.boolean(), open: z.boolean() })
  .partial()
  .strict();
