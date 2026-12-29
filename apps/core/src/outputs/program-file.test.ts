import { closeSync, openSync, readSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { PROGRAM_HEADER_BYTES, programPlatform } from './program-file.js';
import { elfHeader, machoHeader, peHeader } from '../test-program-headers.js';

const fat = (count: number) => {
  const h = Buffer.alloc(512);
  h.writeUInt32BE(0xcafebabe, 0);
  h.writeUInt32BE(count, 4);
  return h;
};

describe('programPlatform', () => {
  it.each([
    ['a static program', elfHeader(), 'linux/amd64'],
    ['a program that loads at any address', elfHeader({ type: 3, machine: 183 }), 'linux/arm64'],
    ['32-bit Arm with a loader', elfHeader({ machine: 40, wide: false, segments: [1, 3] }), 'linux/arm'],
    ['a processor it has no name for', elfHeader({ machine: 22, segments: [3] }), 'linux'],
    ['a Cortex-M image', elfHeader({ machine: 40, wide: false }), 'firmware'],
    ['an ESP32 image', elfHeader({ machine: 94, wide: false }), 'firmware'],
    ['a Windows program', peHeader(), 'windows/amd64'],
    ['a Mac program', machoHeader(), 'macos/arm64'],
    ['a Mac program for two processors', fat(2), 'macos/universal'],
  ])('knows %s', (_what, header, platform) => {
    expect(programPlatform(header)).toBe(platform);
  });

  it.each([
    ['a shared library', elfHeader({ type: 3, entry: 0 })],
    ['an object file', elfHeader({ type: 1 })],
    ['a Windows library', peHeader(0x8664, 0x2022)],
    ['a Mac library', machoHeader(0x0100000c, 6)],
    ['a Java class', fat(65)],
    ['a script', Buffer.from(`#!/bin/sh\n${'echo hi\n'.repeat(20)}`)],
    ['an empty file', Buffer.alloc(0)],
    ['a DOS header that points nowhere', Buffer.concat([Buffer.from('MZ'), Buffer.alloc(100, 0xff)])],
  ])('is not fooled by %s', (_what, header) => {
    expect(programPlatform(header)).toBeNull();
  });

  it.runIf(process.platform === 'linux')('knows a real program: the Node.js that runs this', () => {
    const header = Buffer.alloc(PROGRAM_HEADER_BYTES);
    const fd = openSync(process.execPath, 'r');
    readSync(fd, header);
    closeSync(fd);
    expect(programPlatform(header)).toBe(`linux/${process.arch === 'x64' ? 'amd64' : process.arch}`);
  });
});
