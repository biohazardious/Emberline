import { writeFileSync } from 'node:fs';
import path from 'node:path';
import type { MainPreviewStatus, PreviewPasswordStatus } from '@emberline/protocol';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { getSetting } from '../db/index.js';
import { type AgentHarness, startAgentHarness, wgit } from '../test-agent-harness.js';

const RANGE = { runner: { first: 24_300, last: 24_302 }, docker: { first: 24_310, last: 24_312 } };
const APP = `require('http').createServer((q, r) => r.end('the app')).listen(process.env.PORT)`;

let h: AgentHarness;
let project: { id: string; path: string };

beforeEach(async () => {
  h = await startAgentHarness({ config: { previewPorts: RANGE } });
  h.t.scheduler.dispose();
  project = await h.gitProject('Shop');
  writeFileSync(path.join(project.path, 'app.js'), APP);
  writeFileSync(path.join(project.path, 'package.json'), '{"scripts":{"dev":"node app.js"}}');
  wgit(project.path, 'add', '-A');
  wgit(project.path, 'commit', '-q', '-m', 'App');
});
afterEach(() => h.close());

const password = async (value: string | null) => {
  const res = await h.api('PUT', '/api/preview-password', { password: value });
  expect(res.statusCode, res.body).toBe(200);
  return res.json<PreviewPasswordStatus>();
};
const status = async () =>
  (await h.api('GET', `/api/projects/${project.id}/preview`)).json<MainPreviewStatus>();
const start = async () => {
  const res = await h.api('POST', `/api/projects/${project.id}/preview/start`, { app: true });
  expect(res.statusCode, res.body).toBeLessThan(300);
  await expect.poll(async () => (await status()).status, { timeout: 20_000 }).toBe('running');
  return (await status()).port!;
};
const get = async (port: number) => {
  const res = await fetch(`http://127.0.0.1:${port}/`);
  return { status: res.status, text: await res.text() };
};

it('guards the previews of all projects once a person sets a password', { timeout: 60_000 }, async () => {
  expect((await h.api('GET', '/api/preview-password')).json()).toEqual({
    on: false,
    guarded: false,
    openPorts: [],
  });
  expect((await h.api('PUT', '/api/preview-password', { password: 'short' })).statusCode).toBe(400);
  const before = await start();
  expect(await get(before)).toEqual({ status: 200, text: 'the app' });

  expect(await password('only for friends')).toMatchObject({ on: true, guarded: true });
  // The app that was stopped may take a moment to leave its port, which is guarded right after.
  await expect
    .poll(async () => (await h.api('GET', '/api/preview-password')).json(), { timeout: 20_000 })
    .toEqual({ on: true, guarded: true, openPorts: [] });
  expect(JSON.stringify(h.t.db.$client.prepare('select * from settings').all())).not.toContain('friends');
  expect(getSetting(h.t.db, 'preview_password')).toMatchObject({ salt: expect.any(String) });
  // What ran had no password, so it is gone.
  expect((await status()).status).toBe('stopped');
  const port = await start();
  expect(port).toBeGreaterThanOrEqual(RANGE.runner.first);
  expect(port).toBeLessThanOrEqual(RANGE.runner.last);
  const asked = await get(port);
  expect(asked.status).toBe(401);
  expect(asked.text).not.toContain('the app');
  // The live browser and the checks reach the app itself.
  const { url } = (await h.api('GET', `/api/projects/${project.id}/browser-url?target=main`)).json();
  expect(url).toBe(`http://localhost:${port + 10_000}/`);

  expect(await password(null)).toMatchObject({ on: false });
  expect((await status()).status).toBe('stopped');
  expect(await get(await start())).toEqual({ status: 200, text: 'the app' });
});
