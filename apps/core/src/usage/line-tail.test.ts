import { appendFileSync, mkdtempSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { LineTail } from './line-tail.js';

let home: string;
let lines: [number, string][];
let tail: LineTail;
beforeEach(() => {
  home = realpathSync(mkdtempSync(path.join(tmpdir(), 'tail-')));
  lines = [];
  tail = new LineTail((line, i) => lines.push([i, line]));
});
afterEach(() => rmSync(home, { recursive: true, force: true }));

const file = () => path.join(home, 'log');
const read = (maxBytes?: number) => {
  const { mtimeMs, size, ino } = statSync(file());
  return tail.read(home, { rel: 'log', mtimeMs, size, ino }, maxBytes);
};

it('tells each line once, whenever it is complete', async () => {
  writeFileSync(file(), '{"a":1}\n{"b":');
  expect(await read()).toBe(13);
  expect(lines).toEqual([[0, '{"a":1}']]);
  appendFileSync(file(), '2}\n{"c":3}');
  // Two at once do not tell anything twice, and a last line needs no newline.
  await Promise.all([read(), read()]);
  appendFileSync(file(), '\n{"d":4}\n');
  await read();
  expect(await read()).toBe(0);
  expect(lines).toEqual([
    [0, '{"a":1}'],
    [1, '{"b":2}'],
    [2, '{"c":3}'],
    [3, '{"d":4}'],
  ]);
});

it('begins a long log near its end, with a whole line', async () => {
  writeFileSync(file(), '{"a":1}\n{"b":2}\n{"c":3}\n');
  await read(12);
  expect(lines).toEqual([[0, '{"c":3}']]);
});

it('says when it is another log', async () => {
  writeFileSync(file(), '{"a":1}\n{"b":2}\n');
  await read();
  writeFileSync(file(), '{"a":1}\n');
  expect(await read()).toBe(false);
});
