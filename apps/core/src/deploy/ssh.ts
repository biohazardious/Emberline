/**
 * Core's own connection to a person's server. The key is opened only in memory here; neither the
 * runner nor an agent ever sees it, the address or the login. Before anything is sent the server
 * must show the key the person trusted.
 */
import type { Readable, Writable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { Client, type ClientChannel, type ServerHostKeyAlgorithm } from 'ssh2';
import type { DeployHostKey } from '@emberline/protocol';
import { blobKeyType, hostKeyAlgorithms, sshWhere } from '../git-gateway/ssh-upstream.js';
import { sshFingerprint } from '../ssh-keys/known-hosts.js';

export interface SshAccess {
  host: string;
  port: number;
  user: string;
  privateKey: string;
  /** The key the person trusted; null before that. */
  hostKey: { keyType: string; key: string } | null;
}

export type SshProblem = 'unknown_host' | 'changed_host' | 'refused' | 'unreachable';

/** Its message is for the person, and holds neither the key nor the server's own words. */
export class SshError extends Error {
  constructor(
    readonly problem: SshProblem,
    message: string,
    readonly hostKey: DeployHostKey | null = null,
  ) {
    super(message);
    this.name = 'SshError';
  }
}

const READY_MS = 20_000;
const OUTPUT_BYTES = 1024 * 1024;

export class ServerConnection {
  private constructor(
    private readonly conn: Client,
    private readonly where: string,
    private readonly state: { closed: boolean },
  ) {}

  static async open(access: SshAccess, signal?: AbortSignal): Promise<ServerConnection> {
    const where = sshWhere(access);
    const conn = new Client();
    const state = { closed: false };
    let hostKeyError: SshError | null = null;
    // Always listened to: an 'error' without a listener would end core.
    conn.on('error', () => undefined);
    conn.on('close', () => (state.closed = true));
    const verify = (blob: Buffer): boolean => {
      const shown = { keyType: blobKeyType(blob), key: blob.toString('base64') };
      const known = access.hostKey;
      if (known && known.keyType === shown.keyType && known.key === shown.key) return true;
      const key = { ...shown, fingerprint: sshFingerprint(shown.key) };
      hostKeyError = known
        ? new SshError(
            'changed_host',
            'The server shows another key than the one you trusted, so Emberline did not sign in.',
            key,
          )
        : new SshError('unknown_host', 'Compare the server’s key first, in Settings under Servers.', key);
      return false;
    };
    const problemOf = (error: Error & { level?: string; code?: string }): SshError => {
      if (hostKeyError) return hostKeyError;
      if (error.level === 'client-authentication')
        return new SshError(
          'refused',
          'The server did not take Emberline’s key. Add the line shown in Settings, under Servers, to its authorized_keys.',
        );
      if (error.level === 'client-timeout')
        return new SshError('unreachable', `${where} did not answer in time.`);
      if (error.level === 'client-dns')
        return new SshError('unreachable', `There is no server named ${access.host}.`);
      if (access.hostKey && /no matching host key/i.test(error.message))
        return new SshError(
          'changed_host',
          'The server shows another key than the one you trusted, so Emberline did not sign in.',
        );
      return new SshError('unreachable', `${where} could not be reached (${String(error.code)}).`);
    };
    const abort = () => conn.destroy();
    signal?.addEventListener('abort', abort, { once: true });
    try {
      await new Promise<void>((resolve, reject) => {
        conn.once('ready', resolve);
        conn.once('error', (error) => reject(problemOf(error)));
        conn.once('close', () =>
          reject(hostKeyError ?? new SshError('unreachable', `${where} closed the connection.`)),
        );
        if (signal?.aborted) return reject(new SshError('unreachable', 'Emberline is stopping.'));
        const serverHostKey = access.hostKey && hostKeyAlgorithms([access.hostKey.keyType]);
        try {
          conn.connect({
            host: access.host,
            port: access.port,
            username: access.user,
            privateKey: access.privateKey,
            hostVerifier: verify,
            readyTimeout: READY_MS,
            keepaliveInterval: 15_000,
            keepaliveCountMax: 3,
            tryKeyboard: false,
            ...(serverHostKey
              ? { algorithms: { serverHostKey: serverHostKey as ServerHostKeyAlgorithm[] } }
              : {}),
          });
        } catch {
          // ssh2 could not read the key: its own words may quote it.
          reject(new SshError('refused', 'Emberline could not read its key for this server.'));
        }
      });
    } catch (error) {
      conn.destroy();
      throw error;
    }
    conn.once('close', () => signal?.removeEventListener('abort', abort));
    return new ServerConnection(conn, where, state);
  }

  get closed(): boolean {
    return this.state.closed;
  }

  close(): void {
    this.conn.end();
  }

  /** Runs one command with this input and reads what it prints, or hands that to `output` as it comes. */
  async run(
    command: string,
    {
      input,
      output,
      timeoutMs = 60_000,
    }: { input?: string | Readable; output?: Writable; timeoutMs?: number } = {},
  ): Promise<{ code: number | null; out: string }> {
    const dropped = () => new SshError('unreachable', `The connection to ${this.where} broke off.`);
    if (this.closed) throw dropped();
    let timer: NodeJS.Timeout | undefined;
    let onClose = () => {};
    const broken = new Promise<never>((_, reject) => {
      onClose = () => reject(dropped());
      this.conn.once('close', onClose);
    });
    // Silence, not length: a large project takes its time.
    const touch = () => {
      clearTimeout(timer);
      timer = setTimeout(() => this.conn.destroy(), timeoutMs);
    };
    const work = async () => {
      touch();
      const channel = await new Promise<ClientChannel>((resolve, reject) =>
        this.conn.exec(command, (error, opened) =>
          error
            ? reject(new SshError('refused', 'The server lets this login run no commands.'))
            : resolve(opened),
        ),
      );
      let code: number | null = null;
      let out = Buffer.alloc(0);
      channel.on('exit', (exit: number | null) => (code = exit));
      channel.on('error', () => undefined);
      channel.on('data', (data: Buffer) => {
        touch();
        if (!output && out.length < OUTPUT_BYTES) out = Buffer.concat([out, data]);
      });
      let lost: unknown = null;
      const written = output
        ? pipeline(channel, output, { end: true }).catch((error: unknown) => {
            lost = error;
            channel.destroy();
          })
        : null;
      // Read, so that the server never waits for it.
      channel.stderr.on('data', touch);
      const done = new Promise<void>((resolve) => channel.once('close', () => resolve()));
      let unsent: unknown = null;
      if (input && typeof input !== 'string') {
        input.on('data', touch);
        // A full disk ends the command early: then its exit code tells of that.
        void pipeline(input, channel).catch((error: unknown) => (unsent = error));
      } else channel.end(input ?? '');
      await done;
      await written;
      if (lost) throw lost as Error;
      if (unsent && !code) throw unsent as Error;
      return { code, out: out.toString('utf8') };
    };
    try {
      return await Promise.race([work(), broken]);
    } finally {
      clearTimeout(timer);
      this.conn.off('close', onClose);
    }
  }
}
