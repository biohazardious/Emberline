/** API contracts: the files a person gave Emberline (`/api/uploads`), in the assistant's chats and with tasks. */
import { z } from 'zod';

export const Upload = z.object({
  /** Where it is served and deleted; also what tells it from the others. */
  url: z.string(),
  name: z.string(),
  mimeType: z.string(),
  sizeBytes: z.number().int(),
  createdAt: z.string(),
  /** There is a picture of it at `<url>?view`. */
  picture: z.boolean(),
  /** Null: the chat of a group, or the one about all projects. */
  project: z.object({ id: z.string(), name: z.string() }).nullable(),
  /** The group whose chat it came with. */
  group: z.object({ id: z.string(), name: z.string() }).optional(),
  /** `chat`: with a message to the assistant. `task`: a copy that belongs to these tasks, of which there may be none any more. */
  from: z.discriminatedUnion('kind', [
    z.object({ kind: z.literal('chat') }),
    z.object({
      kind: z.literal('task'),
      tickets: z.array(
        z.object({ id: z.string(), projectId: z.string(), key: z.string(), title: z.string() }),
      ),
    }),
  ]),
  /** The keys of the tasks that are not finished and use it. */
  neededBy: z.array(z.string()),
  /** A proposal of the assistant that waits for a yes hands it on. */
  proposed: z.boolean(),
});
export type Upload = z.infer<typeof Upload>;

export const UploadsResponse = z.object({
  /** The newest first. */
  uploads: z.array(Upload),
  /** The assistant is on, so its chats can be opened. */
  chats: z.boolean(),
});
export type UploadsResponse = z.infer<typeof UploadsResponse>;

/** Several uploads at once, each by its `url`. */
export const UploadSelectionBody = z.object({ urls: z.array(z.string().max(500)).min(1).max(5000) });
export type UploadSelectionBody = z.infer<typeof UploadSelectionBody>;

export const UploadDownloadResponse = z.object({
  /** One ZIP file with all of them; works for a few minutes. */
  url: z.string(),
  /** How many of the chosen files do not exist any more, and are not in it. */
  missing: z.number().int(),
});
export type UploadDownloadResponse = z.infer<typeof UploadDownloadResponse>;

export const DeleteUploadsResponse = z.object({
  /** How many are gone now, those included that already were. */
  deleted: z.number().int(),
  /** The names of those that are still there, because deleting them failed. */
  failed: z.array(z.string()),
});
export type DeleteUploadsResponse = z.infer<typeof DeleteUploadsResponse>;
