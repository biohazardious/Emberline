/** API contracts: a project's committed files on the person's own server (`/api/deploy`). */
import { z } from 'zod';

export const DEPLOY_COMMAND_MAX = 2_000;
export const DEPLOY_SERVERS_MAX = 50;
export const DEPLOY_PLACES_MAX = 10;
export const DEPLOY_PLACE_NAME_MAX = 80;

/**
 * An absolute folder, or one in the login's home (`~/…`). Only characters that no shell reads as
 * its own; `..` could leave the folder.
 */
const FOLDER = /^~?(?:\/[\p{L}\p{N}._@+ -]+)+$/u;
export const DeployFolder = z
  .string()
  .trim()
  .transform((folder) => folder.replace(/\/+$/, ''))
  .refine(
    (folder) => folder.length <= 500 && FOLDER.test(folder) && !/\/\.{1,2}(?:\/|$)/.test(folder),
    'Write the folder with its full path, such as /srv/shop or ~/shop.',
  );

const Address = z
  .string()
  .trim()
  .max(500)
  .refine((address) => {
    if (/[\s\p{Cc}]/u.test(address)) return false;
    const url = URL.parse(address);
    return (url?.protocol === 'http:' || url?.protocol === 'https:') && !url.username && !url.password;
  }, 'Write an address that begins with http:// or https://.');

export const DeployHostKey = z.object({
  keyType: z.string().max(64),
  key: z.string().max(4_096),
  fingerprint: z.string(),
});
export type DeployHostKey = z.infer<typeof DeployHostKey>;

/** A server a person added. The private half of its key never leaves core. */
export const DeployServer = z.object({
  id: z.string(),
  name: z.string(),
  host: z.string(),
  port: z.number().int(),
  user: z.string(),
  /** The line for the server's `~/.ssh/authorized_keys`. */
  publicKey: z.string(),
  /** The key the person trusted the server by; null before that, when nothing is sent to it. */
  hostKey: DeployHostKey.pick({ fingerprint: true }).nullable(),
  /** The projects that are deployed there. */
  projects: z.array(z.string()),
});
export type DeployServer = z.infer<typeof DeployServer>;

const serverFields = {
  name: z.string().trim().min(1).max(80),
  host: z
    .string()
    .trim()
    .min(1)
    .max(253)
    .regex(/^[A-Za-z0-9][A-Za-z0-9._-]*$/, 'Write a name or an IPv4 address, such as 192.168.1.20.'),
  port: z.number().int().min(1).max(65_535),
  user: z
    .string()
    .trim()
    .min(1)
    .max(64)
    .regex(/^[A-Za-z0-9._][A-Za-z0-9._-]*$/, 'Write the name you sign in to the server with.'),
};
export const CreateDeployServerBody = z
  .object({ ...serverFields, port: serverFields.port.default(22) })
  .strict();
export type CreateDeployServerBody = z.input<typeof CreateDeployServerBody>;
export const UpdateDeployServerBody = z.object(serverFields).partial().strict();
export type UpdateDeployServerBody = z.input<typeof UpdateDeployServerBody>;

/** What a look at the server found; nothing on it is changed. */
export const DeployServerCheck = z.object({
  state: z.enum([
    'ready',
    /** Nobody has said yet that this is the right server. */
    'unknown_host',
    /** Another key than the trusted one: a new installation, or another machine in its place. */
    'changed_host',
    /** It does not take Emberline's key. */
    'refused',
    'unreachable',
    /** Signed in, but programs that a deploy needs are not there. */
    'missing_tools',
  ]),
  /** The key it shows, for the person to compare. */
  hostKey: DeployHostKey.nullable(),
  /** What went wrong, or the missing programs. */
  detail: z.string().nullable(),
  /** `docker compose` works there for this login. */
  compose: z.boolean(),
});
export type DeployServerCheck = z.infer<typeof DeployServerCheck>;

export const TrustDeployServerBody = DeployHostKey.pick({ keyType: true, key: true }).strict();
export type TrustDeployServerBody = z.infer<typeof TrustDeployServerBody>;

/** A server and folder a project runs in, and how it starts there. */
export const DeployTarget = z
  .object({
    serverId: z.string(),
    folder: DeployFolder,
    /** Runs in the folder after the files are in place; empty: the files are all. */
    command: z.string().trim().max(DEPLOY_COMMAND_MAX),
    /** Must answer afterwards, asked from the server itself. */
    checkUrl: Address.nullable(),
  })
  .strict();
export type DeployTarget = z.infer<typeof DeployTarget>;
/** One of the places of a project, such as Test and Live. No two of them share a name or a folder. */
export const DeployPlace = DeployTarget.extend({
  id: z.string(),
  name: z.string().trim().min(1).max(DEPLOY_PLACE_NAME_MAX),
  /** After a merge, the newest version goes there without a person's yes, once its checks passed. */
  auto: z.boolean().default(false),
});
export type DeployPlace = z.infer<typeof DeployPlace>;
/** `id` null: a new place. `place` null: that one is forgotten; what runs there goes on. */
export const SetDeployPlaceBody = z
  .object({ id: z.string().nullable(), place: DeployPlace.omit({ id: true }).nullable() })
  .strict();
export type SetDeployPlaceBody = z.input<typeof SetDeployPlaceBody>;

export const Deployment = z.object({
  id: z.number().int(),
  projectId: z.string(),
  serverName: z.string(),
  /** What the project calls that server and folder now; null when it is none of its places any more. */
  place: z.string().nullable(),
  commit: z.string(),
  subject: z.string(),
  /** `sending`: nothing has changed on the server yet. */
  state: z.enum(['sending', 'running', 'live', 'failed']),
  /** What it is doing while it runs. */
  phase: z.enum(['files', 'command', 'check', 'back']).nullable(),
  /** After a failure: what runs on the server now. */
  left: z.enum(['untouched', 'restored', 'broken', 'first', 'unknown']).nullable(),
  error: z.string().nullable(),
  /** Files that were not sent, because the commit holds only a reference to them (Git LFS, submodules). */
  missing: z.array(z.string()),
  hasLog: z.boolean(),
  createdAt: z.string(),
  finishedAt: z.string().nullable(),
});
export type Deployment = z.infer<typeof Deployment>;

/** Why the newest version does not go to a place by itself. */
export const DeployWait = z.enum([
  /** The build or the tests of the newest version did not pass. */
  'checks_failed',
  /** Nothing has built and tested it since the last merge. */
  'unchecked',
  /** The last deploy there failed: a person goes first again. */
  'failed',
  /** Git holds only a reference to some of its files. */
  'missing',
]);
export type DeployWait = z.infer<typeof DeployWait>;

/** One task, or one commit of no task. */
export const DeployChange = z.object({
  commit: z.string(),
  /** The task's key. */
  key: z.string().nullable(),
  title: z.string(),
});
export type DeployChange = z.infer<typeof DeployChange>;

/** GET /api/projects/:id/deploy/changes?from=&to= : what differs between two versions, newest first. */
export const DeployChanges = z.object({
  added: z.array(DeployChange),
  /** What `from` has and `to` has not. */
  removed: z.array(DeployChange),
  /** There are more commits than were read. */
  more: z.boolean(),
});
export type DeployChanges = z.infer<typeof DeployChanges>;

export const DeployView = z.object({
  servers: z.array(DeployServer.pick({ id: true, name: true })),
  places: z.array(
    DeployPlace.extend({
      /** The last one that went well there. */
      live: Deployment.nullable(),
      /** Newest first. */
      deployments: z.array(Deployment),
      /** Null also where nothing has to go there, or not by itself. */
      waits: DeployWait.nullable(),
    }),
  ),
  /** What the project's files suggest as the command. */
  suggestedCommand: z.string(),
  branch: z.string(),
  /** The newest commit of that branch; null when there is none. */
  next: Deployment.pick({ commit: true, subject: true, missing: true }).nullable(),
  /** Those at places the project does not have any more, newest first. */
  elsewhere: z.array(Deployment),
});
export type DeployView = z.infer<typeof DeployView>;

/** The person's yes to exactly this: the commit, and the place and command they saw. */
export const DeployBody = z
  .object({
    commit: z.string().regex(/^[0-9a-f]{40,64}$/),
    serverId: z.string(),
    folder: z.string(),
    /** Left out where no command was shown. */
    command: z.string().optional(),
  })
  .strict();
export type DeployBody = z.infer<typeof DeployBody>;

export const DeploymentLog = z.object({ text: z.string() });
export type DeploymentLog = z.infer<typeof DeploymentLog>;
