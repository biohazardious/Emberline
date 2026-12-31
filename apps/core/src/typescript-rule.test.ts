import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { usesTypeScript } from './factory/typescript.js';
import { wgit } from './test-agent-harness.js';

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(path.join(tmpdir(), 'typescript-'));
  wgit(dir, 'init', '-q');
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));
const add = (name: string, text = '') => {
  writeFileSync(path.join(dir, name), text);
  wgit(dir, 'add', '-A');
};

it('knows a TypeScript project by its files, or by its description before there are any', async () => {
  add('app.py');
  expect(await usesTypeScript(dir)).toBe(false);
  add('PROJECT.md', 'A web app in TypeScript.');
  expect(await usesTypeScript(dir)).toBe(true);
  add('PROJECT.md', 'A web app.');
  add('page.tsx');
  expect(await usesTypeScript(dir)).toBe(true);
});
