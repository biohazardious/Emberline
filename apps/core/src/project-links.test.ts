import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import path from 'node:path';
import type { Project } from '@emberline/protocol';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { persistTaskAttachments } from './factory/orchestration.js';
import { readProjectText, writeProjectText } from './factory/project-text.js';
import { authHeaders, createTestApp, setupAndLogin, type TestApp } from './test-utils.js';

/** An agent owns the project folder: a link it leaves there must not lead core anywhere else. */
let t: TestApp;
let cookie: string;
let project: Project;
let secret: string;

const api = (method: 'GET' | 'PUT' | 'POST', url: string, payload?: object) =>
  t.app.inject({ method, url, payload, headers: authHeaders(cookie) });
const inProject = (rel: string) => path.join(project.path, rel);
const link = (rel: string, target = secret) => {
  rmSync(inProject(rel), { force: true, recursive: true });
  mkdirSync(path.dirname(inProject(rel)), { recursive: true });
  symlinkSync(target, inProject(rel));
};

beforeEach(async () => {
  t = await createTestApp();
  cookie = await setupAndLogin(t.app);
  project = (await api('POST', '/api/projects', { name: 'Links' })).json().project;
  secret = path.join(t.dir, 'secret.txt');
  writeFileSync(secret, 'SECRET');
});
afterEach(() => t.close());

it('neither shows nor overwrites what PROJECT.md links to', async () => {
  link('PROJECT.md');
  const read = await api('GET', `/api/projects/${project.id}/blueprint`);
  expect(read.json()).toMatchObject({ exists: false, content: '' });
  const written = await api('PUT', `/api/projects/${project.id}/blueprint`, { content: '# Mine' });
  expect([written.statusCode, written.json().error]).toEqual([409, 'unsafe_path']);
  expect(readFileSync(secret, 'utf8')).toBe('SECRET');
});

it('does not write through a CLAUDE.md link that leads nowhere yet', async () => {
  const target = path.join(t.dir, 'not-there.txt');
  link('CLAUDE.md', target);
  const written = await api('PUT', `/api/projects/${project.id}/blueprint`, { content: '# Mine' });
  expect(written.statusCode).toBe(200);
  expect(existsSync(target)).toBe(false);
  expect(readFileSync(inProject('PROJECT.md'), 'utf8')).toBe('# Mine');
});

it('keeps the plan out of a linked .emberline folder', async () => {
  const outside = path.join(t.dir, 'outside');
  mkdirSync(outside);
  writeFileSync(path.join(outside, 'roadmap.json'), 'not a plan');
  link('.emberline', outside);
  const res = await api('POST', `/api/projects/${project.id}/roadmap/items`, { title: 'An item' });
  expect(res.statusCode).toBeGreaterThanOrEqual(400);
  expect(readdirSync(outside)).toEqual(['roadmap.json']);
  expect(readFileSync(path.join(outside, 'roadmap.json'), 'utf8')).toBe('not a plan');
});

it('keeps attachments out of a linked folder', async () => {
  const outside = path.join(t.dir, 'outside');
  mkdirSync(outside);
  link('.emberline', outside);
  const file = { name: 'a.txt', dataBase64: Buffer.from('hello').toString('base64') };
  await expect(persistTaskAttachments(project.path, [file] as never)).rejects.toThrow();
  expect(readdirSync(outside)).toEqual([]);
});

it('replaces a file as a whole and leaves no draft behind', async () => {
  await writeProjectText(project.path, 'notes/plan.txt', 'one');
  await writeProjectText(project.path, 'notes/plan.txt', 'two');
  expect(await readProjectText(project.path, 'notes/plan.txt')).toBe('two');
  expect(readdirSync(inProject('notes'))).toEqual(['plan.txt']);
  expect(await readProjectText(project.path, 'notes/other.txt')).toBeNull();
});
