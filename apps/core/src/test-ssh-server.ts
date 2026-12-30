/**
 * Test-only server to deploy to: ssh2's own server on 127.0.0.1, whose commands really run, in a
 * home folder of its own. It takes the public keys that `authorize` names.
 */
import { spawn } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import ssh2 from 'ssh2';
import { ed25519KeyPair } from './ssh-keys/store.js';
import { rmTemp } from './test-rm.js';

export interface TestSshServer {
  port: number;
  home: string;
  /** Every command it was asked to run. */
  commands: string[];
  authorize: (publicKey: string) => void;
  /** Another machine in its place. */
  changeHostKey: () => Promise<void>;
  /** Cuts every connection; what runs apart from them goes on. */
  drop: () => void;
  /** Cuts the connection right after the next command like this one began. */
  dropOn: RegExp | null;
  close: () => Promise<void>;
}

export async function startSshServer(): Promise<TestSshServer> {
  const home = mkdtempSync(path.join(tmpdir(), 'deploy-home-'));
  const commands: string[] = [];
  const allowed = new Set<string>();
  const state = { dropOn: null as RegExp | null };
  const clients = new Set<ssh2.Connection>();
  let server: ssh2.Server;
  let port = 0;

  const listen = async () => {
    server = new ssh2.Server({ hostKeys: [ed25519KeyPair('host').privateKey] }, (client) => {
      clients.add(client);
      client.on('error', () => undefined);
      client.on('close', () => clients.delete(client));
      client.on('authentication', (ctx) => {
        if (ctx.method !== 'publickey' || !allowed.has(ctx.key.data.toString('base64')))
          return ctx.reject(['publickey']);
        const parsed = ssh2.utils.parseKey(`${ctx.key.algo} ${ctx.key.data.toString('base64')}`);
        if (ctx.signature && !(parsed as ssh2.ParsedKey).verify(ctx.blob!, ctx.signature, ctx.hashAlgo))
          return ctx.reject();
        ctx.accept();
      });
      client.on('session', (accept) =>
        accept().on('exec', (acceptExec, _reject, { command }) => {
          commands.push(command);
          const channel = acceptExec();
          const cut = state.dropOn?.test(command.trimEnd()) ?? false;
          const child = spawn('/bin/sh', ['-c', command], {
            env: { PATH: process.env.PATH, HOME: home },
            cwd: home,
          });
          if (cut) {
            state.dropOn = null;
            child.on('close', () => client.end());
            return void child.stdin.end();
          }
          channel.on('error', () => undefined);
          child.stdin.on('error', () => undefined);
          channel.pipe(child.stdin);
          child.stdout.pipe(channel, { end: false });
          child.stderr.pipe(channel.stderr, { end: false });
          child.on('close', (code) => {
            channel.exit(code ?? 1);
            channel.end();
          });
        }),
      );
    });
    await new Promise<void>((resolve) => server.listen(port, '127.0.0.1', resolve));
    port = (server.address() as { port: number }).port;
  };
  const drop = () => {
    for (const client of clients) client.end();
  };
  const down = () => {
    drop();
    return new Promise<void>((resolve) => server.close(() => resolve()));
  };
  await listen();
  return {
    get port() {
      return port;
    },
    home,
    commands,
    get dropOn() {
      return state.dropOn;
    },
    set dropOn(pattern) {
      state.dropOn = pattern;
    },
    authorize: (publicKey) => void allowed.add(publicKey.split(' ')[1]!),
    async changeHostKey() {
      await down();
      await listen();
    },
    drop,
    async close() {
      await down();
      rmTemp(home);
    },
  };
}
