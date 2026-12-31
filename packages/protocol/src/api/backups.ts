/** API contracts: backups of Emberline's own database. */
import { z } from 'zod';
import { DeployFolder } from './deploy.js';

/** `before_restore`: taken by a restore; `before_update`: core's snapshot before a new version's migrations; `uploaded`: a person brought it. */
export const BackupKind = z.enum(['manual', 'scheduled', 'before_restore', 'before_update', 'uploaded']);
export type BackupKind = z.infer<typeof BackupKind>;

export const Backup = z.object({
  /** The file's name, which also names the backup in the API. */
  name: z.string(),
  kind: BackupKind,
  createdAt: z.string(),
  sizeBytes: z.number().int().nonnegative(),
});
export type Backup = z.infer<typeof Backup>;

export const MAX_KEPT_BACKUPS = 100;

export const BackupSchedule = z.object({
  every: z.enum(['off', 'day', 'week']),
  /** For `week`: 0 is Sunday. */
  weekday: z.number().int().min(0).max(6),
  /** `HH:MM` in the server's time zone. */
  time: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/),
  /** How many scheduled backups are kept; older ones are deleted. */
  keep: z.number().int().min(1).max(MAX_KEPT_BACKUPS),
});
export type BackupSchedule = z.infer<typeof BackupSchedule>;

export const UpdateBackupScheduleBody = BackupSchedule.partial();
export type UpdateBackupScheduleBody = z.input<typeof UpdateBackupScheduleBody>;

/** Where every backup goes as well: a folder core can reach, or one on a server of the person. */
export const BackupPlace = z.discriminatedUnion('kind', [
  z
    .object({
      kind: z.literal('folder'),
      path: z
        .string()
        .trim()
        .max(500)
        .transform((folder) => folder.replace(/(?<=.)\/+$/, ''))
        .refine(
          (folder) => /^\/[^\p{Cc}]+$/u.test(folder) && !/\/\.{1,2}(?:\/|$)/.test(folder),
          'Write the folder with its full path, such as /backups.',
        ),
    })
    .strict(),
  z.object({ kind: z.literal('server'), serverId: z.string().min(1), folder: DeployFolder }).strict(),
]);
export type BackupPlace = z.infer<typeof BackupPlace>;

export const SetBackupPlaceBody = z
  .object({
    place: BackupPlace.nullable(),
    /** Copy the projects' code and Git history as well. Left out: as it was, and yes for a first place. */
    code: z.boolean().optional(),
  })
  .strict();
export type SetBackupPlaceBody = z.input<typeof SetBackupPlaceBody>;

export const BackupSecondPlace = z.object({
  place: BackupPlace.nullable(),
  /** The servers to choose from. */
  servers: z.array(z.object({ id: z.string(), name: z.string() })),
  copying: z.boolean(),
  /** How many backups Emberline put there and has not deleted. */
  copies: z.number().int().nonnegative(),
  /** The projects' code and Git history go there too. */
  code: z.boolean(),
  /** How many projects have a copy there. */
  codeCopies: z.number().int().nonnegative(),
  /** Names of the projects whose Git history is on this server only: no copy, no connected repository. */
  onlyHere: z.array(z.string()),
  lastAt: z.string().nullable(),
  /** Why the latest copy failed; null once one works. */
  lastError: z.object({ at: z.string(), message: z.string() }).nullable(),
});
export type BackupSecondPlace = z.infer<typeof BackupSecondPlace>;

export const BackupsResponse = z.object({
  /** Newest first. */
  backups: z.array(Backup),
  schedule: BackupSchedule,
  timeZone: z.string(),
  /** When the next scheduled backup is made; null while off. */
  nextAt: z.string().nullable(),
  /** The latest scheduled backup failed; null once one succeeds. */
  lastError: z.object({ at: z.string(), message: z.string() }).nullable(),
  /** The latest restore: when, and when its backup was made. */
  lastRestore: z.object({ at: z.string(), backupCreatedAt: z.string() }).nullable(),
  /** How many backups made by hand are kept. */
  manualKeep: z.number().int(),
  second: BackupSecondPlace,
  /** Tasks an agent or a check still works on; a restore waits until there are none. */
  activeRuns: z.number().int().nonnegative(),
});
export type BackupsResponse = z.infer<typeof BackupsResponse>;

/** The restore is ready and core restarts; `at` shows up as `lastRestore.at` once it is back. */
export const RestoreBackupResponse = z.object({ at: z.string() });
export type RestoreBackupResponse = z.infer<typeof RestoreBackupResponse>;

/** A link that downloads the backup for a few minutes, in the browser that is signed in. */
export const BackupDownloadResponse = z.object({ url: z.string() });
export type BackupDownloadResponse = z.infer<typeof BackupDownloadResponse>;
