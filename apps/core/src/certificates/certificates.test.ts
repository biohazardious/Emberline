import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import https from 'node:https';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import tls from 'node:tls';
import type { CertificatesResponse } from '@emberline/protocol';
import { PtydServer } from '@emberline/ptyd/server';
import { afterAll, afterEach, beforeAll, beforeEach, expect, it } from 'vitest';
import { forgeFetch } from '../forge/issues.js';
import { rmTemp } from '../test-rm.js';
import { authHeaders, createTestApp, setupAndLogin, type TestApp } from '../test-utils.js';

let dir: string;
let ca: string;
let leaf: string;
let server: https.Server;
let url: string;
let t: TestApp;
let cookie: string;

const read = (name: string) => readFileSync(path.join(dir, name), 'utf8');
const openssl = (...args: string[]) => execFileSync('openssl', args, { cwd: dir, stdio: 'ignore' });

beforeAll(async () => {
  dir = mkdtempSync(path.join(tmpdir(), 'certificates-'));
  const rsa = ['-newkey', 'rsa:2048', '-nodes'];
  openssl('req', '-x509', ...rsa, '-keyout', 'ca.key', '-out', 'ca.pem', '-subj', '/O=Test/CN=Test CA');
  openssl('req', ...rsa, '-keyout', 'leaf.key', '-out', 'leaf.csr', '-subj', '/CN=git.test');
  writeFileSync(path.join(dir, 'ext'), 'subjectAltName=DNS:localhost\nbasicConstraints=CA:FALSE\n');
  const signed = ['-CA', 'ca.pem', '-CAkey', 'ca.key', '-CAcreateserial', '-extfile', 'ext'];
  openssl('x509', '-req', '-in', 'leaf.csr', ...signed, '-out', 'leaf.pem');
  ca = read('ca.pem');
  leaf = read('leaf.pem');
  server = https.createServer({ key: read('leaf.key'), cert: leaf }, (_req, res) => {
    // A new connection for every request, so each one checks the certificate.
    res.setHeader('connection', 'close');
    res.end('hello');
  });
  await new Promise<void>((resolve) => server.listen(0, resolve));
  url = `https://localhost:${(server.address() as AddressInfo).port}/`;
});
afterAll(async () => {
  await new Promise((resolve) => server.close(resolve));
  rmTemp(dir);
});

beforeEach(async () => {
  t = await createTestApp();
  cookie = await setupAndLogin(t.app);
});
afterEach(() => t.close());

const call = (method: 'GET' | 'POST' | 'DELETE', path = '', payload?: object) =>
  t.app.inject({ method, url: `/api/certificates${path}`, headers: authHeaders(cookie), payload });

it('makes core and what starts in the runner trust a server, until it is removed', async () => {
  const runner = new PtydServer({ socketPath: t.config.ptydSocket });
  await runner.listen();
  try {
    t.ptyd.start();
    await t.ptyd.waitUntilConnected();
    const host = new URL(url).host;
    await expect(forgeFetch(fetch, url)).rejects.toThrow(
      `The certificate of ${host} is not trusted. Add the authority that signed it in Settings, under Certificates.`,
    );

    const added = (await call('POST', '', { pem: ca })).json<CertificatesResponse>();
    expect(added).toMatchObject({
      pending: false,
      certificates: [{ name: 'Test CA', issuer: null, expired: false }],
    });
    expect(await (await forgeFetch(fetch, url)).text()).toBe('hello');
    const get = `fetch(${JSON.stringify(url)}).then((r) => r.text()).then(console.log, () => console.log('refused'))`;
    const inRunner = async () => {
      const run = { file: process.execPath, args: ['-e', get], cwd: dir, inheritEnv: false };
      return (await t.ptyd.get().exec(run)).stdout.trim();
    };
    expect(await inRunner()).toBe('hello');

    // Adding it again changes nothing.
    expect((await call('POST', '', { pem: ca })).json().certificates).toHaveLength(1);

    const removed = await call('DELETE', `/${added.certificates[0]!.id}`);
    expect(removed.json()).toEqual({ certificates: [], pending: false });
    // Not asked with fetch: it resumes the TLS session it has, which checks no certificate again.
    expect(tls.getCACertificates('default').join()).not.toContain(ca.trim());
    expect(await inRunner()).toBe('refused');
  } finally {
    await runner.close();
  }
});

it('gives them to a runner that connects later', async () => {
  expect((await call('POST', '', { pem: ca })).json().pending).toBe(true);
  const runner = new PtydServer({ socketPath: t.config.ptydSocket });
  await runner.listen();
  try {
    t.ptyd.start();
    await t.ptyd.waitUntilConnected();
    expect((await call('GET')).json().pending).toBe(false);
    const env = await t.ptyd.get().exec({ file: '/usr/bin/env', cwd: dir });
    expect(env.stdout).toContain('NODE_EXTRA_CA_CERTS=');
  } finally {
    const { certificates } = (await call('GET')).json<CertificatesResponse>();
    for (const { id } of certificates) await call('DELETE', `/${id}`);
    await runner.close();
  }
});

it('takes no private key, no text without a certificate and no server certificate', async () => {
  const refusal = async (pem: string) => {
    const res = await call('POST', '', { pem });
    expect(res.statusCode).toBe(400);
    return res.json().message as string;
  };
  expect(await refusal(`${ca}\n${read('ca.key')}`)).toContain('private key');
  expect(await refusal('hello')).toBe('There is no certificate in this text.');
  expect(await refusal('-----BEGIN CERTIFICATE-----\nAAAA\n-----END CERTIFICATE-----')).toBe(
    'Emberline cannot read this certificate.',
  );
  expect(await refusal(leaf)).toBe(
    "git.test is a server's certificate. Add the certificate of the authority that signed it: Test CA",
  );
  expect((await call('GET')).json()).toMatchObject({ certificates: [] });
  expect((await call('DELETE', '/abc')).statusCode).toBe(404);
});
