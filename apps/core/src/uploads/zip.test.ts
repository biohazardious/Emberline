import { crc32, inflateRawSync } from 'node:zlib';
import { expect, it } from 'vitest';
import { zip, type ZipEntry } from './zip.js';

const entry = (name: string, text: string | null): ZipEntry => ({
  name,
  modified: new Date(2026, 11, 25, 13, 30, 10),
  read: async () => (text === null ? null : Buffer.from(text)),
});
const pack = async (entries: ZipEntry[]) => {
  const parts: Buffer[] = [];
  for await (const part of zip(entries)) parts.push(part);
  return Buffer.concat(parts);
};

/** Reads a ZIP file the way a program does: from its end, through the directory. */
function unzip(file: Buffer): Record<string, string> {
  const end = file.length - 22;
  expect(file.readUInt32LE(end)).toBe(0x06054b50);
  const files: Record<string, string> = {};
  let at = file.readUInt32LE(end + 16);
  for (let n = file.readUInt16LE(end + 10); n > 0; n--) {
    expect(file.readUInt32LE(at)).toBe(0x02014b50);
    // From Unix, or `unzip` garbles names such as özet.txt; and then the file's rights count.
    expect(file[at + 5]).toBe(3);
    expect(file.readUInt16LE(at + 40).toString(8)).toBe('100644');
    const nameLength = file.readUInt16LE(at + 28);
    const name = file.subarray(at + 46, at + 46 + nameLength).toString();
    const local = file.readUInt32LE(at + 42);
    expect(file.readUInt32LE(local)).toBe(0x04034b50);
    const start = local + 30 + file.readUInt16LE(local + 26);
    const data = file.subarray(start, start + file.readUInt32LE(at + 20));
    const bytes = file.readUInt16LE(at + 10) === 8 ? inflateRawSync(data) : data;
    expect([bytes.length, crc32(bytes)]).toEqual([file.readUInt32LE(at + 24), file.readUInt32LE(at + 16)]);
    files[name] = bytes.toString();
    at += 46 + nameLength;
  }
  expect(at).toBe(end);
  return files;
}

it('packs files under their names, numbers a second one and leaves out what is gone', async () => {
  const long = 'the same words again. '.repeat(500);
  const file = await pack([
    entry('özet.txt', long),
    entry('Logo.png', 'a'),
    entry('logo.png', 'b'),
    entry('gone.txt', null),
    entry('../../etc/passwd', 'c'),
    entry('..', 'd'),
    entry('.env', 'e'),
    entry('.env', ''),
  ]);
  expect(file.length).toBeLessThan(2000);
  expect(unzip(file)).toEqual({
    'özet.txt': long,
    'Logo.png': 'a',
    'logo (2).png': 'b',
    '.._.._etc_passwd': 'c',
    file: 'd',
    '.env': 'e',
    '.env (2)': '',
  });
});
