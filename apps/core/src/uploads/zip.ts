/** Writes a ZIP file as it is read, one file in memory at a time. For less than 4 GB and 65,535 files. */
import { promisify } from 'node:util';
import { crc32, deflateRaw } from 'node:zlib';

export interface ZipEntry {
  /** As the person knows it; what no system takes in a file name is replaced, and a second one is numbered. */
  name: string;
  modified: Date;
  /** Null: the file is gone by now, and is left out. */
  read: () => Promise<Buffer | null>;
}

const deflate = promisify(deflateRaw);
const VERSION = 20;
/** Written as on Unix: `unzip` reads the names of a file from MS-DOS in an old alphabet, whatever the flag says. */
const MADE_ON_UNIX = (3 << 8) | VERSION;
/** An ordinary file that its owner may change and everyone may read. */
const FILE_MODE = 0o100644 * 0x10000;
const NAMES_ARE_UTF8 = 0x0800;
const STORED = 0;
const DEFLATED = 8;

export async function* zip(entries: Iterable<ZipEntry>): AsyncGenerator<Buffer> {
  const taken = new Set<string>();
  const directory: Buffer[] = [];
  let offset = 0;
  for (const { name, modified, read } of entries) {
    const bytes = await read();
    if (!bytes) continue;
    const packed = await deflate(bytes);
    const smaller = packed.length < bytes.length;
    const data = smaller ? packed : bytes;
    const nameBytes = Buffer.from(freeName(name, taken));

    // What the header before the file and the one in the directory have in common.
    const facts = Buffer.alloc(26);
    facts.writeUInt16LE(VERSION, 0);
    facts.writeUInt16LE(NAMES_ARE_UTF8, 2);
    facts.writeUInt16LE(smaller ? DEFLATED : STORED, 4);
    facts.writeUInt32LE(dosTime(modified), 6);
    facts.writeUInt32LE(crc32(bytes), 10);
    facts.writeUInt32LE(data.length, 14);
    facts.writeUInt32LE(bytes.length, 18);
    facts.writeUInt16LE(nameBytes.length, 22);

    const local = Buffer.concat([Buffer.from('PK\x03\x04', 'latin1'), facts, nameBytes]);
    // Comment and disk are zero.
    const rest = Buffer.alloc(14);
    rest.writeUInt32LE(FILE_MODE, 6);
    rest.writeUInt32LE(offset, 10);
    directory.push(
      Buffer.concat([Buffer.from('PK\x01\x02', 'latin1'), uint16(MADE_ON_UNIX), facts, rest, nameBytes]),
    );
    offset += local.length + data.length;
    yield local;
    yield data;
  }
  const list = Buffer.concat(directory);
  yield list;
  const end = Buffer.alloc(22);
  end.write('PK\x05\x06', 'latin1');
  end.writeUInt16LE(directory.length, 8);
  end.writeUInt16LE(directory.length, 10);
  end.writeUInt32LE(list.length, 12);
  end.writeUInt32LE(offset, 16);
  yield end;
}

/** `logo.png`, then `logo (2).png`. Capital letters make no other name: Windows and macOS see none. */
function freeName(wanted: string, taken: Set<string>): string {
  const name = wanted.replace(/[\p{Cc}\\/:*?"<>|]/gu, '_').replace(/^\.+$/, '') || 'file';
  const dot = name.lastIndexOf('.');
  const [stem, ending] = dot > 0 ? [name.slice(0, dot), name.slice(dot)] : [name, ''];
  let free = name;
  for (let n = 2; taken.has(free.toLowerCase()); n++) free = `${stem} (${n})${ending}`;
  taken.add(free.toLowerCase());
  return free;
}

const uint16 = (value: number): Buffer => {
  const bytes = Buffer.alloc(2);
  bytes.writeUInt16LE(value);
  return bytes;
};

/** The date and time of MS-DOS, which begins in 1980 and counts two seconds at a time. */
function dosTime(at: Date): number {
  const time = (at.getHours() << 11) | (at.getMinutes() << 5) | (at.getSeconds() >> 1);
  const date = (Math.max(0, at.getFullYear() - 1980) << 9) | ((at.getMonth() + 1) << 5) | at.getDate();
  return date * 0x10000 + time;
}
