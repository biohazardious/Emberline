/**
 * Recognises a program by what is in the file. A program for Linux or macOS has no extension, so its
 * name says nothing: `go build` writes `server`, cargo writes `my-tool`. The first bytes do: Linux
 * programs are ELF files, those for macOS Mach-O and those for Windows PE.
 */

/** Enough for the headers of all three formats, including where a Windows header starts. */
export const PROGRAM_HEADER_BYTES = 4096;

/** An ELF program without an operating system under it: for a microcontroller. */
export const FIRMWARE_PLATFORM = 'firmware';

const ELF_ARCH: Record<number, string> = { 3: '386', 40: 'arm', 62: 'amd64', 183: 'arm64', 243: 'riscv64' };
const PE_ARCH: Record<number, string> = { 0x14c: '386', 0x8664: 'amd64', 0xaa64: 'arm64' };
const MACHO_ARCH: Record<number, string> = { 0x01000007: 'amd64', 0x0100000c: 'arm64' };

/** Program header types only a program for an operating system has: loader, notes, thread storage. */
const PT_HOSTED = new Set([3, 4, 7]);

/**
 * The system and processor a program is for, such as `linux/amd64` (Go's names), or `firmware`.
 * Null for anything that is not a program: libraries, object files, scripts, data.
 */
export function programPlatform(header: Buffer): string | null {
  try {
    if (header.length < 64) return null;
    if (header.readUInt32BE(0) === 0x7f454c46) return elfPlatform(header);
    if (header.readUInt16BE(0) === 0x4d5a) return pePlatform(header);
    return machoPlatform(header);
  } catch (error) {
    // A header that points past its own end belongs to a damaged file.
    if (error instanceof RangeError) return null;
    throw error;
  }
}

function elfPlatform(h: Buffer): string | null {
  const wide = h[4] === 2;
  const little = h[5] === 1;
  const u16 = (at: number) => (little ? h.readUInt16LE(at) : h.readUInt16BE(at));
  const u32 = (at: number) => (little ? h.readUInt32LE(at) : h.readUInt32BE(at));
  /** Offsets in the header fit in a number long before a file reaches 2^53 bytes. */
  const word = (at: number) =>
    wide ? Number(little ? h.readBigUInt64LE(at) : h.readBigUInt64BE(at)) : u32(at);

  const type = u16(16);
  const EXEC = 2;
  const SHARED = 3; // Libraries, but also programs that load at any address; only those have an entry.
  if (type !== EXEC && !(type === SHARED && word(24) !== 0)) return null;

  const arch = ELF_ARCH[u16(18)];
  if (!arch || arch === 'arm' || (arch === 'riscv64' && !wide)) {
    // Processors that microcontrollers have too: the program headers tell the two apart.
    const start = word(wide ? 32 : 28);
    const size = u16(wide ? 54 : 42);
    const count = u16(wide ? 56 : 44);
    let hosted = false;
    for (let i = 0; i < count && start + i * size + 4 <= h.length; i++)
      hosted ||= PT_HOSTED.has(u32(start + i * size));
    if (!hosted) return FIRMWARE_PLATFORM;
  }
  const os = h[7] === 9 ? 'freebsd' : 'linux';
  return arch ? `${os}/${arch}` : os;
}

function pePlatform(h: Buffer): string | null {
  const at = h.readUInt32LE(0x3c);
  if (h.readUInt32BE(at) !== 0x50450000) return null;
  const DLL = 0x2000;
  if (h.readUInt16LE(at + 22) & DLL) return null;
  const arch = PE_ARCH[h.readUInt16LE(at + 4)];
  return arch ? `windows/${arch}` : 'windows';
}

function machoPlatform(h: Buffer): string | null {
  // One file for several processors. Java classes start with the same four bytes, followed by a
  // version of 45 or more where this has the number of processors.
  if (h.readUInt32BE(0) === 0xcafebabe) {
    const count = h.readUInt32BE(4);
    return count > 0 && count < 20 ? 'macos/universal' : null;
  }
  const EXECUTE = 2;
  if (h.readUInt32LE(0) !== 0xfeedfacf || h.readUInt32LE(12) !== EXECUTE) return null;
  const arch = MACHO_ARCH[h.readUInt32LE(4)];
  return arch ? `macos/${arch}` : 'macos';
}
