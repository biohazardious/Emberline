/** The servers a person deploys to. Emberline makes a key for each; its private half stays in core. */
import { randomUUID } from 'node:crypto';
import {
  CreateDeployServerBody,
  DEPLOY_SERVERS_MAX,
  type DeployServer,
  type DeployServerCheck,
  TrustDeployServerBody,
  UpdateDeployServerBody,
} from '@emberline/protocol';
import { asc, eq } from 'drizzle-orm';
import type { Db } from '../db/index.js';
import { deployServers } from '../db/schema.js';
import { badRequest, conflict, notFound } from '../errors.js';
import { blobKeyType } from '../git-gateway/ssh-upstream.js';
import { sshFingerprint } from '../ssh-keys/known-hosts.js';
import { ed25519KeyPair } from '../ssh-keys/store.js';
import { checkCommand } from './script.js';
import { ServerConnection, type SshAccess, SshError } from './ssh.js';

export type ServerRow = typeof deployServers.$inferSelect;

export const shownServer = (row: ServerRow, projects: string[]): DeployServer => ({
  id: row.id,
  name: row.name,
  host: row.host,
  port: row.port,
  user: row.user,
  publicKey: row.publicKey,
  hostKey: row.hostKey === null ? null : { fingerprint: sshFingerprint(row.hostKey) },
  projects,
});

export const accessOf = (row: ServerRow): SshAccess => ({
  host: row.host,
  port: row.port,
  user: row.user,
  privateKey: row.privateKey,
  hostKey: row.hostKey && row.hostKeyType ? { keyType: row.hostKeyType, key: row.hostKey } : null,
});

export const serverRows = (db: Db): ServerRow[] =>
  db.select().from(deployServers).orderBy(asc(deployServers.createdAt), asc(deployServers.id)).all();

export function serverRow(db: Db, id: string): ServerRow {
  const row = db.select().from(deployServers).where(eq(deployServers.id, id)).get();
  if (!row) throw notFound('no such server');
  return row;
}

/** The comment tells the owner of the server which line this is. */
const newKey = () => ed25519KeyPair('emberline-deploy');

/** Two servers of one name could not be told apart on a card. */
function refuseTakenName(db: Db, name: string, exceptId?: string): void {
  if (serverRows(db).some((r) => r.id !== exceptId && r.name.toLowerCase() === name.toLowerCase()))
    throw conflict('There is a server with this name already.', 'deploy_server_name');
}

export function createServer(db: Db, input: unknown): ServerRow {
  const body = CreateDeployServerBody.parse(input);
  refuseTakenName(db, body.name);
  if (serverRows(db).length >= DEPLOY_SERVERS_MAX)
    throw conflict(`There can be up to ${DEPLOY_SERVERS_MAX} servers.`, 'deploy_servers_max');
  return db
    .insert(deployServers)
    .values({ id: randomUUID(), ...body, ...newKey(), createdAt: new Date() })
    .returning()
    .get();
}

const change = (db: Db, id: string, patch: Partial<ServerRow>): ServerRow =>
  db.update(deployServers).set(patch).where(eq(deployServers.id, id)).returning().get();

export function updateServer(db: Db, id: string, input: unknown): ServerRow {
  const body = UpdateDeployServerBody.parse(input);
  const before = serverRow(db, id);
  if (body.name !== undefined) refuseTakenName(db, body.name, id);
  const next = { ...before, ...body };
  // Another address may be another machine, which the person has not trusted.
  const moved = next.host !== before.host || next.port !== before.port;
  return change(db, id, { ...body, ...(moved ? { hostKey: null, hostKeyType: null } : {}) });
}

export function renewKey(db: Db, id: string): ServerRow {
  serverRow(db, id);
  return change(db, id, newKey());
}

export function deleteServer(db: Db, id: string): void {
  serverRow(db, id);
  db.delete(deployServers).where(eq(deployServers.id, id)).run();
}

/** The person compared this key and says that it is the server's. */
export function trustServer(db: Db, id: string, input: unknown): ServerRow {
  const { keyType, key } = TrustDeployServerBody.parse(input);
  serverRow(db, id);
  const blob = Buffer.from(key, 'base64');
  if (blob.toString('base64') !== key || !keyType || blobKeyType(blob) !== keyType)
    throw badRequest('the host key is not valid');
  return change(db, id, { hostKeyType: keyType, hostKey: key });
}

/** Signs in and looks for what a deploy needs. */
export async function checkServer(db: Db, id: string): Promise<DeployServerCheck> {
  const row = serverRow(db, id);
  const found = (state: DeployServerCheck['state'], more: Partial<DeployServerCheck> = {}) => ({
    state,
    hostKey: null,
    detail: null,
    compose: false,
    ...more,
  });
  let connection: ServerConnection | null = null;
  try {
    connection = await ServerConnection.open(accessOf(row));
    const { out } = await connection.run(checkCommand(), { timeoutMs: 30_000 });
    const [, said] = /^emberline:check$([^]*)^emberline:end$/m.exec(out) ?? [];
    if (said === undefined)
      return found('refused', { detail: 'The server lets this login run no commands.' });
    const missing = [...said.matchAll(/^missing ([\w ]+)$/gm)].map(([, name]) => name);
    const compose = /^compose$/m.test(said);
    return missing.length > 0
      ? found('missing_tools', { detail: missing.join(', '), compose })
      : found('ready', { compose });
  } catch (error) {
    if (!(error instanceof SshError)) throw error;
    return found(error.problem, { hostKey: error.hostKey, detail: error.message });
  } finally {
    connection?.close();
  }
}
