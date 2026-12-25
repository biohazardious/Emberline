/** API contracts: the search over tasks, runs and what was said in them. */
import { z } from 'zod';

export const SearchHit = z.object({
  /** `task` opens the task, the others open the run; `answer` was found in what was said there. */
  kind: z.enum(['task', 'run', 'answer']),
  /** The task's or the run's id. */
  id: z.string(),
  projectId: z.string(),
  /** The task a run works on; absent for a task itself. */
  ticketId: z.string().nullish(),
  title: z.string(),
  /** The words around the match; null when the title itself matched. */
  excerpt: z.string().nullable(),
});
export type SearchHit = z.infer<typeof SearchHit>;

export const SearchResponse = z.object({ hits: z.array(SearchHit) });
export type SearchResponse = z.infer<typeof SearchResponse>;

/** Shorter queries match nearly everything; they are not sent. */
export const SEARCH_MIN_LENGTH = 2;
