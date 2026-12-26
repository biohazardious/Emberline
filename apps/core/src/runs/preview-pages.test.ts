import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { appPageUrl, PreviewPageBody } from '@emberline/protocol';
import { PreviewFramingCache } from './preview-framing.js';

/** A real app and the real curl: which address of it a preview opens. */
describe('the address a preview opens', () => {
  let dir: string;
  let server: Server;
  let url: string;
  let asked: string[];
  let answers: Record<string, number | string>;

  beforeEach(async () => {
    dir = mkdtempSync(path.join(os.tmpdir(), 'emberline-pages-'));
    asked = [];
    answers = {};
    server = createServer((request, response) => {
      asked.push(`${request.method} ${request.url}`);
      const answer = answers[request.url!] ?? 404;
      response.statusCode = typeof answer === 'number' ? answer : 200;
      response.end(typeof answer === 'string' ? answer : '');
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/`;
  });
  afterEach(async () => {
    await new Promise((resolve) => server.close(resolve));
    rmSync(dir, { recursive: true, force: true });
  });
  const pages = async (chosen?: string) =>
    (await new PreviewFramingCache().look('main:p', 'k', url, { dir, chosen })).pages;
  const source = (text: string) => writeFileSync(path.join(dir, 'server.js'), text);

  it('is an endpoint that answers when nothing is at the root; only GET ones are asked', async () => {
    source(`app.get('/broken', f); app.get('/health', f); app.get('/roll', f); app.get('/logout', f);
      app.get('/items/:id', f); app.post('/add', f);`);
    Object.assign(answers, { '/broken': 500, '/health': 200, '/roll': 200, '/logout': 200 });
    const found = await pages();
    expect(found?.path).toBe('/roll');
    expect(found?.endpoints).toContainEqual({ method: 'POST', path: '/add' });
    expect(asked.every((line) => line.startsWith('GET '))).toBe(true);
    expect(asked).not.toContain('GET /logout');
    expect(asked).not.toContain('GET /add');
  });

  it('is the root when that answers, with the endpoints beside it', async () => {
    source("app.get('/roll', f);");
    answers['/'] = 200;
    expect(await pages()).toEqual({ path: '/', endpoints: [{ method: 'GET', path: '/roll' }] });
  });

  it('is what the person chose while it answers', async () => {
    source("app.get('/a', f); app.get('/b/:id', f);");
    Object.assign(answers, { '/a': 200, '/b/7': 200 });
    expect((await pages('/b/7'))?.path).toBe('/b/7');
    expect((await pages('/gone'))?.path).toBe('/a');
  });

  it('comes from the OpenAPI document that the app serves', async () => {
    answers['/openapi/v1.json'] = JSON.stringify({ paths: { '/time': { get: {} } } });
    answers['/time'] = 200;
    expect(await pages()).toEqual({ path: '/time', endpoints: [{ method: 'GET', path: '/time' }] });
  });

  it('is unknown when nothing answers', async () => {
    expect(await pages()).toEqual({ path: null, endpoints: [] });
  });

  it('is not looked for in an app of pages', async () => {
    answers['/'] = 200;
    expect(await pages()).toBeUndefined();
    expect(asked).toEqual(['GET /']);
  });
});

describe('an address a person chooses', () => {
  it('stays below the app', () => {
    for (const path of ['//evil.example', 'http://evil.example', 'roll', '/a b', '/\\evil', ''])
      expect(PreviewPageBody.safeParse({ path }).success).toBe(false);
    expect(PreviewPageBody.parse({ path: ' /items/7?full=1 ' }).path).toBe('/items/7?full=1');
    expect(appPageUrl('http://h:4300/', '/roll')).toBe('http://h:4300/roll');
    expect(appPageUrl('http://h:4300/', null)).toBe('http://h:4300/');
  });
});
