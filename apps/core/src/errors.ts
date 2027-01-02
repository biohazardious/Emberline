import { MATERIALS_ERROR_CODE, UPGRADE_NOTES_URL } from '@emberline/protocol';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { DISK_FULL, isDiskFull } from './disk.js';

/**
 * Errors thrown from route handlers; rendered as `{ error, message }` with the given status, plus
 * any `details` fields.
 */
export class HttpError extends Error {
  constructor(
    readonly statusCode: number,
    readonly code: string,
    message: string,
    readonly details?: Record<string, unknown>,
  ) {
    super(message);
    this.name = 'HttpError';
  }
}

export const badRequest = (message: string) => new HttpError(400, 'bad_request', message);
export const notFound = (message: string) => new HttpError(404, 'not_found', message);
export const conflict = (message: string, code = 'conflict') => new HttpError(409, code, message);
export const unavailable = (code: string, message: string) => new HttpError(503, code, message);
/** What a request about a project that was deleted meanwhile is told, where a person reads it. */
export const PROJECT_GONE = 'This project does not exist any more.';
export const BEING_DELETED = 'This project is being deleted.';
/** Deleted, moved or not mounted outside Emberline. */
export const PROJECT_FOLDER_MISSING =
  'The folder of this project is not on the server. The project settings, under Repository, say how to get it back.';
/**
 * The bridges' refusal: the runner or ops cannot run commands now (`ops_missing`, `ptyd_unavailable`,
 * `runner_outdated`, `runner_not_secured`, `runner_not_separated`). Never a command's own failure: callers that tolerate a
 * failed command pass this on.
 */
export const isCommandsUnavailable = (error: unknown): error is HttpError =>
  error instanceof HttpError && error.statusCode === 503;
/** What a request says when the runner cannot run its command. */
export const RUNNER_NOT_REACHABLE = 'the runner (ptyd) is not reachable';

/**
 * A runner image older than this core (ptyd protocol below PTYD_MIN_PROTOCOL_VERSION): until it is
 * updated, core starts no agent and runs no command in it (see PtydBridge).
 */
export const RUNNER_SECURITY_UPDATE =
  'Security update required: update the runner image. This Emberline needs the runner image of the same release, and until it is updated it starts no agent and runs no command in the runner. From source, run `make up`; with the published images, `docker compose pull && docker compose up -d`.';
export const runnerOutdated = () => unavailable('runner_outdated', RUNNER_SECURITY_UPDATE);

/**
 * A current runner whose `hello` says it is not secured (ptyd runs as the agents' own user, or cannot
 * start what it runs as them): agents could reach its socket, so core starts nothing in it.
 */
export const RUNNER_NOT_SECURED =
  "Runner not secured: the runner's service does not run apart from the coding agents, so an agent could reach it, and Emberline starts no agent and runs no command in the runner. Restart the runner (`make up`, or `docker compose up -d`) and see why in its log (`docker compose logs runner`).";
export const runnerNotSecured = () => unavailable('runner_not_secured', RUNNER_NOT_SECURED);

/** The runner's host cannot keep agents apart (no Landlock), and nobody agreed to go on without. */
export const RUNNER_NOT_SEPARATED =
  'This server cannot keep the agents of different projects apart, so Emberline starts none and runs no command in the runner until you allow it. The message at the top of the page says why, and has the button.';
export const runnerNotSeparated = () => unavailable('runner_not_separated', RUNNER_NOT_SEPARATED);

/**
 * Core has not reached the runner for longer than a restart takes (PtydBridge.startProblem): true for
 * a stopped or crashing runner, and for one started as another user (`user:` in the compose file),
 * which stops at once because its service cannot listen; its log says to remove `user:`.
 */
export const RUNNER_NOT_ANSWERING =
  'The runner has not answered for a while. See why with `docker compose logs runner`. A runner started as another user (`user:` in the compose file) stops at once, and its log says so: remove `user:` and start it again.';

/**
 * Core's own commands run in the `ops` container (a ptyd in ops mode), and the compose file has no such
 * service, or it does not answer as one: core starts nothing anywhere until it does (see PtydBridge).
 */
export const OPS_MISSING = `Update the compose file: the \`ops\` service is missing. Emberline runs its own commands (git, merges, the Docker CLI) in it, and until it answers Emberline starts no agent and runs no command. See the upgrade notes: ${UPGRADE_NOTES_URL}`;
export const opsMissing = () => unavailable('ops_missing', OPS_MISSING);

/** Sentences of our own (`custom`) as they are; what a malformed request lacks, with the field's name. */
export function zodMessage(error: z.ZodError): string {
  return error.issues.every((issue) => issue.code === 'custom')
    ? [...new Set(error.issues.map((issue) => issue.message))].join(' ')
    : z.prettifyError(error);
}

export function installErrorHandler(app: FastifyInstance, onDiskFull?: () => void): void {
  app.setErrorHandler((error, request, reply) => {
    if (error instanceof z.ZodError) {
      // Reference files and links get a plain sentence and the code the wizard shows next to the area.
      const first = error.issues[0];
      if (first && error.issues.every((i) => i.path[0] === 'materials' || i.path[0] === 'referenceUrls')) {
        return reply.code(400).send({
          error: MATERIALS_ERROR_CODE,
          field: first.path[0] === 'referenceUrls' ? 'links' : 'files',
          message: first.message,
        });
      }
      return reply.code(400).send({ error: 'bad_request', message: zodMessage(error) });
    }
    // Whatever failed first, such as a git command, this is what a person can do something about.
    if (isDiskFull(error)) {
      request.log.error(error);
      onDiskFull?.();
      return reply.code(507).send({ error: 'disk_full', message: DISK_FULL });
    }
    if (error instanceof HttpError) {
      return reply
        .code(error.statusCode)
        .send({ ...error.details, error: error.code, message: error.message });
    }
    const status = (error as { statusCode?: number }).statusCode;
    if (status && status < 500) {
      return reply.code(status).send({ error: 'bad_request', message: (error as Error).message });
    }
    request.log.error(error);
    return reply.code(500).send({ error: 'internal', message: 'internal server error' });
  });
}
