/** API contracts: common. */
import { z } from 'zod';
import { SshKeyMissingProject } from './ssh-keys.js';

/**
 * Every mutating API request must carry this header (CSRF defence, see core auth). Signed in, its
 * value is the per-login key from `SessionIssued.sessionKey`; before that, any non-empty value.
 */
export const CSRF_HEADER = 'x-emberline-csrf';
/** The WebSocket subprotocol core accepts and echoes. */
export const WS_PROTOCOL = 'emberline';
/** A WebSocket carries the per-login key as the extra subprotocol `emberline.key.<key>` (never in its URL). */
export const SESSION_KEY_PROTOCOL_PREFIX = 'emberline.key.';

export const ApiError = z.object({ error: z.string(), message: z.string() });
export type ApiError = z.infer<typeof ApiError>;

export const HealthResponse = z.object({
  status: z.literal('ok'),
  version: z.string(),
  uptimeSeconds: z.number(),
  /**
   * Why the runner cannot be used, when core knows (core itself is fine: `status` stays `ok`).
   * `not_answering`: core has not reached the runner for longer than a restart takes.
   */
  runnerProblem: z.enum(['not_answering']).optional(),
  /** What to tell the person about `runnerProblem`. */
  runnerMessage: z.string().optional(),
});
export type HealthResponse = z.infer<typeof HealthResponse>;

/**
 * Bumped when the REST/WebSocket contract changes incompatibly. The web bundle compares it with
 * core's to ask for a reload after an upgrade instead of failing on changed payloads.
 * 2 (0.5.0): changes and live connections need the per-login key, which older bundles never send.
 */
export const API_VERSION = 2;

/** The Docker engine sidecar (compose service `docker`, on unless `EMBERLINE_DOCKER_ENGINE=0`), as core's last probe saw it. */
export const DockerEngineStatus = z.object({
  /** The engine is switched on (`EMBERLINE_DOCKER_HOST` set, `EMBERLINE_DOCKER_ENGINE` not `0`); false = Docker is off. */
  enabled: z.boolean(),
  /** The first probe has answered; until then the engine's state is unknown ("checking"). */
  checked: z.boolean(),
  /** The engine answered the last probe; runs get `DOCKER_HOST` only then. */
  available: z.boolean(),
  /** The engine's server version, while available. */
  version: z.string().nullable(),
  /** Why an enabled engine is unavailable (CLI output, one line). */
  error: z.string().optional(),
  /**
   * Why the engine is not enabled; absent while it is. `switched_off`: `EMBERLINE_DOCKER_ENGINE=0`.
   * `not_configured`: core has no `EMBERLINE_DOCKER_HOST` (a compose file older than 0.3.5, or dev).
   */
  reason: z.enum(['switched_off', 'not_configured']).optional(),
});
export type DockerEngineStatus = z.infer<typeof DockerEngineStatus>;

/**
 * Where the upgrade notes of this release are (its GitHub release, which carries its CHANGELOG
 * section): what a compose file of this release adds (the `ops` service). Core's `ops_missing`
 * message and the web banner both link here.
 */
export const UPGRADE_NOTES_URL = 'https://github.com/biohazardious/Emberline/releases/tag/v0.7.0';

/** A disk with little room left; `full`: saving and starting fail, or are about to. */
export const DiskStatus = z.object({
  full: z.boolean(),
  freeBytes: z.number(),
  /** So little is left that new tasks wait; they start by themselves once this much is free. */
  startsAtBytes: z.number().nullable(),
});
export type DiskStatus = z.infer<typeof DiskStatus>;

export const SystemStatus = z.object({
  version: z.string(),
  apiVersion: z.number().int(),
  ptyd: z.enum(['connecting', 'connected', 'disconnected']),
  /**
   * True when the connected runner speaks an older ptyd protocol than this core needs
   * (PTYD_MIN_PROTOCOL_VERSION): a security update of the runner image is required, and until then
   * core starts no agent and runs no command in the runner.
   */
  runnerOutdated: z.boolean(),
  /** The runner works but is older than PTYD_PROTOCOL_VERSION: an update brings extras, nothing breaks. */
  runnerUpdateAvailable: z.boolean(),
  /**
   * The connected runner is current but does not say it is secured (`hello` `secured`: its service
   * does not run apart from the agents): core starts no agent and runs no command in it.
   */
  runnerNotSecured: z.boolean(),
  /**
   * The runner's host has no Landlock (`hello` `confines` false): nothing would keep agents from the
   * files of other projects, so core starts none until a person agrees.
   */
  runnerCannotConfine: z.boolean(),
  /** A person agreed to that (`PUT /api/system/unseparated`): agents work all the same. */
  runnerUnseparated: z.boolean(),
  /**
   * `not_answering`: core has not reached the runner for longer than a restart takes (stopped,
   * crashing, or started with a compose `user:`, which stops it). Null otherwise.
   */
  runnerProblem: z.enum(['not_answering']).nullable(),
  /**
   * The compose file has no `ops` service (core's own commands run there), or it has not answered for
   * longer than a restart takes, or cannot be used: core starts nothing anywhere until it answers.
   */
  opsMissing: z.boolean(),
  /**
   * Projects whose repository is an ssh address and whose chosen SSH key (the shared one, or the
   * project's own) does not exist: their remote operations fail until a key is created.
   */
  sshKeyMissing: z.array(SshKeyMissingProject),
  docker: DockerEngineStatus,
  /** The disk Emberline keeps its data and projects on, while it has too little room; null otherwise. */
  disk: DiskStatus.nullable(),
});
export type SystemStatus = z.infer<typeof SystemStatus>;

/**
 * A branch name that git accepts and that can never be read as an option (S19): no leading `-`,
 * no `..`, `//`, `@{`, trailing `/` or `.lock` (see git-check-ref-format).
 */
export const GitBranchName = z
  .string()
  .trim()
  .min(1)
  .max(200)
  .regex(/^[A-Za-z0-9._/-]+$/, 'branch names may contain letters, digits, ".", "_", "/" and "-"')
  .refine(
    (name) =>
      !name.startsWith('-') &&
      !name.startsWith('/') &&
      !name.startsWith('.') &&
      !name.endsWith('/') &&
      !name.endsWith('.') &&
      !name.endsWith('.lock') &&
      !name.includes('..') &&
      !name.includes('//') &&
      !name.includes('/.'),
    'not a valid git branch name',
  );

/** `PUT /api/system/unseparated`: agents may work where nothing keeps them inside their project. */
export const UnseparatedAgreement = z.object({ agreed: z.boolean() });
export type UnseparatedAgreement = z.infer<typeof UnseparatedAgreement>;
